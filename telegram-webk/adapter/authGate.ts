import {hoviyatSupabase} from './supabaseClient';

const styles = `
#hoviyat-supabase-auth{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:24px;background:radial-gradient(circle at 50% 0%,#44210f 0%,#101318 48%,#080b10 100%);color:#f7f4ef;font-family:system-ui,sans-serif}
#hoviyat-supabase-auth *{box-sizing:border-box}
#hoviyat-supabase-auth .hv-card{width:min(100%,420px);padding:30px;border:1px solid #ffffff20;border-radius:26px;background:#111720ed;box-shadow:0 24px 80px #0009;backdrop-filter:blur(20px)}
#hoviyat-supabase-auth .hv-mark{width:72px;height:72px;margin:0 auto 16px;border-radius:22px;background:#f45a00;display:grid;place-items:center;font-size:30px;font-weight:900;color:#fff}
#hoviyat-supabase-auth h1{margin:0;text-align:center;font-size:26px}
#hoviyat-supabase-auth .hv-sub{margin:8px 0 24px;text-align:center;color:#aab4c1;font-size:13px}
#hoviyat-supabase-auth label{display:block;margin:13px 0 6px;color:#cbd2dc;font-size:12px}
#hoviyat-supabase-auth input{width:100%;height:46px;padding:0 13px;border:1px solid #34404f;border-radius:12px;background:#0b1017;color:#fff;font:inherit;outline:none}
#hoviyat-supabase-auth input:focus{border-color:#f45a00;box-shadow:0 0 0 3px #f45a0030}
#hoviyat-supabase-auth button{width:100%;height:46px;margin-top:18px;border:0;border-radius:12px;background:#f45a00;color:white;font:inherit;font-weight:700;cursor:pointer}
#hoviyat-supabase-auth .hv-switch{display:block;margin-top:15px;text-align:center;color:#ff9b60;background:none;border:0;height:auto;font-size:13px}
#hoviyat-supabase-auth .hv-message{min-height:20px;margin-top:12px;color:#f8bc8e;font-size:12px;line-height:1.6;text-align:center}
`;

async function recordHoviyatLoginEvent() {
  const {error} = await hoviyatSupabase.rpc('record_hoviyat_login_event');
  if(error) console.warn('[HOVIYAT] login event could not be recorded:', error.message);
}

export async function ensureHoviyatAuthenticated(): Promise<boolean> {
  document.title = 'هویت';
  const {data, error} = await hoviyatSupabase.auth.getSession();
  if(error) throw error;
  if(data.session?.user?.id) {
    await recordHoviyatLoginEvent();
    return true;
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
  root.innerHTML = `
    <section class="hv-card" dir="rtl">
      <div class="hv-mark">ه</div>
      <h1>هویت</h1>
      <p class="hv-sub">ورود امن با حساب مستقل هویت و Supabase</p>
      <form id="hv-login-form">
        <label for="hv-email">ایمیل</label>
        <input id="hv-email" type="email" autocomplete="email" required />
        <label for="hv-password">رمز عبور</label>
        <input id="hv-password" type="password" autocomplete="current-password" minlength="8" required />
        <div id="hv-signup-fields" hidden>
          <label for="hv-username">شناسه کاربری</label>
          <input id="hv-username" type="text" autocomplete="username" minlength="3" maxlength="20" />
          <label for="hv-display-name">نام نمایشی</label>
          <input id="hv-display-name" type="text" maxlength="48" />
        </div>
        <button id="hv-submit" type="submit">ورود به هویت</button>
        <button id="hv-toggle" class="hv-switch" type="button">حساب ندارید؟ ثبت‌نام</button>
        <div id="hv-message" class="hv-message" role="status" aria-live="polite"></div>
      </form>
    </section>`;
  document.body.append(root);

  const form = root.querySelector('#hv-login-form') as HTMLFormElement;
  const username = root.querySelector('#hv-username') as HTMLInputElement;
  const displayName = root.querySelector('#hv-display-name') as HTMLInputElement;
  const signupFields = root.querySelector('#hv-signup-fields') as HTMLDivElement;
  const submit = root.querySelector('#hv-submit') as HTMLButtonElement;
  const toggle = root.querySelector('#hv-toggle') as HTMLButtonElement;
  const message = root.querySelector('#hv-message') as HTMLDivElement;
  let signup = false;
  toggle.addEventListener('click', () => {
    signup = !signup;
    signupFields.hidden = !signup;
    username.required = signup;
    displayName.required = signup;
    submit.textContent = signup ? 'ساخت حساب هویت' : 'ورود به هویت';
    toggle.textContent = signup ? 'حساب دارید؟ ورود' : 'حساب ندارید؟ ثبت‌نام';
    message.textContent = '';
  });

  form.addEventListener('submit', async(event) => {
    event.preventDefault();
    submit.disabled = true;
    message.textContent = 'در حال ارتباط امن با هویت…';
    try {
      const email = (root.querySelector('#hv-email') as HTMLInputElement).value.trim();
      const password = (root.querySelector('#hv-password') as HTMLInputElement).value;
      if(signup) {
        const handle = username.value.trim().toLowerCase();
        if(!/^[a-z0-9_]{3,20}$/.test(handle)) throw new Error('شناسه باید ۳ تا ۲۰ نویسه و شامل حروف کوچک انگلیسی، عدد یا _ باشد.');
        const {data: created, error: createError} = await hoviyatSupabase.auth.signUp({
          email,
          password,
          options: {data:{username:handle, display_name:displayName.value.trim() || handle}}
        });
        if(createError) throw createError;
        if(created.session) {
          await recordHoviyatLoginEvent();
          location.reload();
          return;
        }
        message.textContent = 'حساب ثبت شد. ایمیل تأیید را بررسی کن و سپس وارد شو.';
      } else {
        const {error: loginError} = await hoviyatSupabase.auth.signInWithPassword({email, password});
        if(loginError) throw loginError;
        await recordHoviyatLoginEvent();
        location.reload();
        return;
      }
    } catch(err) {
      message.textContent = err instanceof Error ? err.message : 'ورود ناموفق بود.';
    } finally {
      submit.disabled = false;
    }
  });

  return false;
}
