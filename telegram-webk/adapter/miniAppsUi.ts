import {hoviyatSupabase} from './supabaseClient';

type MiniApp={
  id:string;slug:string;title:string;description:string;category:string;launch_url:string;origin:string;
  icon_path?:string|null;banner_path?:string|null;screenshots?:string[];capabilities:string[];
  version:string;installed:boolean;
};

const API_BASE='https://ejftgzrrjttntbsapjgz.supabase.co/functions/v1/hoviyat-miniapp-bridge';
let activeOverlay:HTMLElement|undefined;

function element<K extends keyof HTMLElementTagNameMap>(tag:K,className?:string):HTMLElementTagNameMap[K] {
  const node=document.createElement(tag);
  if(className) node.className=className;
  return node;
}
function makeButton(label:string,onClick:()=>void,className='hv-mini-button'):HTMLButtonElement {
  const button=element('button',className);
  button.type='button';button.textContent=label;button.addEventListener('click',onClick);
  return button;
}
function getAsset(path?:string|null):string|undefined {
  if(!path) return undefined;
  const result=hoviyatSupabase.storage.from('hoviyat-assets').getPublicUrl(path);
  return result.data.publicUrl;
}
function makeToken():string {
  const bytes=new Uint8Array(48);
  crypto.getRandomValues(bytes);
  let binary='';
  for(const byte of bytes) binary+=String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

function installStyles():void {
  if(document.getElementById('hoviyat-mini-app-styles')) return;
  const style=element('style');
  style.id='hoviyat-mini-app-styles';
  style.textContent=[
    '.hv-app-overlay{position:fixed;inset:0;z-index:2147482000;background:#090d13f7;color:#f5f7fb;font:14px/1.6 system-ui,sans-serif;display:flex;flex-direction:column}',
    '.hv-app-header{height:62px;flex:none;display:flex;align-items:center;gap:12px;padding:0 18px;border-bottom:1px solid #ffffff1a;background:#111720}',
    '.hv-app-header strong{font-size:17px}.hv-app-close{margin-inline-start:auto;border:0;border-radius:12px;background:#ffffff12;color:white;padding:10px 14px}',
    '.hv-app-body{flex:1;min-height:0;overflow:auto;padding:20px;max-width:1100px;width:100%;margin:0 auto}',
    '.hv-app-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px}',
    '.hv-app-card{border:1px solid #ffffff20;background:#151c27;border-radius:18px;padding:16px;display:flex;flex-direction:column;gap:10px;min-height:220px}',
    '.hv-app-card h3{margin:0;font-size:16px}.hv-app-card p{margin:0;color:#aab5c3;font-size:12px}',
    '.hv-app-icon{width:52px;height:52px;border-radius:15px;object-fit:cover;background:#f0641b}',
    '.hv-mini-button{border:0;border-radius:12px;background:#f0641b;color:white;padding:11px 14px;font-weight:700;cursor:pointer}',
    '.hv-mini-button.secondary{background:#ffffff14;color:#f6c2a0}.hv-mini-button:disabled{opacity:.55}',
    '.hv-app-actions{display:flex;gap:8px;margin-top:auto}.hv-app-actions button{flex:1}',
    '.hv-app-empty{padding:42px;text-align:center;border:1px dashed #ffffff30;border-radius:18px;color:#aab5c3}',
    '.hv-app-running{position:fixed;inset:0;z-index:2147482500;background:#080b10;display:flex;flex-direction:column}',
    '.hv-app-frame{flex:1;width:100%;height:100%;border:0;background:#fff}',
    '.hv-app-note{margin-top:8px;color:#b9c3cf;font-size:11px}',
    '.hv-app-controls{flex:none;display:flex;gap:10px;padding:12px 16px calc(12px + env(safe-area-inset-bottom));background:#111720;border-top:1px solid #ffffff20}',
    '.hv-app-controls button{flex:1;min-height:44px}',
    '.hv-app-controls .hv-app-back{max-width:96px;background:#ffffff14;color:#f5f7fb}',
    '.hv-app-controls button[hidden]{display:none}',
    '@media(max-width:600px){.hv-app-body{padding:12px}.hv-app-header{padding:0 12px}.hv-app-grid{grid-template-columns:1fr}}'
  ].join('\n');
  document.head.append(style);
}
function showMessage(node:HTMLElement,text:string,error=false):void {
  node.textContent=text;
  node.style.color=error?'#ff9b91':'#aab5c3';
}

export async function openHoviyatMiniApps():Promise<void> {
  if(activeOverlay){activeOverlay.remove();activeOverlay=undefined;}
  installStyles();
  const overlay=element('section','hv-app-overlay');
  overlay.dir='rtl';
  const header=element('header','hv-app-header');
  const title=element('strong');title.textContent='مینی‌اپ‌های هویت';
  const close=makeButton('بستن',()=>overlay.remove(),'hv-app-close');
  header.append(title,close);
  const body=element('main','hv-app-body');
  const status=element('div');
  const grid=element('div','hv-app-grid');
  body.append(status,grid);
  overlay.append(header,body);
  document.body.append(overlay);
  activeOverlay=overlay;
  const closeAll=()=>{overlay.remove();if(activeOverlay===overlay)activeOverlay=undefined;};
  close.addEventListener('click',closeAll);
  overlay.addEventListener('click',event=>{if(event.target===overlay)closeAll();});

  const launch=async(app:MiniApp)=>{
    const token=makeToken();
    const {data,error}=await hoviyatSupabase.rpc('launch_hoviyat_mini_app',{p_app_id:app.id,p_token:token});
    if(error) throw error;
    const session=data as {session_id:string;session_token:string;expires_at:string;launch_url:string;origin:string;title:string;slug:string;capabilities:string[]};
    if(!session?.session_id||session.origin!==app.origin||!session.launch_url.startsWith('https://')) {
      throw new Error('اطلاعات نشست مینی‌اپ معتبر نیست.');
    }
    const running=element('section','hv-app-running');
    const runHeader=element('header','hv-app-header');
    const runTitle=element('strong');runTitle.textContent=session.title;
    const runClose=makeButton('بستن برنامه',async()=>{
      try{await hoviyatSupabase.rpc('revoke_hoviyat_mini_app_session',{p_session_id:session.session_id});}catch{}
      running.remove();
    },'hv-app-close');
    runHeader.append(runTitle,runClose);
    const frame=element('iframe','hv-app-frame');
    frame.title=session.title;
    frame.referrerPolicy='strict-origin-when-cross-origin';
    frame.setAttribute('sandbox','allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-same-origin');
    frame.allow='clipboard-read; clipboard-write';
    frame.src=session.launch_url;
    frame.addEventListener('load',()=>{
      frame.contentWindow?.postMessage({
        type:'HOVIYAT_MINIAPP_INIT',
        token:session.session_token,
        sessionId:session.session_id,
        expiresAt:session.expires_at,
        apiBase:API_BASE,
        origin:session.origin,
        app:{slug:session.slug,title:session.title,capabilities:session.capabilities}
      },session.origin);
    });
    frame.addEventListener('error',()=>{showMessage(status,'بارگذاری مینی‌اپ ناموفق بود.',true);});
    const controls=element('footer','hv-app-controls');
    const backButton=makeButton('بازگشت',()=>{
      frame.contentWindow?.postMessage({type:'HOVIYAT_MINIAPP_BACK_BUTTON_CLICK'},session.origin);
    },'hv-mini-button hv-app-back');
    const mainButton=makeButton('ادامه',()=>{
      if(!mainButton.disabled) frame.contentWindow?.postMessage({type:'HOVIYAT_MINIAPP_MAIN_BUTTON_CLICK'},session.origin);
    },'hv-mini-button');
    backButton.hidden=true;
    mainButton.hidden=true;
    controls.append(backButton,mainButton);
    running.append(runHeader,frame,controls);
    document.body.append(running);

    const handleMessage=(event:MessageEvent)=>{
      if(event.source!==frame.contentWindow||event.origin!==session.origin||!event.data) return;
      const message=event.data as {type?:string;action?:string;text?:string;enabled?:boolean};
      if(message.type==='HOVIYAT_MINIAPP_CLOSE') {
        runClose.click();
        return;
      }
      if(message.type==='HOVIYAT_MINIAPP_EXPAND') {
        running.classList.add('hv-app-expanded');
        return;
      }
      if(message.type==='HOVIYAT_MINIAPP_MAIN_BUTTON') {
        if(message.action==='hide') mainButton.hidden=true;
        else if(message.action==='show') {
          mainButton.hidden=false;
          mainButton.textContent=String(message.text||'ادامه').slice(0,40);
          mainButton.disabled=message.enabled===false;
        } else if(message.action==='enable') mainButton.disabled=false;
        else if(message.action==='disable') mainButton.disabled=true;
        return;
      }
      if(message.type==='HOVIYAT_MINIAPP_BACK_BUTTON') {
        if(message.action==='show') backButton.hidden=false;
        else if(message.action==='hide') backButton.hidden=true;
      }
    };
    window.addEventListener('message',handleMessage);
    runClose.addEventListener('click',()=>window.removeEventListener('message',handleMessage),{once:true});
  };

  const draw=(apps:MiniApp[])=>{
    grid.replaceChildren();
    if(!apps.length){
      const empty=element('div','hv-app-empty');
      empty.textContent='هنوز مینی‌اپی توسط مدیریت هویت منتشر نشده است. پس از انتشار، برنامه‌ها اینجا نمایش داده می‌شوند.';
      grid.append(empty);return;
    }
    for(const app of apps){
      const card=element('article','hv-app-card');
      const iconUrl=getAsset(app.icon_path);
      if(iconUrl){const img=element('img','hv-app-icon');img.src=iconUrl;img.alt='';card.append(img);}
      const name=element('h3');name.textContent=app.title;
      const description=element('p');description.textContent=app.description||'برنامهٔ مستقل در اکوسیستم هویت';
      const meta=element('p');meta.textContent='نسخه '+app.version+' · '+app.category;
      const actions=element('div','hv-app-actions');
      const launchBtn=makeButton('اجرا',()=>{void launch(app).catch(error=>showMessage(status,error?.message||'اجرای مینی‌اپ ناموفق بود.',true));});
      const installBtn=makeButton(app.installed?'حذف از برنامه‌ها':'افزودن',async()=>{
        installBtn.disabled=true;
        try{
          const {error}=await hoviyatSupabase.rpc('install_hoviyat_mini_app',{p_app_id:app.id,p_installed:!app.installed});
          if(error) throw error;
          app.installed=!app.installed;
          installBtn.textContent=app.installed?'حذف از برنامه‌ها':'افزودن';
          showMessage(status,app.installed?'مینی‌اپ به برنامه‌های تو اضافه شد.':'مینی‌اپ از برنامه‌های تو حذف شد.');
        }catch(error){showMessage(status,error instanceof Error?error.message:'ذخیره‌سازی ناموفق بود.',true);}
        finally{installBtn.disabled=false;}
      },'hv-mini-button secondary');
      actions.append(launchBtn,installBtn);
      card.append(name,description,meta,actions);grid.append(card);
    }
  };

  try{
    showMessage(status,'در حال دریافت فهرست مینی‌اپ‌ها…');
    const {data,error}=await hoviyatSupabase.rpc('get_hoviyat_mini_apps');
    if(error) throw error;
    draw((Array.isArray(data)?data:[]) as MiniApp[]);
    showMessage(status,'برنامه‌ها از کاتالوگ هویت بارگذاری شدند.');
  }catch(error){
    showMessage(status,error instanceof Error?error.message:'کاتالوگ مینی‌اپ‌ها در دسترس نیست.',true);
  }
}
