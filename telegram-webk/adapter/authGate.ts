import {hoviyatSupabase} from './supabaseClient';

const styles = [
  '#hoviyat-supabase-auth{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:24px;background:radial-gradient(circle at 50% 0%,#44210f 0%,#101318 48%,#080b10 100%);color:#f7f4ef;font-family:system-ui,sans-serif}',
  '#hoviyat-supabase-auth *{box-sizing:border-box}',
  '#hoviyat-supabase-auth .hv-card{width:min(100%,420px);max-height:calc(100dvh - 40px);overflow:auto;padding:30px;border:1px solid #ffffff20;border-radius:26px;background:#111720ed;box-shadow:0 24px 80px #0009;backdrop-filter:blur(20px)}',
  '#hoviyat-supabase-auth .hv-mark{width:72px;height:72px;margin:0 auto 16px;border-radius:22px;background:#f45a00;display:grid;place-items:center;font-size:30px;font-weight:900;color:#fff}',
  '#hoviyat-supabase-auth h1{margin:0;text-align:center;font-size:26px}',
  '#hoviyat-supabase-auth .hv-sub{margin:8px 0 18px;text-align:center;color:#aab4c1;font-size:13px}',
  '#hoviyat-supabase-auth .hv-security-note{margin:0 0 18px;color:#aab4c1;font-size:11px;line-height:1.7;text-align:center}',
  '#hoviyat-supabase-auth label{display:block;margin:13px 0 6px;color:#cbd2dc;font-size:12px}',
  '#hoviyat-supabase-auth input{width:100%;height:46px;padding:0 13px;border:1px solid #34404f;border-radius:12px;background:#0b1017;color:#fff;font:inherit;outline:none}',
  '#hoviyat-supabase-auth input:focus{border-color:#f45a00;box-shadow:0 0 0 3px #f45a0030}',
  '#hoviyat-supabase-auth button{width:100%;min-height:46px;margin-top:12px;border:0;border-radius:12px;background:#f45a00;color:white;font:inherit;font-weight:700;cursor:pointer}',
  '#hoviyat-supabase-auth button:disabled{opacity:.55;cursor:wait}',
  '#hoviyat-supabase-auth .hv-switch{background:#26303c;color:#ffb184}',
  '#hoviyat-supabase-auth .hv-message{min-height:24px;margin-top:12px;color:#f8bc8e;font-size:12px;line-height:1.7;text-align:center}',
  '#hoviyat-supabase-auth [hidden]{display:none!important}'
].join('\n');

