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
  '#hoviyat-supabase-auth .hv-switch,#hoviyat-supabase-auth .hv-back{background:#26303c;color:#ffb184}',
  '#hoviyat-supabase-auth .hv-message{min-height:24px;margin-top:12px;color:#f8bc8e;font-size:12px;line-height:1.7;text-align:center}',
  '#hoviyat-supabase-auth .hv-phone-hint{margin:8px 0 0;color:#aab4c1;font-size:12px;text-align:center;direction:ltr}',
  '#hoviyat-supabase-auth [hidden]{display:none!important}'
].join('\n');

function normalizePhone(value: string): string {
  const map: Record<string,string> = {
    "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9",
    "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9"
  };
  let phone = String(value || "").replace(/[۰-۹٠-٩]/g, digit => map[digit] || digit)
    .trim().replace(/[\s().-]/g, "");
  if(phone.startsWith("00")) phone = "+" + phone.slice(2);
  if(!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error("شماره را با کد کشور وارد کن؛ مثال: +98912XXXXXXX");
  return phone;
}

function isPhoneVerified(user: any): boolean {
  return Boolean(user?.phone && user?.phone_confirmed_at);
}

async function recordHoviyatLoginEvent() {
  const {error} = await hoviyatSupabase.rpc('record_hoviyat_login_event');
  if(error) console.warn('[HOVIYAT] login event could not be recorded:', error.message);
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
    if(running||!hoviyatSupabase.auth.getSession) return;
    running=true;
    try {
      await syncHoviyatDeviceSession();
    } catch(error) {
      const message=error instanceof Error?error.message:String(error);
      if(/session has been revoked|HOVIYAT_SESSION_REVOKED|Verified phone required/i.test(message)) {
        await hoviyatSupabase.auth.signOut({scope:'local'});
        w.__hoviyatSessionHeartbeat=null;
        location.reload();
      } else {
        console.warn('[HOVIYAT] device session heartbeat failed:',message);
      }
    } finally { running=false; }
  };
  w.__hoviyatSessionHeartbeat=setInterval(tick,30000);
  document.addEventListener('visibilitychange',() => {
    if(document.visibilityState==='visible') void tick();
  });
  void tick();
}

