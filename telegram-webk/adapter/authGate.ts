import {hoviyatSupabase} from './supabaseClient';

let heartbeatStarted=false;
let lastRecordedAuthSession='';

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
  const sessionId=String((data.session?.user as any)?.id||'')+':'+String((data.session as any)?.user?.id||'');
  if(!data.session) throw new Error('HOVIYAT_AUTH_SESSION_MISSING');
  const authSessionId=String((data.session as any).access_token||'').slice(-48);
  if(lastRecordedAuthSession===authSessionId) return;
  const result=await hoviyatSupabase.rpc('record_hoviyat_login_event');
  if(result.error) throw result.error;
  lastRecordedAuthSession=authSessionId;
  void sessionId;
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
  const {data,error}=await hoviyatSupabase.auth.signInAnonymously({
    options:{
      data:{
        display_name:'کاربر هویت',
        client:'hoviyat-webk'
      }
    }
  });
  if(error) {
    const message=String(error.message||'');
    if(/anonymous.*disabled|anonymous.*not.*enabled|signup is disabled/i.test(message)) {
      throw new Error('ورود خودکار هویت هنوز در تنظیمات Auth سرور فعال نشده است.');
    }
    throw new Error('ساخت خودکار حساب هویت انجام نشد: '+message);
  }
  if(!data.session||!data.user) throw new Error('نشست خودکار هویت ساخته نشد.');
}

export async function ensureHoviyatAuthenticated():Promise<boolean> {
  document.title='هویت';
  await ensureSilentDeviceIdentity();
  await syncHoviyatDeviceSession();
  startHoviyatSessionHeartbeat();
  await recordHoviyatLoginEvent();
  return true;
}
