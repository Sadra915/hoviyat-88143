import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {join,relative} from 'node:path';
import {mkdirSync,readdirSync,readFileSync} from 'node:fs';

const workDir=process.argv[2];
if(!workDir) throw new Error('Usage: node test-hoviyat-webk-startup.mjs <webk-workdir>');
const require=createRequire(join(workDir,'package.json'));
const {chromium}=require('@playwright/test');
const supabaseClientSource=readFileSync(join(workDir,'src/hoviyat/supabaseClient.ts'),'utf8');
const supabaseUrl=supabaseClientSource.match(/VITE_SUPABASE_URL\s*\|\|\s*'([^']+)'/)?.[1];
const supabaseKey=supabaseClientSource.match(/VITE_SUPABASE_PUBLISHABLE_KEY\s*\|\|\s*'([^']+)'/)?.[1];
if(!supabaseUrl||!supabaseKey) throw new Error('Could not resolve the public Supabase URL/key used by HOVIYAT.');

let server;
let serverLogs='';
let browser;
try {
  const origin='http://127.0.0.1:4173';
  const builtHtml=readFileSync(join(workDir,'dist','index.html'),'utf8');
  const moduleTags=[...builtHtml.matchAll(/<script\b[^>]*>/gi)].map(match=>match[0]);
  const moduleSources=moduleTags
    .filter(tag=>/\btype=["']module["']/i.test(tag))
    .map(tag=>tag.match(/\bsrc=["']([^"']+)["']/i)?.[1])
    .filter(Boolean);
  // The first module may be a sidecar such as push-notifications.js. Use the actual
  // Vite index-[hash].js app bundle to derive the configured Pages base path.
  const moduleSource=moduleSources.find(src=>/\/index-[A-Za-z0-9_-]+\.js(?:[?#]|$)/i.test(src));
  if(!moduleSource) throw new Error('Could not locate the main Vite index-[hash].js application entrypoint.');
  const entryPath=new URL(moduleSource,origin).pathname;
  const entryName=entryPath.split('/').pop()||'';
  const basePath=entryPath.slice(0,entryPath.length-entryName.length)||'/';
  const appUrl=new URL(basePath,origin).href;

  // Serve dist as GitHub Pages serves it: mount the dist root beneath the
  // repository base path and return real 404s for missing chunks (no SPA fallback).
  server=spawn(process.execPath,[
    join(process.cwd(),'scripts','serve-hoviyat-preview.mjs'),
    join(workDir,'dist'),
    basePath,
    '4173',
    '127.0.0.1'
  ],{
    cwd:process.cwd(),
    stdio:['ignore','pipe','pipe']
  });
  server.stdout.on('data',chunk=>{serverLogs+=String(chunk);});
  server.stderr.on('data',chunk=>{serverLogs+=String(chunk);});
  const deadline=Date.now()+30000;
  let ready=false;
  while(Date.now()<deadline) {
    try {
      const response=await fetch(appUrl);
      if(response.ok) {
        const html=await response.text();
        if(html.includes(moduleSource)) {ready=true;break;}
        throw new Error('Vite preview HTML does not reference the built main entrypoint.');
      }
    } catch {}
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  if(!ready) throw new Error('Vite preview did not serve '+appUrl+'. '+serverLogs.slice(-5000));

  const entryUrl=new URL(moduleSource,origin);
  const entryResponse=await fetch(entryUrl);
  const entryType=entryResponse.headers.get('content-type')||'';
  const entryText=await entryResponse.text();
  if(!entryResponse.ok) throw new Error('Vite preview main entry returned HTTP '+entryResponse.status+': '+entryUrl.href);
  if(!/javascript|ecmascript/i.test(entryType)) throw new Error('Vite preview main entry returned non-JavaScript MIME '+entryType+': '+entryUrl.href);
  if(entryText.length<10000) throw new Error('Vite preview main entry is truncated: '+entryText.length+' characters.');

  // Vite may express extracted CSS through a stylesheet link, a preload link,
  // or an emitted CSS file referenced by its module graph. Find the actual
  // Web K stylesheet by its tgico font-face instead of assuming one HTML layout.
  const cssFiles=[];
  function collectCss(directory){
    for(const entry of readdirSync(directory,{withFileTypes:true})){
      const full=join(directory,entry.name);
      if(entry.isDirectory()) collectCss(full);
      else if(entry.isFile()&&entry.name.toLowerCase().endsWith('.css')) cssFiles.push(full);
    }
  }
  collectCss(join(workDir,'dist'));
  const stylesheetFile=cssFiles.find(file=>{
    const css=readFileSync(file,'utf8');
    return /font-family\s*:\s*["']?tgico["']?/i.test(css)&&/@keyframes\b/i.test(css);
  })||cssFiles.find(file=>/font-family\s*:\s*["']?tgico["']?/i.test(readFileSync(file,'utf8')));
  if(!stylesheetFile) throw new Error('No emitted Web K CSS file containing the tgico icon-font declaration was found.');
  const cssRelative=relative(join(workDir,'dist'),stylesheetFile).split(/[\\/]/g).join('/');
  const stylesheetUrl=new URL(basePath+cssRelative,origin);
  const stylesheetResponse=await fetch(stylesheetUrl);
  const stylesheetType=stylesheetResponse.headers.get('content-type')||'';
  const stylesheet=await stylesheetResponse.text();
  if(!stylesheetResponse.ok||!stylesheetType.includes('text/css')) {
    throw new Error('Preview stylesheet failed: '+stylesheetResponse.status+' '+stylesheetType+' '+stylesheetUrl.href);
  }
  if(!/font-family\s*:\s*["']?tgico["']?/i.test(stylesheet)) {
    throw new Error('Served Web K CSS does not declare the tgico icon font.');
  }
  const keyframeCount=[...stylesheet.matchAll(/@keyframes\b/gi)].length;
  const animationRuleCount=[...stylesheet.matchAll(/animation(?:-name)?\s*:/gi)].length;
  if(keyframeCount<1||animationRuleCount<5) {
    throw new Error('Web K CSS animation rules appear incomplete: '+JSON.stringify({keyframeCount,animationRuleCount}));
  }

  const iconFonts=[];
  for(const extension of ['ttf','woff','svg']){
    const match=stylesheet.match(new RegExp('url\\(([^)]*tgico\\.'+extension+'[^)]*)\\)','i'));
    if(!match) throw new Error('The Web K stylesheet does not reference tgico.'+extension);
    const reference=match[1].trim().replace(/^["']|["']$/g,'');
    const fontUrl=new URL(reference,stylesheetUrl);
    const response=await fetch(fontUrl);
    const bytes=await response.arrayBuffer();
    if(!response.ok||bytes.byteLength<1000) {
      throw new Error('Web K icon font failed: '+extension+' HTTP '+response.status+' ('+bytes.byteLength+' bytes) '+fontUrl.href);
    }
    iconFonts.push({extension,url:fontUrl.href,bytes:bytes.byteLength});
  }
  console.log('[HOVIYAT] Main CSS, '+keyframeCount+' keyframes, '+animationRuleCount+' animation declarations and icon-font files verified.');
  console.log('[HOVIYAT] Preview base and main JS/CSS assets verified:',JSON.stringify({
    appUrl,entryUrl:entryUrl.href,entryType,entryCharacters:entryText.length,
    stylesheetUrl:stylesheetUrl.href,stylesheetCharacters:stylesheet.length,
    iconFonts
  }));

  const preloadSources=[...builtHtml.matchAll(/<link\b[^>]*>/gi)].map(match=>match[0])
    .filter(tag=>/\brel=["']modulepreload["']/i.test(tag))
    .map(tag=>tag.match(/\bhref=["']([^"']+)["']/i)?.[1])
    .filter(Boolean);
  for(const reference of preloadSources) {
    const url=new URL(reference,appUrl);
    const response=await fetch(url);
    const contentType=response.headers.get('content-type')||'';
    if(!response.ok||!/javascript|ecmascript/i.test(contentType)) {
      throw new Error('Preview module preload failed: '+response.status+' '+contentType+' '+url.href);
    }
  }
  console.log('[HOVIYAT] Main CSS and '+preloadSources.length+' module-preload assets verified under the GitHub Pages base.');
  console.log('[HOVIYAT] Preview base and main JS entry verified:',JSON.stringify({appUrl,entryUrl:entryUrl.href,entryType,entryCharacters:entryText.length}));

  browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:393,height:852},deviceScaleFactor:1});
  const pageErrors=[];
  const failedRequests=[];
  const failedResponses=[];
  page.on('response',response=>{
    if(response.status()>=400) failedResponses.push(response.status()+' '+response.url());
  });
  const screenshotDir=join(process.cwd(),'artifacts');
  await page.addInitScript(()=>{
    window.__hoviyatManagerNetworkErrors=[];
    window.__hoviyatBootEvents=[];
    window.addEventListener('hoviyat:manager-network-error',(event)=>{
      window.__hoviyatManagerNetworkErrors.push(event.detail||{});
    });
    for(const name of ['DOMContentLoaded','load','hoviyat:boot-stage','hoviyat:startup-failure']) {
      window.addEventListener(name,event=>{
        window.__hoviyatBootEvents.push({
          name,detail:event.detail||null,readyState:document.readyState,
          at:Math.round(performance.now())
        });
      });
    }
  });
  mkdirSync(screenshotDir,{recursive:true});
  const browserConsole=[];
  const observedRequests=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  page.on('console',message=>{
    browserConsole.push(message.type()+': '+message.text());
    if(message.type()==='error') pageErrors.push(message.text());
  });
  page.on('request',request=>{
    observedRequests.push(request.resourceType()+' '+request.method()+' '+request.url());
  });
  page.on('requestfailed',request=>{
    failedRequests.push(request.method()+' '+request.url()+' '+(request.failure()?.errorText||'request failed'));
  });
  console.log('[HOVIYAT] Chromium startup preview URL:',appUrl);
  await page.goto(appUrl,{waitUntil:'domcontentloaded',timeout:30000});
  try {
    await page.waitForFunction(()=>{
      return window.__hoviyatBootStage==='ui-mounted'
        || Boolean(document.getElementById('hoviyat-bootstrap-error'))
        || Boolean(document.getElementById('hoviyat-startup-failure'));
    },null,{timeout:65000});
  } catch(error) {
    const snapshot=await page.evaluate(()=>({
      title:document.title,
      readyState:document.readyState,
      stage:window.__hoviyatBootStage||'missing',
      loaderVisible:Boolean(document.getElementById('hoviyat-startup-loading')),
      startupFailure:document.getElementById('hoviyat-startup-failure')?.innerText||'',
      bodyText:(document.body?.innerText||'').slice(0,2400)
    })).catch(()=>({evaluation:'failed'}));
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-startup-timeout.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT startup never emitted a mount or failure event. '+JSON.stringify(snapshot)+'\\nWait error: '+error.message+'\\nBrowser errors:\\n'+pageErrors.join('\\n')+'\\nFailed requests:\\n'+failedRequests.join('\\n')+'\\nHTTP error responses:\\n'+failedResponses.join('\\n')+'\\nHTTP error responses:\\n'+failedResponses.join('\\n')+'\\nPreview:\\n'+serverLogs.slice(-3000));
  }

  const state=await page.evaluate(()=>({
    stage:window.__hoviyatBootStage||'missing',
    readyState:document.readyState,
    startupFailure:document.getElementById('hoviyat-startup-failure')?.innerText||'',
    bootstrapFailure:document.getElementById('hoviyat-bootstrap-error')?.innerText||'',
    mainColumnsExists:Boolean(document.getElementById('main-columns')),
    mainColumnsOpacity:document.getElementById('main-columns')
      ? getComputedStyle(document.getElementById('main-columns')).opacity : 'missing',
    pageChatsExists:Boolean(document.getElementById('page-chats')),
    pageChatsDisplay:document.getElementById('page-chats')
      ? getComputedStyle(document.getElementById('page-chats')).display : 'missing',
    scripts:[...document.scripts].map(script=>({src:script.src,type:script.type,async:script.async,defer:script.defer})),
    bootEvents:window.__hoviyatBootEvents||[],
    resources:performance.getEntriesByType('resource')
      .filter(entry=>entry.initiatorType==='script'||/\.js(?:[?#]|$)/.test(entry.name))
      .map(entry=>({name:entry.name,initiatorType:entry.initiatorType,duration:Math.round(entry.duration),transferSize:entry.transferSize}))
      .slice(-80)
  }));

  if(state.stage!=='ui-mounted') {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-startup-failure.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT did not mount. '+JSON.stringify(state)+'\nBrowser errors:\n'+pageErrors.join('\n')+'\nBrowser console:\n'+browserConsole.slice(-120).join('\n')+'\nObserved requests:\n'+observedRequests.slice(-120).join('\n')+'\nFailed requests:\n'+failedRequests.join('\n')+'\nHTTP error responses:\n'+failedResponses.join('\n')+'\nPreview:\n'+serverLogs.slice(-3000));
  }
  if(!state.mainColumnsExists||state.mainColumnsOpacity==='0') {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-startup-hidden-ui.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT main columns remained hidden. '+JSON.stringify(state));
  }
  if(state.startupFailure||state.bootstrapFailure) {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-startup-postmount-error.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT startup reported an error after mount. '+JSON.stringify(state));
  }

  // ui-mounted only confirms that the shell rendered. The dialogs list can still
  // be stuck on its canvas skeleton if the first Supabase dialog fetch never settles.
  const dialogPlaceholderCleared=await page.waitForFunction(()=>
    !document.querySelector('#page-chats .dialogs-placeholder-canvas'),
    null,
    {timeout:20000}
  ).then(()=>true).catch(()=>false);
  const dialogReadiness=await page.evaluate(()=>({
    placeholderPresent:Boolean(document.querySelector('#page-chats .dialogs-placeholder-canvas')),
    placeholderRect:(()=>{
      const rect=document.querySelector('#page-chats .dialogs-placeholder-canvas')?.getBoundingClientRect();
      return rect?{width:Math.round(rect.width),height:Math.round(rect.height)}:null;
    })(),
    chatPageText:(document.querySelector('#page-chats')?.innerText||'').slice(0,800),
    chatPageChildren:document.querySelector('#page-chats')?.children.length||0,
    bootStage:window.__hoviyatBootStage||'missing'
  }));
  if(!dialogPlaceholderCleared) {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-dialogs-skeleton-stuck.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT dialog list remained on its loading skeleton after 20 seconds. '+JSON.stringify({
      dialogReadiness,
      managerErrors:window.__hoviyatManagerNetworkErrors||[],
      browserErrors:pageErrors.slice(-40),
      failedRequests:failedRequests.slice(-40),
      failedResponses:failedResponses.slice(-40)
    }));
  }
  console.log('[HOVIYAT] Dialog-list skeleton cleared:',JSON.stringify(dialogReadiness));

  const managerDiagnostics=await page.evaluate(()=>({
    managerNetworkErrors:window.__hoviyatManagerNetworkErrors||[],
    criticalConsoleErrors:(window.__hoviyatCriticalErrors||[])
  }));
  const criticalErrors=pageErrors.filter(message =>
    /HoviyatUnsupportedManagerMethodError|HOVIYAT backend method is not ported|HOVIYAT_PROFILE_NETWORK_UNAVAILABLE|HOVIYAT_MANAGER_NETWORK_UNAVAILABLE|manager-bridge-ready.*Failed to fetch/i.test(message)
  );
  if(criticalErrors.length||managerDiagnostics.managerNetworkErrors.length) {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-manager-bridge-failure.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT Manager Bridge reported post-mount backend errors. '+JSON.stringify({
      criticalErrors,
      managerNetworkErrors:managerDiagnostics.managerNetworkErrors
    })+'\\nAll browser errors:\\n'+pageErrors.join('\\n')+'\\nFailed requests:\\n'+failedRequests.join('\\n')+'\\nHTTP error responses:\\n'+failedResponses.join('\\n'));
  }

  const iconFontProbe=await page.evaluate(async()=>{
    const loaded=await document.fonts.load('16px tgico');
    const icon=document.querySelector('.tgico');
    return {
      loadedFaces:loaded.length,
      fontReady:document.fonts.check('16px tgico'),
      iconPresent:Boolean(icon),
      iconFont:icon?getComputedStyle(icon).fontFamily:'missing'
    };
  });
  if(iconFontProbe.loadedFaces<1||!iconFontProbe.fontReady||!iconFontProbe.iconPresent
    ||!iconFontProbe.iconFont.toLowerCase().includes('tgico')) {
    throw new Error('The active Web K UI did not load or apply its icon font: '+JSON.stringify(iconFontProbe));
  }
  console.log('[HOVIYAT] Browser icon-font rendering probe passed:',JSON.stringify(iconFontProbe));

  const profileProbe=await page.evaluate(async({url,publishableKey})=>{
    const ref=new URL(url).hostname.split('.')[0];
    const storageKey='sb-'+ref+'-auth-token';
    const raw=localStorage.getItem(storageKey);
    if(!raw) throw new Error('HOVIYAT_AUTH_STORAGE_MISSING:'+storageKey);
    let session;
    try{session=JSON.parse(raw);}catch{throw new Error('HOVIYAT_AUTH_STORAGE_INVALID');}
    const accessToken=String(session?.access_token||session?.currentSession?.access_token||'');
    const userId=String(session?.user?.id||session?.currentSession?.user?.id||'');
    if(!accessToken||!userId) throw new Error('HOVIYAT_AUTH_SESSION_INCOMPLETE');

    const headers={
      'apikey':publishableKey,
      'authorization':'Bearer '+accessToken,
      'content-type':'application/json',
      'accept':'application/json'
    };
    const resolveResponse=await fetch(url+'/rest/v1/rpc/resolve_hoviyat_peer_ids',{
      method:'POST',headers,
      body:JSON.stringify({p_entity_type:'user',p_entity_ids:[userId]})
    });
    if(!resolveResponse.ok) throw new Error('HOVIYAT_PEER_RESOLVE_HTTP_'+resolveResponse.status+':'+(await resolveResponse.text()).slice(0,500));
    const peers=await resolveResponse.json();
    const peerId=Number(peers?.[0]?.peer_id);
    if(!Number.isSafeInteger(peerId)||peerId<=0) throw new Error('HOVIYAT_SELF_PEER_ID_UNAVAILABLE');

    const profileResponse=await fetch(url+'/rest/v1/rpc/get_hoviyat_user_profile_full',{
      method:'POST',headers,
      body:JSON.stringify({p_peer_id:peerId})
    });
    if(!profileResponse.ok) throw new Error('HOVIYAT_FULL_PROFILE_HTTP_'+profileResponse.status+':'+(await profileResponse.text()).slice(0,500));
    const profile=await profileResponse.json();
    if(!profile||Number(profile.peer_id)!==peerId||profile.is_self!==true) {
      throw new Error('HOVIYAT_FULL_PROFILE_RESPONSE_INVALID');
    }
    if('email' in profile||'phone' in profile||'secret_pubkey' in profile) {
      throw new Error('HOVIYAT_FULL_PROFILE_EXPOSED_SENSITIVE_FIELDS');
    }
    return {peerId,self:profile.is_self,commonChats:profile.common_chats_count,privacySafe:true};
  },{url:supabaseUrl,publishableKey:supabaseKey}).catch(error=>{
    throw new Error('HOVIYAT_BROWSER_SUPABASE_PROFILE_PROBE_FAILED: '+(error?.message||String(error)));
  });

  console.log('[HOVIYAT] Chromium startup and authenticated profile RPC smoke passed:',JSON.stringify({state,profileProbe}));

  const postMountOverlayProbe=await page.evaluate(()=>({
    startupFailurePanel:(()=>{
      const element=document.getElementById('hoviyat-startup-failure');
      if(!element) return null;
      const rect=element.getBoundingClientRect();
      return {
        text:(element.innerText||'').slice(0,1000),
        pointerEvents:getComputedStyle(element).pointerEvents,
        display:getComputedStyle(element).display,
        zIndex:getComputedStyle(element).zIndex,
        width:Math.round(rect.width),
        height:Math.round(rect.height)
      };
    })(),
    runtimeErrors:window.__hoviyatRuntimeErrors||[]
  }));
  console.log('[HOVIYAT] Post-mount diagnostic overlay probe:',JSON.stringify(postMountOverlayProbe));
  if(postMountOverlayProbe.startupFailurePanel) {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-postmount-blocking-overlay.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('A startup failure overlay remained mounted after ui-mounted. '+JSON.stringify(postMountOverlayProbe));
  }

  // Exercise the real primary menu -> Settings -> Privacy & Security path.
  // This is the interaction reported to fail on the user's device.
  const toolsButton=page.locator('#column-left .sidebar-tools-button.is-visible').first();
  const fallbackToolsButton=page.locator('#column-left .sidebar-tools-button').first();
  const toolsTarget=await toolsButton.count()?toolsButton:fallbackToolsButton;
  await toolsTarget.waitFor({state:'visible',timeout:10000});
  try {
    await toolsTarget.click({timeout:8000});
  } catch(error) {
    const hitProbe=await page.evaluate(()=>{
      const element=document.querySelector('#column-left .sidebar-tools-button.is-visible');
      if(!element) return {button:'missing'};
      const rect=element.getBoundingClientRect();
      const x=Math.max(0,Math.min(innerWidth-1,rect.left+rect.width/2));
      const y=Math.max(0,Math.min(innerHeight-1,rect.top+rect.height/2));
      const top=document.elementFromPoint(x,y);
      return {
        buttonClass:element.className,
        buttonRect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},
        buttonPointerEvents:getComputedStyle(element).pointerEvents,
        hitTarget:top?.outerHTML?.slice(0,1200)||'none',
        runtimeErrors:window.__hoviyatRuntimeErrors||[]
      };
    });
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-menu-click-intercepted.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT main menu click was intercepted. '+JSON.stringify(hitProbe)+'\\n'+(error?.message||String(error)));
  }
  const menu=page.locator('.btn-menu.active').last();
  await menu.waitFor({state:'visible',timeout:10000});
  const menuItems=menu.locator('.btn-menu-item');
  const menuCount=await menuItems.count();
  if(menuCount<2) {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-menu-items-missing.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT main menu did not render the Settings action. Found '+menuCount+' menu items.');
  }
  // The upstream sidebar always places Settings immediately before the final
  // "More" submenu; attach-menu bot actions are inserted before Settings.
  await menuItems.nth(menuCount-2).click();
  await page.locator('.profile-buttons').waitFor({state:'visible',timeout:15000});

  const privacyRows=page.locator('.profile-buttons .row');
  const privacyByLabel=privacyRows.filter({hasText:/Privacy|حریم|امنیت/}).first();
  const privacyTarget=await privacyByLabel.count()?privacyByLabel:privacyRows.nth(2);
  await privacyTarget.waitFor({state:'visible',timeout:10000});
  await privacyTarget.click();
  await page.locator('.privacy-navigation-container').waitFor({state:'visible',timeout:15000});
  await page.waitForTimeout(1000);

  const settingsManagerErrors=pageErrors.filter(message =>
    /HoviyatUnsupportedManagerMethodError|HOVIYAT backend method is not ported|HOVIYAT_MANAGER_NETWORK_UNAVAILABLE/i.test(message)
  );
  const settingsDiagnostics=await page.evaluate(()=>({
    managerErrors:window.__hoviyatManagerNetworkErrors||[],
    runtimeErrors:window.__hoviyatRuntimeErrors||[],
    startupFailurePanel:Boolean(document.getElementById('hoviyat-startup-failure')),
    privacyNavigationVisible:Boolean(document.querySelector('.privacy-navigation-container')),
    activeMenu:Boolean(document.querySelector('.btn-menu.active')),
    securityText:(document.querySelector('.privacy-navigation-container')?.innerText||'').slice(0,1200)
  }));
  const serviceWorkerChannelErrors=settingsDiagnostics.runtimeErrors.filter(error=>
    /setUpServiceWorkerChannel|serviceMessagePort.*addEventListener|Cannot read properties of undefined.*addEventListener/i.test(String(error?.detail||error))
  );
  const runtimeManagerErrors=settingsDiagnostics.runtimeErrors.filter(error=>
    /HoviyatUnsupportedManagerMethodError|HOVIYAT backend method is not ported|HOVIYAT_MANAGER_NETWORK_UNAVAILABLE/i.test(String(error?.detail||error))
  );
  if(settingsManagerErrors.length||settingsDiagnostics.managerErrors.length||runtimeManagerErrors.length||serviceWorkerChannelErrors.length) {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-settings-manager-failure.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT Settings/Privacy interaction reported an unported manager call. '+JSON.stringify({
      settingsManagerErrors,
      settingsDiagnostics,
      serviceWorkerChannelErrors
    }));
  }
  console.log('[HOVIYAT] Main menu -> Settings -> Privacy/Security interaction passed:',JSON.stringify(settingsDiagnostics));


} finally {
  if(browser) await browser.close();
  server.kill('SIGTERM');
}
