import {hoviyatSupabase} from './supabaseClient';

let heartbeatStarted=false;

function deviceId():string {
  const key='hoviyat_device_id';
  try {
    let value=localStorage.getItem(key);
    if(value&&/^[a-zA-Z0-9._:-]{12,128}$/.test(value)) return value;
    value=crypto.randomUUID();
    localStorage.setItem(key,value);
    return value;
  } catch {
    return crypto.randomUUID();
  }
}

async function syncHoviyatDeviceSession():Promise<string> {
  const ua=navigator.userAgent||'';
  const platform=/Android/i.test(ua)?'Android':/iPhone|iPad/i.test(ua)?'iOS':/Windows/i.test(ua)?'Windows':/Mac OS/i.test(ua)?'macOS':'Web';
  const {data,error}=await hoviyatSupabase.rpc('sync_hoviyat_device_session',{
    p_device_id:deviceId(),
    p_device_label:platform==='Android'?'هویت · Android':platform==='iOS'?'هویت · iOS':'هویت · '+platform,
    p_platform:platform,
    p_system_version:ua.slice(0,64),
    p_app_version:'HOVIYAT Web K'
  });
  if(error) throw error;
  if(typeof data!=='string') throw new Error('HOVIYAT_SESSION_SYNC_FAILED');
  (window as any).__hoviyatSessionId=data;
  return data;
}

async function recordHoviyatLoginEvent():Promise<void> {
  const {data,error}=await hoviyatSupabase.auth.getSession();
  if(error) throw error;
  if(!data.session) throw new Error('HOVIYAT_AUTH_SESSION_MISSING');
  const result=await hoviyatSupabase.rpc('record_hoviyat_login_event');
  if(result.error) throw result.error;
}

function startHoviyatSessionHeartbeat():void {
  if(heartbeatStarted) return;
  heartbeatStarted=true;
  let running=false;
  const tick=async()=>{
    if(running) return;
    running=true;
    try {
      await syncHoviyatDeviceSession();
    } catch(error) {
      console.warn('[HOVIYAT] session heartbeat failed:',error instanceof Error?error.message:String(error));
    } finally {
      running=false;
    }
  };
  window.setInterval(()=>{void tick();},30000);
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible') void tick();
  });
}

async function ensureSilentDeviceIdentity():Promise<void> {
  const {data:existing,error:sessionError}=await hoviyatSupabase.auth.getSession();
  if(sessionError) throw sessionError;

  if(existing.session?.user) return;

  // HOVIYAT provisions the account silently. No phone, SMS, email, password,
  // QR, administrator approval, or guest-mode screen is shown to the user.
  const {data,error}=await hoviyatSupabase.functions.invoke('hoviyat-device-auth',{
    body:{client:'hoviyat-webk'}
  });
  if(error) {
    const context=(error as any)?.context;
    let detail=String(error.message||'Edge Function failed');
    if(context && typeof context.clone==='function') {
      try {
        const payload=await context.clone().json();
        const code=String(payload?.error||payload?.code||'');
        const status=Number(context.status||0);
        detail=[status?('HTTP '+status):'',code].filter(Boolean).join(' · ')||detail;
      } catch {
        detail='HTTP '+String(context.status||'error');
      }
    }
    throw new Error('ساخت خودکار حساب هویت انجام نشد: '+detail);
  }
  const accessToken=String(data?.session?.access_token||'');
  const refreshToken=String(data?.session?.refresh_token||'');
  if(!accessToken||!refreshToken) throw new Error('نشست خودکار هویت از سرور دریافت نشد.');
  const {error:setSessionError}=await hoviyatSupabase.auth.setSession({
    access_token:accessToken,
    refresh_token:refreshToken
  });
  if(setSessionError) throw setSessionError;
}

function showHoviyatBootstrapError(error:unknown):void {
  console.error('[HOVIYAT] Startup bootstrap failed:',error);
  if(typeof document==='undefined'||!document.body) return;
  document.getElementById('hoviyat-bootstrap-error')?.remove();

  const panel=document.createElement('section');
  panel.id='hoviyat-bootstrap-error';
  panel.setAttribute('role','alert');
  panel.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#f47721;color:#fff;font-family:system-ui,sans-serif;text-align:center;box-sizing:border-box';

  const card=document.createElement('div');
  card.style.cssText='width:min(100%,420px);padding:26px 22px;border-radius:20px;background:#fff;color:#202124;box-shadow:0 12px 40px #0003';

  const title=document.createElement('h2');
  title.textContent='راه‌اندازی هویت کامل نشد';
  title.style.cssText='margin:0 0 12px;font-size:20px';

  const detail=document.createElement('p');
  detail.textContent=error instanceof Error?error.message:String(error);
  detail.style.cssText='margin:0 0 20px;direction:rtl;overflow-wrap:anywhere;font-size:14px;line-height:1.8';

  const retry=document.createElement('button');
  retry.type='button';
  retry.textContent='تلاش دوباره';
  retry.style.cssText='border:0;border-radius:12px;padding:12px 24px;background:#f47721;color:#fff;font-size:15px;font-weight:600';
  retry.addEventListener('click',()=>window.location.reload());

  card.append(title,detail,retry);
  panel.append(card);
  document.body.append(panel);
}

function hoviyatMarkBootStage(stage:string):void {
  (window as any).__hoviyatBootStage=stage;
  console.info('[HOVIYAT_BOOT]',stage);
  window.dispatchEvent(new CustomEvent('hoviyat:boot-stage',{detail:stage}));
}

async function hoviyatWithTimeout<T>(operation:Promise<T>,stage:string,timeoutMs:number):Promise<T> {
  let timer:number|undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_,reject)=>{
        timer=window.setTimeout(()=>reject(new Error('HOVIYAT_STARTUP_TIMEOUT:'+stage+':'+timeoutMs+'ms')),timeoutMs);
      })
    ]);
  } finally {
    if(timer!==undefined) window.clearTimeout(timer);
  }
}

export async function ensureHoviyatAuthenticated():Promise<boolean> {
  document.title='هویت';
  try {
    hoviyatMarkBootStage('auth-session-check');
    await hoviyatWithTimeout(ensureSilentDeviceIdentity(),'device-auth',18000);
    hoviyatMarkBootStage('auth-session-ready');
    await hoviyatWithTimeout(syncHoviyatDeviceSession(),'device-session-sync',12000);
    hoviyatMarkBootStage('device-session-ready');
    await hoviyatWithTimeout(recordHoviyatLoginEvent(),'login-event',12000);
    hoviyatMarkBootStage('login-event-ready');
    const {initializeDeviceSecurity}=await import('./deviceSecurity');
    const securityState=await hoviyatWithTimeout(initializeDeviceSecurity(),'device-security',7000);
    if(securityState.warning) console.warn('[HOVIYAT] screenshot shield initialized fail-closed:',securityState.warning);
    hoviyatMarkBootStage('device-security-ready');
    hoviyatMarkBootStage('auth-ready');
    startHoviyatSessionHeartbeat();
    return true;
  } catch(error) {
    hoviyatMarkBootStage('auth-bootstrap-failed');
    showHoviyatBootstrapError(error);
    return false;
  }
}
