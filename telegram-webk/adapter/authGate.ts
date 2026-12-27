import {hoviyatSupabase} from './supabaseClient';
import {
  requestHoviyatPasswordRecovery,resendHoviyatSignupEmail,
  signInWithHoviyatEmail,signUpWithHoviyatEmail,updateHoviyatPassword
} from './emailAuth';

let heartbeatStarted=false;
let authStateSubscription:{unsubscribe:()=>void}|undefined;

function deviceId():string {
  const key='hoviyat_device_id';
  try {
    let value=localStorage.getItem(key);
    if(value&&/^[a-zA-Z0-9._:-]{12,128}$/.test(value)) return value;
    value=crypto.randomUUID();
    localStorage.setItem(key,value);
    return value;
  } catch { return crypto.randomUUID(); }
}

async function syncHoviyatDeviceSession():Promise<string> {
  const ua=navigator.userAgent||'';
  const platform=/Android/i.test(ua)?'Android':/iPhone|iPad/i.test(ua)?'iOS':/Windows/i.test(ua)?'Windows':/Mac OS/i.test(ua)?'macOS':'Web';
  const {data,error}=await hoviyatSupabase.rpc('sync_hoviyat_device_session',{
    p_device_id:deviceId(),
    p_device_label:platform==='Android'?'هویت · Android':platform==='iOS'?'هویت · iOS':'هویت · '+platform,
    p_platform:platform,p_system_version:ua.slice(0,64),p_app_version:'HOVIYAT Web K'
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

function humanAuthError(error:unknown):string {
  const message=error instanceof Error?error.message:String(error||'');
  const value=message.toLowerCase();
  if(message==='HOVIYAT_INVALID_EMAIL') return 'ایمیل را با قالب صحیح وارد کنید.';
  if(message==='HOVIYAT_INVALID_USERNAME') return 'شناسه باید ۳ تا ۲۰ نویسه و شامل حروف انگلیسی، عدد یا زیرخط باشد.';
  if(message==='HOVIYAT_INVALID_PASSWORD'||message==='HOVIYAT_PASSWORD_TOO_SHORT') return 'رمز عبور باید دست‌کم ۱۰ نویسه داشته باشد.';
  if(message==='HOVIYAT_EMAIL_NOT_CONFIRMED'||value.includes('email not confirmed')) return 'ایمیل هنوز تأیید نشده است. صندوق ورودی و هرزنامه را بررسی کنید یا لینک تأیید را دوباره بفرستید.';
  if(message==='HOVIYAT_EMAIL_CONFIRMATION_MUST_BE_ENABLED') return 'ثبت‌نام متوقف شد: گزینهٔ تأیید ایمیل در تنظیمات Supabase Auth خاموش است. آن را فعال کنید و دوباره ثبت‌نام کنید.';
  if(value.includes('invalid login credentials')) return 'ایمیل یا رمز عبور صحیح نیست.';
  if(value.includes('user already registered')) return 'این ایمیل قبلاً ثبت شده است؛ وارد شوید یا بازیابی رمز را انجام دهید.';
  if(value.includes('rate limit')) return 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.';
  if(value.includes('network')||value.includes('fetch')) return 'اتصال به سرور هویت برقرار نشد. اینترنت و وضعیت Supabase را بررسی کنید.';
  return message||'عملیات احراز هویت انجام نشد.';
}

function addAuthStyles():void {
  if(document.getElementById('hoviyat-email-auth-style')) return;
  const style=document.createElement('style');
  style.id='hoviyat-email-auth-style';
  style.textContent=[
    '#hoviyat-email-auth{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;overflow:auto;padding:20px;box-sizing:border-box;background:radial-gradient(ellipse at 50% 0,rgba(244,119,33,.16),transparent 55%),#101522;color:#edf1f7;font-family:inherit}',
    '#hoviyat-email-auth *{box-sizing:border-box}',
    '#hoviyat-email-auth .hv-auth-card{width:min(440px,100%);padding:30px 26px;border:1px solid rgba(255,255,255,.1);border-radius:24px;background:rgba(25,31,45,.96);box-shadow:0 24px 80px #0007}',
    '#hoviyat-email-auth .hv-brand{display:flex;align-items:center;gap:10px;color:#ff9b50;font-weight:850;font-size:19px;letter-spacing:1px}',
    '#hoviyat-email-auth h1{margin:18px 0 6px;font-size:23px}',
    '#hoviyat-email-auth .hv-subtitle{margin:0 0 20px;color:#aab4c5;font-size:13px;line-height:1.9}',
    '#hoviyat-email-auth form{display:grid;gap:12px}',
    '#hoviyat-email-auth label{display:grid;gap:7px;color:#c5ccda;font-size:13px}',
    '#hoviyat-email-auth input{width:100%;min-height:48px;padding:11px 13px;border:1px solid #3a4355;border-radius:12px;background:#141a27;color:#fff;font:inherit;outline:none}',
    '#hoviyat-email-auth input:focus{border-color:#f47721;box-shadow:0 0 0 3px #f4772125}',
    '#hoviyat-email-auth .hv-primary{min-height:48px;margin-top:3px;border:0;border-radius:12px;background:#f47721;color:#fff;font:inherit;font-weight:750}',
    '#hoviyat-email-auth .hv-link{display:inline-block;padding:8px 3px;border:0;background:transparent;color:#ffad70;text-align:center;text-decoration:none;font:inherit;font-size:13px}',
    '#hoviyat-email-auth .hv-actions{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:13px}',
    '#hoviyat-email-auth .hv-notice{min-height:24px;margin-top:14px;color:#a9d8bd;font-size:13px;line-height:1.8;overflow-wrap:anywhere}',
    '#hoviyat-email-auth .hv-notice[data-error="true"]{color:#ffb0a8}',
    '#hoviyat-email-auth [hidden]{display:none!important}'
  ].join('');
  document.head.append(style);
}

function showHoviyatEmailAuth(initialNotice?:string):void {
  if(typeof document==='undefined'||!document.body) return;
  addAuthStyles();
  let panel=document.getElementById('hoviyat-email-auth');
  if(!panel) {
    panel=document.createElement('main');
    panel.id='hoviyat-email-auth';
    panel.dir='rtl';
    panel.innerHTML=[
      '<section class="hv-auth-card" aria-labelledby="hv-auth-title">',
      '<div class="hv-brand"><span aria-hidden="true">ه</span><span>HOVIYAT</span></div>',
      '<h1 id="hv-auth-title">ورود به پیام‌رسان هویت</h1>',
      '<p class="hv-subtitle">با ایمیل و رمز عبور وارد شوید یا حساب جدید بسازید. برای فعال‌سازی حساب، تأیید ایمیل لازم است.</p>',
      '<form id="hv-auth-login" novalidate>',
      '<label>ایمیل<input id="hv-login-email" name="email" type="email" inputmode="email" autocomplete="email" dir="ltr" required maxlength="254"></label>',
      '<label>رمز عبور<input name="password" type="password" autocomplete="current-password" required minlength="8"></label>',
      '<button class="hv-primary" type="submit">ورود</button></form>',
      '<form id="hv-auth-signup" hidden novalidate>',
      '<label>ایمیل<input name="email" type="email" autocomplete="email" dir="ltr" required maxlength="254"></label>',
      '<label>نام کاربری<input name="username" type="text" autocomplete="username" required minlength="3" maxlength="20" pattern="[A-Za-z0-9_]+" dir="ltr"></label>',
      '<label>نام نمایشی<input name="displayName" type="text" autocomplete="name" maxlength="80"></label>',
      '<label>رمز عبور<input name="password" type="password" autocomplete="new-password" required minlength="10"></label>',
      '<button class="hv-primary" type="submit">ساخت حساب</button></form>',
      '<form id="hv-auth-recovery" hidden novalidate>',
      '<label>رمز عبور جدید<input name="password" type="password" autocomplete="new-password" required minlength="10"></label>',
      '<label>تکرار رمز عبور جدید<input name="confirmPassword" type="password" autocomplete="new-password" required minlength="10"></label>',
      '<button class="hv-primary" type="submit">ثبت رمز جدید</button></form>',
      '<div class="hv-actions">',
      '<a class="hv-link" href="#" id="hv-show-signup">ساخت حساب جدید</a>',
      '<a class="hv-link" href="#" id="hv-show-login" hidden>بازگشت به ورود</a>',
      '<a class="hv-link" href="#" id="hv-forgot">فراموشی رمز عبور</a>',
      '<a class="hv-link" href="#" id="hv-resend" hidden>ارسال دوبارهٔ ایمیل تأیید</a>',
      '</div><div class="hv-notice" id="hv-auth-notice" role="status" aria-live="polite"></div></section>'
    ].join('');
    document.body.append(panel);
  }

  const login=panel.querySelector<HTMLFormElement>('#hv-auth-login')!;
  const signup=panel.querySelector<HTMLFormElement>('#hv-auth-signup')!;
  const recovery=panel.querySelector<HTMLFormElement>('#hv-auth-recovery')!;
  const showSignup=panel.querySelector<HTMLAnchorElement>('#hv-show-signup')!;
  const showLogin=panel.querySelector<HTMLAnchorElement>('#hv-show-login')!;
  const forgot=panel.querySelector<HTMLAnchorElement>('#hv-forgot')!;
  const resend=panel.querySelector<HTMLAnchorElement>('#hv-resend')!;
  const notice=panel.querySelector<HTMLElement>('#hv-auth-notice')!;
  const loginEmail=panel.querySelector<HTMLInputElement>('#hv-login-email')!;
  let pendingEmail='';

  const setNotice=(message:string,isError=false)=>{
    notice.textContent=message;
    notice.dataset.error=isError?'true':'false';
  };
  const setMode=(mode:'login'|'signup'|'recovery')=>{
    login.hidden=mode!=='login';
    signup.hidden=mode!=='signup';
    recovery.hidden=mode!=='recovery';
    showSignup.hidden=mode!=='login';
    showLogin.hidden=mode==='login';
    forgot.hidden=mode!=='login';
    if(mode!=='signup') resend.hidden=true;
    if(mode==='login') loginEmail.focus({preventScroll:true});
  };
  const withBusy=async<T>(button:HTMLButtonElement,action:()=>Promise<T>):Promise<T>=>{
    button.disabled=true;
    try{return await action();}
    finally{button.disabled=false;}
  };

  showSignup.onclick=(event)=>{event.preventDefault();setMode('signup');setNotice('');};
  showLogin.onclick=(event)=>{event.preventDefault();setMode('login');setNotice('');};
  forgot.onclick=async(event)=>{
    event.preventDefault();
    const email=loginEmail.value.trim();
    if(!email){setNotice('ابتدا ایمیل حساب را وارد کنید.',true);loginEmail.focus();return;}
    try{
      await requestHoviyatPasswordRecovery(email);
      setNotice('در صورت وجود حساب، لینک بازیابی به ایمیل ارسال می‌شود. پوشهٔ هرزنامه را هم بررسی کنید.');
    }catch(error){setNotice(humanAuthError(error),true);}
  };
  resend.onclick=async(event)=>{
    event.preventDefault();
    const email=pendingEmail||loginEmail.value.trim();
    try{
      await resendHoviyatSignupEmail(email);
      setNotice('درخواست ارسال مجدد ثبت شد. ایمیل و پوشهٔ هرزنامه را بررسی کنید.');
    }catch(error){setNotice(humanAuthError(error),true);}
  };
  login.onsubmit=async(event)=>{
    event.preventDefault();
    const button=login.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const data=new FormData(login);
    try{
      await withBusy(button,()=>signInWithHoviyatEmail(String(data.get('email')||''),String(data.get('password')||'')));
      window.location.reload();
    }catch(error){setNotice(humanAuthError(error),true);}
  };
  signup.onsubmit=async(event)=>{
    event.preventDefault();
    const button=signup.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const data=new FormData(signup);
    try{
      const result=await withBusy(button,()=>signUpWithHoviyatEmail({
        email:String(data.get('email')||''),password:String(data.get('password')||''),
        username:String(data.get('username')||''),displayName:String(data.get('displayName')||'')
      }));
      pendingEmail=result.email;
      loginEmail.value=result.email;
      signup.reset();
      setMode('login');
      resend.hidden=false;
      setNotice('حساب ثبت شد، اما هنوز فعال نیست. لینک تأیید برای ایمیل ثبت‌شده ارسال شده است؛ پس از تأیید، وارد شوید.');
    }catch(error){
      setNotice(humanAuthError(error),true);
      if(String(error instanceof Error?error.message:error)==='HOVIYAT_EMAIL_CONFIRMATION_MUST_BE_ENABLED') resend.hidden=true;
    }
  };
  recovery.onsubmit=async(event)=>{
    event.preventDefault();
    const data=new FormData(recovery);
    const password=String(data.get('password')||'');
    if(password!==String(data.get('confirmPassword')||'')){setNotice('دو رمز عبور یکسان نیستند.',true);return;}
    const button=recovery.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    try{
      await withBusy(button,()=>updateHoviyatPassword(password));
      setMode('login');
      setNotice('رمز عبور تغییر کرد. اکنون با رمز جدید وارد شوید.');
      window.history.replaceState({},document.title,window.location.pathname);
    }catch(error){setNotice(humanAuthError(error),true);}
  };

  const recoveryLink=new URLSearchParams(window.location.search).get('hoviyat_flow')==='recovery'
    || new URLSearchParams(window.location.search).get('type')==='recovery'
    || window.location.hash.includes('type=recovery');
  setMode(recoveryLink?'recovery':'login');
  if(initialNotice) setNotice(initialNotice,true);
  if(!authStateSubscription) {
    const {data}=hoviyatSupabase.auth.onAuthStateChange((event,session)=>{
      if(event==='PASSWORD_RECOVERY') {
        setMode('recovery');
        setNotice('رمز عبور جدید را ثبت کنید.');
      } else if(event==='SIGNED_IN'&&session&&document.getElementById('hoviyat-email-auth')) {
        window.location.reload();
      }
    });
    authStateSubscription=data.subscription;
  }
}

function startHoviyatSessionHeartbeat():void {
  if(heartbeatStarted) return;
  heartbeatStarted=true;
  let running=false;
  const tick=async()=>{
    if(running) return;
    running=true;
    try { await syncHoviyatDeviceSession(); }
    catch(error) { console.warn('[HOVIYAT] session heartbeat failed:',error instanceof Error?error.message:String(error)); }
    finally { running=false; }
  };
  window.setInterval(()=>{void tick();},30000);
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible') void tick();
  });
}

export async function ensureHoviyatAuthenticated():Promise<boolean> {
  document.title='هویت';
  try {
    const {data,error}=await hoviyatSupabase.auth.getSession();
    if(error) throw error;
    if(new URLSearchParams(window.location.search).get('hoviyat_flow')==='recovery') {
      showHoviyatEmailAuth();
      return false;
    }
    if(!data.session?.user) {
      showHoviyatEmailAuth();
      return false;
    }
    if(!data.session.user.email_confirmed_at) {
      await hoviyatSupabase.auth.signOut({scope:'local'});
      showHoviyatEmailAuth('ایمیل این حساب تأیید نشده است. پس از تأیید ایمیل دوباره وارد شوید.');
      return false;
    }
    // A real Supabase session is enough to start; device telemetry is retried in background.
    try {
      await syncHoviyatDeviceSession();
      await recordHoviyatLoginEvent();
    } catch(error) {
      console.warn('[HOVIYAT] non-blocking session registration failed:',error instanceof Error?error.message:String(error));
    }
    startHoviyatSessionHeartbeat();
    document.getElementById('hoviyat-email-auth')?.remove();
    return true;
  } catch(error) {
    console.error('[HOVIYAT] Auth bootstrap failed:',error);
    showHoviyatEmailAuth('اتصال به سرویس ورود هویت برقرار نشد: '+humanAuthError(error));
    return false;
  }
}
