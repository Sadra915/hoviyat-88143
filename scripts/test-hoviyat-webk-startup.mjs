import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';

const workDir=process.argv[2];
if(!workDir) throw new Error('Usage: node test-hoviyat-webk-startup.mjs <webk-workdir>');
const require=createRequire(join(workDir,'package.json'));
const {chromium}=require('@playwright/test');

const server=spawn('pnpm',['exec','vite','preview','--host','127.0.0.1','--port','4173','--strictPort'],{
  cwd:workDir,
  stdio:['ignore','pipe','pipe']
});
let serverLogs='';
server.stdout.on('data',chunk=>{serverLogs+=String(chunk);});
server.stderr.on('data',chunk=>{serverLogs+=String(chunk);});

let browser;
try {
  const origin='http://127.0.0.1:4173';
  const deadline=Date.now()+30000;
  let ready=false;
  while(Date.now()<deadline) {
    try {
      const response=await fetch(origin);
      if(response.ok) {ready=true;break;}
    } catch {}
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  if(!ready) throw new Error('Vite preview did not start. '+serverLogs.slice(-5000));

  browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:393,height:852},deviceScaleFactor:1});
  const pageErrors=[];
  const failedRequests=[];
  const screenshotDir=join(process.cwd(),'artifacts');
  await page.addInitScript(()=>{
    window.__hoviyatManagerNetworkErrors=[];
    window.addEventListener('hoviyat:manager-network-error',(event:any)=>{
      window.__hoviyatManagerNetworkErrors.push(event.detail||{});
    });
  });
  mkdirSync(screenshotDir,{recursive:true});
  page.on('pageerror',error=>pageErrors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error') pageErrors.push(message.text());
  });
  page.on('requestfailed',request=>{
    failedRequests.push(request.method()+' '+request.url()+' '+(request.failure()?.errorText||'request failed'));
  });
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:30000});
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
    throw new Error('HOVIYAT startup never emitted a mount or failure event. '+JSON.stringify(snapshot)+'\\nWait error: '+error.message+'\\nBrowser errors:\\n'+pageErrors.join('\\n')+'\\nFailed requests:\\n'+failedRequests.join('\\n')+'\\nPreview:\\n'+serverLogs.slice(-3000));
  }

  const state=await page.evaluate(()=>({
    stage:window.__hoviyatBootStage||'missing',
    startupFailure:document.getElementById('hoviyat-startup-failure')?.innerText||'',
    bootstrapFailure:document.getElementById('hoviyat-bootstrap-error')?.innerText||'',
    mainColumnsExists:Boolean(document.getElementById('main-columns')),
    mainColumnsOpacity:document.getElementById('main-columns')
      ? getComputedStyle(document.getElementById('main-columns')).opacity : 'missing',
    pageChatsExists:Boolean(document.getElementById('page-chats')),
    pageChatsDisplay:document.getElementById('page-chats')
      ? getComputedStyle(document.getElementById('page-chats')).display : 'missing'
  }));

  if(state.stage!=='ui-mounted') {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-startup-failure.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT did not mount. '+JSON.stringify(state)+'\nBrowser errors:\n'+pageErrors.join('\n')+'\nPreview:\n'+serverLogs.slice(-3000));
  }
  if(!state.mainColumnsExists||state.mainColumnsOpacity==='0') {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-startup-hidden-ui.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT main columns remained hidden. '+JSON.stringify(state));
  }
  if(state.startupFailure||state.bootstrapFailure) {
    await page.screenshot({path:join(screenshotDir,'hoviyat-webk-startup-postmount-error.png'),fullPage:true}).catch(()=>undefined);
    throw new Error('HOVIYAT startup reported an error after mount. '+JSON.stringify(state));
  }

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
    })+'\\nAll browser errors:\\n'+pageErrors.join('\\n')+'\\nFailed requests:\\n'+failedRequests.join('\\n'));
  }

  console.log('[HOVIYAT] Chromium startup smoke passed:',JSON.stringify(state));

} finally {
  if(browser) await browser.close();
  server.kill('SIGTERM');
}