export async function ensureHoviyatAuthenticated(): Promise<boolean> {
  document.title = 'هویت';
  const {data:sessionData,error:sessionError} = await hoviyatSupabase.auth.getSession();
  if(sessionError) throw sessionError;

  if(sessionData.session) {
    const {data:userData,error:userError} = await hoviyatSupabase.auth.getUser();
    if(userError) throw userError;
    if(isPhoneVerified(userData.user)) {
      await syncHoviyatDeviceSession();
      startHoviyatSessionHeartbeat();
      await recordHoviyatLoginEvent();
      return true;
    }
    await hoviyatSupabase.auth.signOut({scope:'local'});
  }

  let style = document.getElementById('hoviyat-supabase-auth-style') as HTMLStyleElement | null;
  if(!style) {
    style = document.createElement('style');
    style.id = 'hoviyat-supabase-auth-style';
    style.textContent = styles;
    document.head.append(style);
  }

  document.getElementById('hoviyat-supabase-auth')?.remove();
  const root = document.createElement('div');
  root.id = 'hoviyat-supabase-auth';
  root.innerHTML = [
    '<section class="hv-card" dir="rtl">',
    '<div class="hv-mark">ه</div>',
    '<h1>هویت</h1>',
    '<p class="hv-sub">حساب اصلی هویت · شمارهٔ تلفن تأییدشده و رمز عبور</p>',
    '<p class="hv-security-note">کد یک‌بارمصرف پیامکی برای اثبات مالکیت شماره لازم است. شمارهٔ تأییدنشده اجازهٔ ورود به حساب را نمی‌گیرد.</p>',
    '<form id="hv-auth-form">',
    '<div id="hv-credentials">',
    '<label for="hv-phone">شماره تلفن با کد کشور</label>',
    '<input id="hv-phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+98912XXXXXXX" dir="ltr" required />',
    '<label for="hv-password">رمز عبور</label>',
    '<input id="hv-password" type="password" autocomplete="current-password" minlength="8" required />',
    '<div id="hv-signup-fields" hidden>',
    '<label for="hv-username">شناسه کاربری</label>',
    '<input id="hv-username" type="text" autocomplete="username" minlength="3" maxlength="20" />',
    '<label for="hv-display-name">نام نمایشی</label>',
    '<input id="hv-display-name" type="text" maxlength="48" />',
    '</div>',
    '</div>',
    '<div id="hv-otp-area" hidden>',
    '<label for="hv-otp">کد ۶ رقمی ارسال‌شده با پیامک</label>',
    '<input id="hv-otp" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9۰-۹٠-٩]{6}" maxlength="6" placeholder="••••••" dir="ltr" />',
    '<p class="hv-phone-hint" id="hv-pending-phone"></p>',
    '<button id="hv-resend" class="hv-switch" type="button">ارسال دوبارهٔ کد</button>',
    '<button id="hv-back" class="hv-back" type="button">بازگشت به ورود</button>',
    '</div>',
    '<button id="hv-submit" type="submit">ورود به هویت</button>',
    '<button id="hv-toggle" class="hv-switch" type="button">حساب ندارید؟ ثبت‌نام</button>',
    '<div id="hv-message" class="hv-message" role="status" aria-live="polite"></div>',
    '</form>',
    '</section>'
  ].join('');
  document.body.append(root);

  const form = root.querySelector('#hv-auth-form') as HTMLFormElement;
  const phoneInput = root.querySelector('#hv-phone') as HTMLInputElement;
  const passwordInput = root.querySelector('#hv-password') as HTMLInputElement;
  const username = root.querySelector('#hv-username') as HTMLInputElement;
  const displayName = root.querySelector('#hv-display-name') as HTMLInputElement;
  const signupFields = root.querySelector('#hv-signup-fields') as HTMLDivElement;
  const credentials = root.querySelector('#hv-credentials') as HTMLDivElement;
  const otpArea = root.querySelector('#hv-otp-area') as HTMLDivElement;
  const otpInput = root.querySelector('#hv-otp') as HTMLInputElement;
  const pendingPhone = root.querySelector('#hv-pending-phone') as HTMLParagraphElement;
  const submit = root.querySelector('#hv-submit') as HTMLButtonElement;
  const toggle = root.querySelector('#hv-toggle') as HTMLButtonElement;
  const resend = root.querySelector('#hv-resend') as HTMLButtonElement;
  const back = root.querySelector('#hv-back') as HTMLButtonElement;
  const message = root.querySelector('#hv-message') as HTMLDivElement;

  let mode:'login'|'signup'|'verify'='login';
  let verifyOrigin:'login'|'signup'='signup';
  let pendingNumber='';
  let resendAllowedAt=0;
  let resendTimer:ReturnType<typeof setInterval>|undefined;

  const say = (text:string) => { message.textContent=text; };
  const setBusy = (busy:boolean) => {
    submit.disabled=busy;
    toggle.disabled=busy;
    resend.disabled=busy || Date.now()<resendAllowedAt;
    back.disabled=busy;
  };
  const startResendCooldown = () => {
    resendAllowedAt=Date.now()+60000;
    if(resendTimer) clearInterval(resendTimer);
    const update=() => {
      const remaining=Math.max(0,Math.ceil((resendAllowedAt-Date.now())/1000));
      if(mode==='verify') resend.textContent=remaining>0?'ارسال دوبارهٔ کد ('+remaining+')':'ارسال دوبارهٔ کد';
      resend.disabled=remaining>0;
      if(remaining===0 && resendTimer) {
        clearInterval(resendTimer);
        resendTimer=undefined;
      }
    };
    update();
    resendTimer=setInterval(update,1000);
  };
  const enterVerifyMode = (phone:string,origin:'login'|'signup',text:string) => {
    pendingNumber=phone;
    verifyOrigin=origin;
    mode='verify';
    credentials.hidden=true;
    otpArea.hidden=false;
    toggle.hidden=true;
    submit.textContent='تأیید شماره و ورود';
    otpInput.required=true;
    otpInput.value='';
    pendingPhone.textContent=phone;
    say(text);
    otpInput.focus();
    startResendCooldown();
  };
  const leaveVerifyMode = () => {
    mode=verifyOrigin;
    credentials.hidden=false;
    otpArea.hidden=true;
    toggle.hidden=false;
    otpInput.required=false;
    submit.textContent=mode==='signup'?'ساخت حساب هویت':'ورود به هویت';
    say('');
    phoneInput.focus();
  };
  toggle.addEventListener('click', () => {
    mode=mode==='login'?'signup':'login';
    signupFields.hidden=mode!=='signup';
    username.required=mode==='signup';
    displayName.required=mode==='signup';
    submit.textContent=mode==='signup'?'ساخت حساب هویت':'ورود به هویت';
    toggle.textContent=mode==='signup'?'حساب دارید؟ ورود':'حساب ندارید؟ ثبت‌نام';
    say('');
  });
  back.addEventListener('click',leaveVerifyMode);

  const sendPhoneOtp = async(phone:string) => {
    const {error}=await hoviyatSupabase.auth.resend({type:'sms',phone});
    if(error) throw error;
  };

  resend.addEventListener('click',async() => {
    if(mode!=='verify'||Date.now()<resendAllowedAt) return;
    setBusy(true);
    try {
      await sendPhoneOtp(pendingNumber);
      say('کد تأیید دوباره ارسال شد.');
      startResendCooldown();
    } catch(error) {
      say(error instanceof Error?error.message:'ارسال مجدد کد انجام نشد.');
    } finally {
      setBusy(false);
    }
  });

  form.addEventListener('submit',async(event) => {
    event.preventDefault();
    setBusy(true);
    try {
      if(mode==='verify') {
        const digitMap:Record<string,string>={"۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9","٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9"};
        const token=otpInput.value.replace(/[۰-۹٠-٩]/g,digit=>digitMap[digit]||digit).replace(/\D/g,'');
        if(!/^\d{6}$/.test(token)) throw new Error('کد پیامکی باید دقیقاً ۶ رقم باشد.');
        const {data,error}=await hoviyatSupabase.auth.verifyOtp({phone:pendingNumber,token,type:'sms'});
        if(error) throw error;
        if(!data.session || !isPhoneVerified(data.user)) {
          await hoviyatSupabase.auth.signOut({scope:'local'});
          throw new Error('Supabase کد را پذیرفت، اما وضعیت تأیید شماره در حساب هنوز تأیید نشده است. ورود مسدود شد.');
        }
        if(resendTimer) clearInterval(resendTimer);
        await recordHoviyatLoginEvent();
        location.reload();
        return;
      }

      const phone=normalizePhone(phoneInput.value);
      const password=passwordInput.value;
      if(password.length<8) throw new Error('رمز عبور باید حداقل ۸ نویسه باشد.');

      if(mode==='signup') {
        const handle=username.value.trim().toLowerCase();
        if(!/^[a-z0-9_]{3,20}$/.test(handle)) throw new Error('شناسه باید ۳ تا ۲۰ نویسه و شامل حروف کوچک انگلیسی، عدد یا _ باشد.');
        const {data,error}=await hoviyatSupabase.auth.signUp({
          phone,
          password,
          options:{data:{username:handle,display_name:displayName.value.trim()||handle}}
        });
        if(error) throw error;
        if(data.session && isPhoneVerified(data.user)) {
          await recordHoviyatLoginEvent();
          location.reload();
          return;
        }
        enterVerifyMode(phone,'signup','کد تأیید برای شماره ارسال شد. کد ۶ رقمی را وارد کن.');
        return;
      }

      const {data,error}=await hoviyatSupabase.auth.signInWithPassword({phone,password});
      if(error) {
        if(/phone not confirmed|not confirmed/i.test(error.message||'')) {
          await sendPhoneOtp(phone);
          enterVerifyMode(phone,'login','شمارهٔ این حساب هنوز تأیید نشده است. کد پیامکی جدید را وارد کن.');
          return;
        }
        throw error;
      }
      if(!data.session || !isPhoneVerified(data.user)) {
        await hoviyatSupabase.auth.signOut({scope:'local'});
        try {
          await sendPhoneOtp(phone);
          enterVerifyMode(phone,'login','برای ورود، ابتدا شمارهٔ این حساب را با کد پیامکی تأیید کن.');
          return;
        } catch {
          throw new Error('شمارهٔ حساب تأیید نشده است. تأیید SMS در تنظیمات Supabase Auth باید فعال و ارائه‌دهندهٔ پیامک پیکربندی شده باشد.');
        }
      }
      await recordHoviyatLoginEvent();
      location.reload();
    } catch(error) {
      say(error instanceof Error?error.message:'ورود ناموفق بود.');
    } finally {
      setBusy(false);
    }
  });

  return false;
}