function normalizePhone(value: string): string {
  const map: Record<string,string> = {
    "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9",
    "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9"
  };
  let phone=String(value||"").replace(/[۰-۹٠-٩]/g,digit=>map[digit]||digit)
    .trim().replace(/[\s().-]/g,"");
  if(phone.startsWith("00")) phone="+"+phone.slice(2);
  if(!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error("شماره را با کد کشور وارد کن؛ مثال: +98912XXXXXXX");
  return phone;
}

async function phoneLoginEmail(phone:string):Promise<string> {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("HOVIYAT_PHONE_LOGIN_V1:"+phone));
  const hash=[...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
  return "p"+hash+"@login.hoviyat.invalid";
}

async function getPhoneIdentity():Promise<{phone:string;verified:boolean}|null> {
  const {data,error}=await hoviyatSupabase.rpc('get_my_phone_login_identifier');
  if(error) throw error;
  const row=Array.isArray(data)?data[0]:data;
  if(!row?.phone) return null;
  return {phone:String(row.phone),verified:Boolean(row.phone_verified)};
}

async function recordHoviyatLoginEvent() {
  const {error}=await hoviyatSupabase.rpc('record_hoviyat_login_event');
  if(error) console.warn('[HOVIYAT] login event could not be recorded:',error.message);
}

function deviceId():string {
  const key='hoviyat_device_id';
  try {
    let value=localStorage.getItem(key);
    if(value&&/^[a-zA-Z0-9._:-]{12,128}$/.test(value)) return value;
    value=globalThis.crypto?.randomUUID?.()||('hv-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
    localStorage.setItem(key,value);
    return value;
  } catch {
    return globalThis.crypto?.randomUUID?.()||('hv-'+Date.now().toString(36));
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

function startHoviyatSessionHeartbeat():void {
  const w=window as any;
  if(w.__hoviyatSessionHeartbeat) return;
  let running=false;
  const tick=async() => {
    if(running) return;
    running=true;
    try {
      await syncHoviyatDeviceSession();
    } catch(error) {
      const message=error instanceof Error?error.message:String(error);
      if(/session has been revoked|HOVIYAT_SESSION_REVOKED|phone login identifier is missing/i.test(message)) {
        await hoviyatSupabase.auth.signOut({scope:'local'});
        w.__hoviyatSessionHeartbeat=null;
        location.reload();
      } else {
        console.warn('[HOVIYAT] device session heartbeat failed:',message);
      }
    } finally { running=false; }
  };
  w.__hoviyatSessionHeartbeat=setInterval(tick,30000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void tick();});
  void tick();
}

async function finishHoviyatLogin():Promise<void> {
  const identity=await getPhoneIdentity();
  if(!identity) {
    await hoviyatSupabase.auth.signOut({scope:'local'});
    throw new Error('شناسهٔ شماره برای این حساب ثبت نشده است؛ ورود انجام نشد.');
  }
  await syncHoviyatDeviceSession();
  startHoviyatSessionHeartbeat();
  await recordHoviyatLoginEvent();
}

export async function ensureHoviyatAuthenticated():Promise<boolean> {
  document.title='هویت';
  const {data:sessionData,error:sessionError}=await hoviyatSupabase.auth.getSession();
  if(sessionError) throw sessionError;

  if(sessionData.session) {
    const {data:userData,error:userError}=await hoviyatSupabase.auth.getUser();
    if(userError) throw userError;
    if(userData.user) {
      try {
        await finishHoviyatLogin();
        return true;
      } catch(error) {
        console.warn('[HOVIYAT] stale session rejected:',error);
        await hoviyatSupabase.auth.signOut({scope:'local'});
      }
    }
  }

  let style=document.getElementById('hoviyat-supabase-auth-style') as HTMLStyleElement|null;
  if(!style) {
    style=document.createElement('style');
    style.id='hoviyat-supabase-auth-style';
    style.textContent=styles;
    document.head.append(style);
  }

  document.getElementById('hoviyat-supabase-auth')?.remove();
  const root=document.createElement('div');
  root.id='hoviyat-supabase-auth';
  root.innerHTML=[
    '<section class="hv-card" dir="rtl">',
    '<div class="hv-mark">ه</div>',
    '<h1>هویت</h1>',
    '<p class="hv-sub">ورود امن با شمارهٔ حساب و رمز عبور</p>',
    '<p class="hv-security-note">در این نسخه کد یک‌بارمصرف وجود ندارد. شماره فقط شناسهٔ ورود است و تا زمانی که مالکیت آن جداگانه تأیید نشود، برای جست‌وجوی مخاطبین یا نشان Verified استفاده نمی‌شود.</p>',
    '<form id="hv-auth-form">',
    '<div id="hv-credentials">',
    '<label for="hv-phone">شماره تلفن با کد کشور</label>',
    '<input id="hv-phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+98912XXXXXXX" dir="ltr" required />',
    '<label for="hv-password">رمز عبور</label>',
    '<input id="hv-password" type="password" autocomplete="current-password" minlength="10" maxlength="128" required />',
    '<div id="hv-signup-fields" hidden>',
    '<label for="hv-username">شناسه کاربری</label>',
    '<input id="hv-username" type="text" autocomplete="username" minlength="3" maxlength="20" />',
    '<label for="hv-display-name">نام نمایشی</label>',
    '<input id="hv-display-name" type="text" maxlength="48" />',
    '</div>',
    '</div>',
    '<button id="hv-submit" type="submit">ورود به هویت</button>',
    '<button id="hv-toggle" class="hv-switch" type="button">حساب ندارید؟ ثبت‌نام</button>',
    '<div id="hv-message" class="hv-message" role="status" aria-live="polite"></div>',
    '</form>',
    '</section>'
  ].join('');
  document.body.append(root);

  const form=root.querySelector('#hv-auth-form') as HTMLFormElement;
  const phoneInput=root.querySelector('#hv-phone') as HTMLInputElement;
  const passwordInput=root.querySelector('#hv-password') as HTMLInputElement;
  const username=root.querySelector('#hv-username') as HTMLInputElement;
  const displayName=root.querySelector('#hv-display-name') as HTMLInputElement;
  const signupFields=root.querySelector('#hv-signup-fields') as HTMLDivElement;
  const submit=root.querySelector('#hv-submit') as HTMLButtonElement;
  const toggle=root.querySelector('#hv-toggle') as HTMLButtonElement;
  const message=root.querySelector('#hv-message') as HTMLDivElement;
  let mode:'login'|'signup'='login';

  const say=(value:string)=>{message.textContent=value;};
  toggle.addEventListener('click',()=>{
    mode=mode==='login'?'signup':'login';
    signupFields.hidden=mode!=='signup';
    username.required=mode==='signup';
    displayName.required=false;
    submit.textContent=mode==='signup'?'ساخت حساب هویت':'ورود به هویت';
    toggle.textContent=mode==='signup'?'حساب دارید؟ ورود':'حساب ندارید؟ ثبت‌نام';
    passwordInput.autocomplete=mode==='signup'?'new-password':'current-password';
    say('');
  });

  form.addEventListener('submit',async(event)=>{
    event.preventDefault();
    submit.disabled=true;
    toggle.disabled=true;
    say('');
    try {
      const phone=normalizePhone(phoneInput.value);
      const password=passwordInput.value;
      if(password.length<10) throw new Error('رمز عبور باید حداقل ۱۰ نویسه باشد.');

      if(mode==='signup') {
        const handle=username.value.trim().toLowerCase();
        if(!/^[a-z0-9_]{3,20}$/.test(handle)) {
          throw new Error('شناسه باید ۳ تا ۲۰ نویسه و شامل حروف کوچک انگلیسی، عدد یا _ باشد.');
        }
        const {data,error}=await hoviyatSupabase.functions.invoke('hoviyat-auth',{
          body:{
            action:'signup',
            phone,
            password,
            username:handle,
            displayName:displayName.value.trim()||handle
          }
        });
        if(error) throw new Error(error.message||'ساخت حساب انجام نشد.');
        if(!data?.access_token||!data?.refresh_token) throw new Error(data?.message||'ساخت نشست ورود انجام نشد.');
        const {error:sessionError}=await hoviyatSupabase.auth.setSession({
          access_token:data.access_token,
          refresh_token:data.refresh_token
        });
        if(sessionError) throw sessionError;
        await finishHoviyatLogin();
        location.reload();
        return;
      }

      const alias=await phoneLoginEmail(phone);
      let result=await hoviyatSupabase.auth.signInWithPassword({email:alias,password});
      if(result.error) {
        // Compatibility path for accounts created before the no-OTP phone-login migration.
        result=await hoviyatSupabase.auth.signInWithPassword({phone,password});
      }
      if(result.error) {
        if(/phone not confirmed|not confirmed/i.test(result.error.message||'')) {
          throw new Error('این حساب قدیمی هنوز تأیید تلفن نشده است. در این نسخه OTP نمایش داده نمی‌شود؛ برای انتقال حساب با پشتیبانی هویت تماس بگیر.');
        }
        throw new Error('شماره یا رمز عبور صحیح نیست.');
      }
      await finishHoviyatLogin();
      location.reload();
    } catch(error) {
      say(error instanceof Error?error.message:'ورود ناموفق بود.');
    } finally {
      submit.disabled=false;
      toggle.disabled=false;
    }
  });

  return false;
}
