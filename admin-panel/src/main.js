import { createClient } from '@supabase/supabase-js';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import './style.css';

const SUPABASE_URL = 'https://ejftgzrrjttntbsapjgz.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_K0vqjyCaDbzwBanNNrr8kg_LJ-L-coq';
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  realtime: { params: { eventsPerSecond: 5 } }
});

const root = document.querySelector('#app');
let currentUser = null;
let adminRole = null;
let activeTab = 'reports';
let metrics = {};
let reports = [];

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const date = (v) => v ? new Date(v).toLocaleString('fa-IR') : '—';
const messageOf = (e) => {
  const value = e?.message || String(e || 'خطای نامشخص');
  if (/invalid login credentials/i.test(value)) return 'ایمیل یا رمز عبور درست نیست.';
  if (/email not confirmed/i.test(value)) return 'ایمیل حساب هنوز تأیید نشده است.';
  if (/not authorized|فقط ادمین|permission denied/i.test(value)) return 'دسترسی مدیریتی برای این حساب مجاز نیست.';
  return value;
};

let passwordRecoveryActive = false;

function isAdminRecoveryReturn() {
  try {
    return new URLSearchParams(window.location.search).get('admin-recovery') === '1';
  } catch {
    return false;
  }
}

function getAdminRecoveryRedirect() {
  if (Capacitor.isNativePlatform()) {
    return 'hoviyatadmin://auth-callback?admin-recovery=1';
  }
  const redirect = new URL(window.location.href);
  redirect.search = '';
  redirect.hash = '';
  redirect.searchParams.set('admin-recovery', '1');
  return redirect.toString();
}

async function handleAdminRecoveryDeepLink(rawUrl) {
  let callback;
  try {
    callback = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  if (callback.protocol !== 'hoviyatadmin:' ||
      callback.hostname !== 'auth-callback' ||
      callback.searchParams.get('admin-recovery') !== '1') return false;

  const code = callback.searchParams.get('code');
  if (!code) {
    showAuth('پیوند بازیابی ناقص است؛ دوباره از پنل درخواست بازیابی بدهید.');
    return true;
  }
  try {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) throw error;
    passwordRecoveryActive = true;
    showPasswordRecovery();
  } catch (error) {
    showAuth(messageOf(error));
  }
  return true;
}

async function registerAdminRecoveryDeepLinks() {
  if (!Capacitor.isNativePlatform()) return;
  await App.addListener('appUrlOpen', ({ url }) => {
    void handleAdminRecoveryDeepLink(url);
  });
  const launch = await App.getLaunchUrl();
  if (launch?.url) await handleAdminRecoveryDeepLink(launch.url);
}

function showPasswordRecovery(note = '') {
  passwordRecoveryActive = true;
  root.innerHTML = `
    <main class="auth-wrap">
      <section class="auth-card">
        <div class="brand"><div class="brand-mark">ه</div><div>هویت <small>· بازیابی امن رمز</small></div></div>
        <h1>تعیین رمز عبور جدید</h1>
        <p class="muted">پیوند بازیابی فقط برای نشست تأییدشدهٔ Supabase معتبر است.</p>
        <form id="password-recovery-form">
          <label>رمز عبور جدید<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required /></label>
          <label>تکرار رمز عبور<input name="confirm" type="password" autocomplete="new-password" minlength="12" maxlength="128" required /></label>
          <button class="primary" type="submit">ثبت رمز جدید</button>
          <button class="ghost" id="cancel-recovery" type="button">بازگشت به ورود</button>
        </form>
        <div id="notice" class="notice ${note ? 'error' : ''}" role="status">${esc(note || 'حداقل ۱۲ نویسه انتخاب کنید و از رمز تکراری استفاده نکنید.')}</div>
      </section>
    </main>`;
  root.querySelector('#cancel-recovery').addEventListener('click', async () => {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    passwordRecoveryActive = false;
    const url = new URL(window.location.href);
    url.searchParams.delete('admin-recovery');
    url.hash = '';
    window.history.replaceState({}, '', url);
    showAuth();
  });
  root.querySelector('#password-recovery-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') || '');
    const confirmation = String(form.get('confirm') || '');
    const button = event.currentTarget.querySelector('button[type="submit"]');
    if (password.length < 12 || password.length > 128) {
      showPasswordRecovery('رمز باید بین ۱۲ تا ۱۲۸ نویسه باشد.');
      return;
    }
    if (password !== confirmation) {
      showPasswordRecovery('تکرار رمز عبور با رمز جدید یکسان نیست.');
      return;
    }
    button.disabled = true;
    button.textContent = 'در حال ثبت رمز…';
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!sessionData.session?.user) throw new Error('نشست بازیابی معتبر نیست؛ دوباره درخواست بازیابی بدهید.');
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      passwordRecoveryActive = false;
      const url = new URL(window.location.href);
      url.searchParams.delete('admin-recovery');
      url.hash = '';
      window.history.replaceState({}, '', url);
      await boot();
      notice('رمز عبور تغییر کرد. ورود مدیریتی دوباره بررسی شد.');
    } catch (error) {
      showPasswordRecovery(messageOf(error));
    }
  });
}

function showAdminRecoveryCode(note = '') {
  passwordRecoveryActive = true;
  root.innerHTML = `
    <main class="auth-wrap">
      <section class="auth-card">
        <div class="brand"><div class="brand-mark">ه</div><div>هویت <small>· بازیابی مدیر</small></div></div>
        <h1>بازیابی با کد پشتیبان</h1>
        <p class="muted">این روش فقط با کد بازیابی قبلاً صادرشده و نام کاربری همان حساب کار می‌کند.</p>
        <form id="admin-recovery-code-form">
          <label>نام کاربری مدیر<input name="username" type="text" autocomplete="username" minlength="3" maxlength="20" pattern="[a-zA-Z0-9_]{3,20}" required /></label>
          <label>کد بازیابی<input name="recoveryCode" type="password" autocomplete="off" minlength="12" maxlength="256" required /></label>
          <label>رمز عبور جدید<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required /></label>
          <label>تکرار رمز جدید<input name="confirm" type="password" autocomplete="new-password" minlength="12" maxlength="128" required /></label>
          <button class="primary" type="submit">بررسی کد و تغییر رمز</button>
          <button class="ghost" id="recovery-code-back" type="button">بازگشت به ورود</button>
        </form>
        <div id="notice" class="notice ${note ? 'error' : ''}" role="status">${esc(note || 'کد بازیابی فقط یک‌بار قابل استفاده است.')}</div>
      </section>
    </main>`;
  root.querySelector('#recovery-code-back').addEventListener('click', () => {
    passwordRecoveryActive = false;
    showAuth();
  });
  root.querySelector('#admin-recovery-code-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = String(form.get('username') || '').trim().replace(/^@/, '').toLowerCase();
    const recoveryCode = String(form.get('recoveryCode') || '').trim();
    const password = String(form.get('password') || '');
    const confirmation = String(form.get('confirm') || '');
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      showAdminRecoveryCode('نام کاربری معتبر نیست.');
      return;
    }
    if (recoveryCode.length < 12 || password.length < 12 || password.length > 128 || password !== confirmation) {
      showAdminRecoveryCode('کد بازیابی یا رمز جدید معتبر نیست؛ رمزها باید یکسان و حداقل ۱۲ نویسه باشند.');
      return;
    }
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = 'در حال بررسی کد…';
    try {
      const { data, error } = await supabase.functions.invoke('hoviyat-password-recovery', {
        body: { username, recoveryCode, newPassword: password, scope: 'admin' }
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'بازیابی رمز انجام نشد.');
      passwordRecoveryActive = false;
      showAuth('رمز مدیر با کد پشتیبان تغییر کرد. اکنون با ایمیل و رمز جدید وارد شوید.');
    } catch (error) {
      showAdminRecoveryCode(messageOf(error));
    }
  });
}

function showAuth(note = '', rememberedEmail = '') {
  passwordRecoveryActive = false;
  root.innerHTML = `
    <main class="auth-wrap">
      <section class="auth-card">
        <div class="brand"><div class="brand-mark">ه</div><div>هویت <small>· مرکز مدیریت</small></div></div>
        <h1>ورود مدیران هویت</h1>
        <p class="muted">ورود با حساب مدیریتی مجازشده در سامانه</p>
        <p class="security-credit">امنیت تأمین‌شده توسط تدافع سایبری هویت</p>
        <form id="login-form">
          <label>ایمیل<input id="admin-email" name="email" type="email" autocomplete="username" value="${esc(rememberedEmail)}" required /></label>
          <label>رمز عبور<input name="password" type="password" autocomplete="current-password" minlength="8" required /></label>
          <button class="primary" type="submit">ورود امن</button>
          <button class="ghost" id="forgot-password" type="button">بازیابی از طریق ایمیل</button>
          <button class="ghost" id="recovery-code" type="button">بازیابی با کد پشتیبان</button>
        </form>
        <div id="notice" class="notice ${note ? 'error' : ''}" role="status">${esc(note || 'مجوز مدیریت پس از ورود در سرور بررسی می‌شود.')}</div>
      </section>
    </main>`;
  root.querySelector('#recovery-code').addEventListener('click', () => showAdminRecoveryCode());
  root.querySelector('#forgot-password').addEventListener('click', async () => {
    const email = String(root.querySelector('#admin-email')?.value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAuth('ابتدا ایمیل حساب مدیریتی را وارد کنید.', email);
      return;
    }
    const button = root.querySelector('#forgot-password');
    button.disabled = true;
    button.textContent = 'در حال ارسال درخواست…';
    try {
      const redirectTo = getAdminRecoveryRedirect();
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo
      });
      if (error) throw error;
      showAuth('در صورت وجود حساب با این ایمیل، پیوند بازیابی رمز برای آن ارسال می‌شود. پوشهٔ Spam را هم بررسی کنید.', email);
    } catch (error) {
      showAuth(messageOf(error), email);
    }
  });
  root.querySelector('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = 'در حال بررسی…';
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: String(form.get('email')).trim(),
        password: String(form.get('password'))
      });
      if (error) throw error;
      await boot();
    } catch (error) {
      showAuth(messageOf(error), String(form.get('email') || '').trim());
    }
  });
}

function renderShell() {
  root.innerHTML = `
    <main class="shell">
      <header class="topbar">
        <div class="brand"><div class="brand-mark">ه</div><div>هویت <small>· مرکز مدیریت</small></div></div>
        <div class="top-actions"><span class="role">${esc(adminRole || 'admin')}</span><span class="muted">${esc(currentUser?.email || '')}</span><button id="refresh" class="ghost">بروزرسانی</button><button id="logout" class="ghost">خروج</button></div>
      </header>
      <section class="grid" id="stats">
        ${['کاربران','آنلاین','گفتگوها','پیام‌ها','گروه‌ها','کانال‌ها','گزارش‌های باز','نشست‌های فعال'].map((name) => `<article class="stat"><span>${name}</span><strong>—</strong></article>`).join('')}
      </section>
      <nav class="tabs">
        <button data-tab="reports" class="active">گزارش‌ها</button>
        <button data-tab="users">مدیریت کاربران</button>
        <button data-tab="moderation">تأیید هویت و نظارت</button>
        <button data-tab="security">امنیت و ممیزی</button>
        ${['admin','superadmin'].includes(String(adminRole || '').trim().toLowerCase()) ? '<button data-tab="economy">استارز و پرمیوم</button>' : ''}
      </nav>
      <section class="section" id="main-panel"></section>
      <div id="notice" class="notice" style="margin-top:12px" role="status">پنل مدیریت هویت آماده است.</div>
      <footer class="security-credit footer-credit">امنیت تأمین‌شده توسط تدافع سایبری هویت</footer>
    </main>`;
  root.querySelector('#logout').addEventListener('click', async () => {
    await supabase.auth.signOut({ scope: 'local' });
    currentUser = null;
    adminRole = null;
    showAuth();
  });
  root.querySelector('#refresh').addEventListener('click', () => void refreshAll());
  root.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => {
    activeTab = button.dataset.tab;
    root.querySelectorAll('[data-tab]').forEach((el) => el.classList.toggle('active', el === button));
    void renderActiveTab();
  }));
}

function notice(text, error = false) {
  const el = root.querySelector('#notice');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('error', error);
}

async function ensureAdmin() {
  const { data: userResult, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!userResult.user) return false;
  currentUser = userResult.user;
  const { data, error } = await supabase.rpc('get_my_admin_status');
  if (error) throw error;
  if (!data?.enabled) {
    await supabase.auth.signOut({ scope: 'local' });
    currentUser = null;
    showAuth('این حساب در فهرست مدیران مجاز هویت نیست.');
    return false;
  }
  adminRole = data.role || 'admin';
  return true;
}

async function refreshAll() {
  try {
    const { data, error } = await supabase.rpc('admin_dashboard_metrics');
    if (error) throw error;
    metrics = data || {};
    const values = [
      metrics.users, metrics.online, metrics.chats, metrics.messages,
      metrics.groups, metrics.channels, metrics.open_reports, metrics.sessions
    ];
    root.querySelector('#stats').innerHTML = [
      'کاربران','آنلاین','گفتگوها','پیام‌ها','گروه‌ها','کانال‌ها','گزارش‌های باز','نشست‌های فعال'
    ].map((name, i) => `<article class="stat"><span>${name}</span><strong>${Number(values[i] || 0).toLocaleString('fa-IR')}</strong></article>`).join('');
    await renderActiveTab();
    notice('اطلاعات مدیریتی با موفقیت بروزرسانی شد.');
  } catch (error) {
    notice(messageOf(error), true);
  }
}

async function loadReports() {
  const { data, error } = await supabase.from('reports')
    .select('id,reporter_id,reason,status,created_at,content_preview,target_type,target_id,context_id,priority,category,assigned_to,resolution_note,resolved_at')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  reports = data || [];
}

function reportCard(report) {
  return `
    <article class="item">
      <div class="item-head">
        <div><strong>گزارش ${esc(report.target_type || 'محتوا')} · ${esc(report.reason || report.category || 'بدون عنوان')}</strong><div class="meta"><span class="pill">${esc(report.status)}</span><span class="pill">${esc(report.priority)}</span><span>${date(report.created_at)}</span></div></div>
        <small dir="ltr">${esc(String(report.id).slice(0, 8))}</small>
      </div>
      <p>${esc(report.content_preview || report.reason || 'پیش‌نمایش محتوایی ثبت نشده است.')}</p>
      <div class="meta"><span>گزارش‌دهنده: <b dir="ltr">${esc(report.reporter_id)}</b></span><span>هدف: <b dir="ltr">${esc(report.target_id || '—')}</b></span></div>
      <div class="row">
        <select data-status="${esc(report.id)}" aria-label="وضعیت گزارش">
          ${[['new','جدید'],['reviewing','در حال بررسی'],['escalated','ارجاع‌شده'],['resolved','حل‌شده'],['dismissed','ردشده']].map(([value,label]) => `<option value="${value}" ${report.status===value?'selected':''}>${label}</option>`).join('')}
        </select>
        <select data-priority="${esc(report.id)}" aria-label="اولویت گزارش">
          ${[['low','کم'],['medium','متوسط'],['high','زیاد'],['critical','بحرانی']].map(([value,label]) => `<option value="${value}" ${report.priority===value?'selected':''}>${label}</option>`).join('')}
        </select>
      </div>
      <textarea data-note="${esc(report.id)}" rows="2" maxlength="1200" placeholder="یادداشت رسیدگی (اختیاری)">${esc(report.resolution_note || '')}</textarea>
      <button class="primary" data-save-report="${esc(report.id)}">ثبت تغییرات گزارش</button>
    </article>`;
}

async function renderReports(panel) {
  panel.innerHTML = `<div class="section-head"><h2>گزارش‌های کاربران</h2><span class="muted">${reports.length.toLocaleString('fa-IR')} مورد</span></div><div class="list" id="reports-list"></div>`;
  const list = panel.querySelector('#reports-list');
  list.innerHTML = reports.map(reportCard).join('') || '<div class="empty">گزارشی برای نمایش وجود ندارد.</div>';
  list.querySelectorAll('[data-save-report]').forEach((button) => button.addEventListener('click', async () => {
    const id = button.dataset.saveReport;
    button.disabled = true;
    try {
      const status = list.querySelector(`[data-status="${CSS.escape(id)}"]`).value;
      const priority = list.querySelector(`[data-priority="${CSS.escape(id)}"]`).value;
      const noteText = list.querySelector(`[data-note="${CSS.escape(id)}"]`).value.trim();
      const { error } = await supabase.rpc('admin_update_report', {
        p_report_id: id,
        p_status: status,
        p_priority: priority,
        p_category: null,
        p_assigned_to: null,
        p_resolution_note: noteText || null
      });
      if (error) throw error;
      notice('گزارش بروزرسانی شد.');
      await refreshAll();
    } catch (error) {
      notice(messageOf(error), true);
    } finally {
      button.disabled = false;
    }
  }));
}

async function renderUsers(panel) {
  panel.innerHTML = `
    <div class="section-head"><h2>مدیریت کاربران</h2><span class="muted">جستجو بر اساس شناسه، نام کاربری یا شماره تلفن</span></div>
    <form id="user-search" class="row">
      <input name="q" minlength="2" maxlength="40" placeholder="شناسه یا نام کاربری" required />
      <button class="primary">جستجو</button>
    </form>
    <div class="list" id="user-results" style="margin-top:12px"><div class="empty">برای شروع جستجو کنید.</div></div>`;
  panel.querySelector('#user-search').addEventListener('submit', async (event) => {
    event.preventDefault();
    const searchForm = event.currentTarget;
    const q = String(new FormData(searchForm).get('q') || '').trim().replace(/^@/, '');
    if (q.length < 2) return;
    const results = panel.querySelector('#user-results');
    results.innerHTML = '<div class="empty">در حال جستجو…</div>';
    try {
      const qPhone = q.replace(/[۰-۹٠-٩]/g, digit => '۰۱۲۳۴۵۶۷۸۹'.includes(digit) ? String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)) : String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
      const fields = 'id,username,display_name,verified,online,suspended_until,suspension_reason';
      const [byUsername, byName, byPhone] = await Promise.all([
        supabase.from('profiles').select(fields)
          .ilike('username', `%${q}%`).order('created_at', { ascending: false }).limit(30),
        supabase.from('profiles').select(fields)
          .ilike('display_name', `%${q}%`).order('created_at', { ascending: false }).limit(30),
        supabase.rpc('admin_search_profiles_by_phone', { p_query: qPhone })
      ]);
      if (byUsername.error) throw byUsername.error;
      if (byName.error) throw byName.error;
      if (byPhone.error) throw byPhone.error;
      const data = [...new Map([...(byUsername.data || []), ...(byName.data || []), ...(byPhone.data || [])].map(user => [user.id, user])).values()].slice(0,30);
      results.innerHTML = (data || []).map((user) => `
        <article class="item">
          <div class="item-head"><div><strong>${esc(user.display_name || user.username)}</strong><div class="meta"><span dir="ltr">@${esc(user.username)}</span>${user.phone ? `<span dir="ltr">${esc(user.phone)}</span>` : ''}<span>${user.verified?'تأییدشده':'تأییدنشده'}</span><span>${user.online?'آنلاین':'آفلاین'}</span></div></div><small dir="ltr">${esc(user.id.slice(0,8))}</small></div>
          <p>${user.suspended_until ? `محدود تا ${date(user.suspended_until)} · ${esc(user.suspension_reason || '')}` : 'بدون تعلیق فعال'}</p>
          <div class="row">
            <button class="danger" data-suspend="${esc(user.id)}" ${user.suspended_until?'disabled':''}>تعلیق ۷ روزه</button>
            <button class="ghost" data-unsuspend="${esc(user.id)}" ${user.suspended_until?'':'disabled'}>رفع تعلیق</button>
          </div>
        </article>`).join('') || '<div class="empty">کاربری پیدا نشد.</div>';
      results.querySelectorAll('[data-suspend]').forEach((button) => button.addEventListener('click', async () => {
        const reason = prompt('دلیل تعلیق را بنویسید:');
        if (!reason?.trim()) return;
        button.disabled = true;
        try {
          const { error } = await supabase.rpc('admin_suspend_user', { p_uid: button.dataset.suspend, p_days: 7, p_reason: reason.trim().slice(0,500) });
          if (error) throw error;
          notice('تعلیق ۷ روزه ثبت شد.');
          searchForm.requestSubmit();
        } catch (error) { notice(messageOf(error), true); button.disabled = false; }
      }));
      results.querySelectorAll('[data-unsuspend]').forEach((button) => button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const { error } = await supabase.rpc('admin_unsuspend_user', { p_uid: button.dataset.unsuspend });
          if (error) throw error;
          notice('تعلیق کاربر برداشته شد.');
          searchForm.requestSubmit();
        } catch (error) { notice(messageOf(error), true); button.disabled = false; }
      }));
    } catch (error) {
      results.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`;
    }
  });
}


async function renderEconomy(panel) {
  if (!['admin','superadmin'].includes(String(adminRole || '').trim().toLowerCase())) {
    panel.innerHTML = '<div class="notice error">این بخش فقط برای مدیران اصلی و مدیرکل فعال است.</div>';
    return;
  }
  const revenueWindowEnd = new Date();
  const revenueWindowStart = new Date(revenueWindowEnd.getTime() - 30 * 24 * 60 * 60 * 1000);
  const { data: revenue, error: revenueError } = await supabase.rpc('admin_get_platform_revenue', {
    p_from: revenueWindowStart.toISOString(), p_to: revenueWindowEnd.toISOString()
  });
  if (revenueError) throw revenueError;
  panel.innerHTML = `
    <div class="section-head"><h2>مدیریت اقتصاد هویت</h2><span class="muted">گزارش ۳۰ روز گذشته</span></div>
    <div class="economy-stats">
      <div class="stat"><span>تعداد تراکنش‌ها</span><strong>${Number(revenue?.transactions||0).toLocaleString('fa-IR')}</strong></div>
      <div class="stat"><span>گردش ناخالص</span><strong>${Number(revenue?.gross_stars||0).toLocaleString('fa-IR')} ⭐</strong></div>
      <div class="stat"><span>درآمد خالص هویت</span><strong>${Number(revenue?.platform_stars||0).toLocaleString('fa-IR')} ⭐</strong></div>
      <div class="stat"><span>سهم سازندگان</span><strong>${Number(revenue?.creator_stars||0).toLocaleString('fa-IR')} ⭐</strong></div>
      <div class="stat"><span>بازپرداخت محتوا</span><strong>${Number(revenue?.refund_stars||0).toLocaleString('fa-IR')} ⭐</strong></div>
    </div>
    <p class="muted">استارز، اشتراک، هدیه، محتوای ویژه و Boost با مجوز سمت سرور و تاریخچهٔ مالی مدیریت می‌شوند.</p>
    <div class="economy-forms catalog-management">
      <form id="catalog-gift-form" class="economy-form">
        <h3>مدیریت کاتالوگ هدایا</h3>
        <label>کلید هدیه<input name="gift_key" minlength="2" maxlength="40" pattern="[a-z0-9_]+" placeholder="orange_flower" required></label>
        <label>عنوان<input name="title" maxlength="80" required></label>
        <label>ایموجی<input name="emoji" maxlength="12" required></label>
        <label>قیمت استارز<input name="price" type="number" min="0" max="1000000" required></label>
        <label class="inline-check"><input name="active" type="checkbox" checked> فعال</label>
        <button class="primary" type="submit">ذخیره هدیه</button>
      </form>
      <form id="catalog-boost-form" class="economy-form">
        <h3>مدیریت طرح‌های Boost</h3>
        <label>کلید طرح<input name="plan_key" minlength="2" maxlength="40" pattern="[a-z0-9_]+" placeholder="group_7d" required></label>
        <label>عنوان<input name="title" maxlength="80" required></label>
        <label>نوع مقصد<select name="target_type"><option value="group">گروه</option><option value="channel">کانال</option></select></label>
        <label>قیمت استارز<input name="price" type="number" min="1" max="1000000" required></label>
        <label>مدت (روز)<input name="days" type="number" min="1" max="365" value="7" required></label>
        <label class="inline-check"><input name="active" type="checkbox" checked> فعال</label>
        <button class="primary" type="submit">ذخیره طرح</button>
      </form>
    </div>
    <section class="economy-history">
      <h3>محتوای پولی اخیر</h3>
      <div id="paid-post-moderation" class="list"><div class="empty">در حال دریافت فهرست محتوا…</div></div>
    </section>
    <form id="economy-search" class="row">
      <input name="q" minlength="2" maxlength="40" placeholder="شناسه یا نام کاربری کاربر" required />
      <button class="primary">جستجوی کاربر</button>
    </form>
    <div id="economy-results" class="list" style="margin-top:12px"><div class="empty">برای مدیریت استارز یا پرمیوم، ابتدا کاربر را جستجو کنید.</div></div>
    <div id="economy-target" style="margin-top:14px"></div>`;
  const searchForm = panel.querySelector('#economy-search');
  const results = panel.querySelector('#economy-results');
  const target = panel.querySelector('#economy-target');

  async function loadTarget(userId) {
    target.innerHTML = '<div class="empty">در حال دریافت اطلاعات حساب از سرور…</div>';
    try {
      const [economyResult, historyResult, giftsResult] = await Promise.all([
        supabase.rpc('admin_get_economy_user', { p_user_id: userId }),
        supabase.rpc('admin_get_economy_history', { p_user_id: userId, p_limit: 30 }),
        supabase.from('hoviyat_gift_catalog').select('gift_key,title,emoji,price_stars').eq('active',true).order('price_stars')
      ]);
      if (economyResult.error) throw economyResult.error;
      if (historyResult.error) throw historyResult.error;
      if (giftsResult.error) throw giftsResult.error;
      const user = economyResult.data || {};
      const history = historyResult.data || { stars: [], entitlements: [] };
      const gifts = giftsResult.data || [];
      target.innerHTML = `
        <article class="item economy-target">
          <div class="item-head">
            <div><strong>${esc(user.display_name || user.username || 'کاربر')}</strong>
              <div class="meta"><span dir="ltr">@${esc(user.username || '—')}</span><span class="pill" dir="ltr">${esc(user.user_id)}</span></div>
            </div>
            <button type="button" class="ghost" id="economy-refresh">بروزرسانی</button>
          </div>
          <div class="economy-stats">
            <div class="stat"><span>موجودی استارز</span><strong id="economy-balance">${Number(user.stars_balance || 0).toLocaleString('fa-IR')}</strong></div>
            <div class="stat"><span>وضعیت پرمیوم</span><strong>${user.premium_active ? 'فعال' : 'غیرفعال'}</strong></div>
            <div class="stat"><span>طرح اشتراک</span><strong>${esc(user.premium_plan || '—')}</strong></div>
            <div class="stat"><span>انقضای اشتراک</span><strong class="economy-date">${date(user.premium_until)}</strong></div>
          </div>
          <div class="economy-forms">
            <form id="grant-stars-form" class="economy-form">
              <h3>🎁 اعطای استارز</h3>
              <label>تعداد استارز<input name="amount" type="number" min="1" max="1000000" step="1" required /></label>
              <label>دلیل اعطا<input name="reason" type="text" minlength="3" maxlength="500" placeholder="هدیه، رویداد، جبران خدمات…" required /></label>
              <button class="primary" type="submit">ثبت و واریز استارز</button>
            </form>
            <form id="grant-gift-form" class="economy-form">
              <h3>🎁 اعطای هدیه از طرف مدیریت</h3>
              <label>نوع هدیه<select name="gift_key" required>${gifts.map(gift => `<option value="${esc(gift.gift_key)}">${esc(gift.emoji)} ${esc(gift.title)} · ${Number(gift.price_stars).toLocaleString('fa-IR')} استارز</option>`).join('')}</select></label>
              <label>پیام همراه<input name="note" maxlength="240" placeholder="هدیه ویژه از مدیریت هویت"></label>
              <button class="primary" type="submit" ${gifts.length ? '' : 'disabled'}>ارسال هدیه رایگان مدیریتی</button>
            </form>
            <form id="grant-premium-form" class="economy-form">
              <h3>⭐ فعال‌سازی پرمیوم</h3>
              <label>نوع اشتراک
                <select name="plan"><option value="premium">هویت پرمیوم</option><option value="premium_plus">هویت پرمیوم پلاس</option></select>
              </label>
              <label>مدت (روز)<input name="days" type="number" min="1" max="3650" value="30" step="1" required /></label>
              <label>دلیل فعال‌سازی<input name="reason" type="text" minlength="3" maxlength="500" placeholder="هدیه مدیریتی یا ارتقای حساب…" required /></label>
              <button class="primary" type="submit">فعال‌سازی اشتراک</button>
            </form>
          </div>
          <button type="button" class="danger revoke-premium" id="revoke-premium" ${user.premium_active ? '' : 'disabled'}>لغو اشتراک پرمیوم</button>
          <section class="economy-history">
            <h3>سوابق ثبت‌شده حساب</h3>
            <div class="history-columns">
              <div><h4>تراکنش‌های استارز</h4>
                ${(history.stars || []).map(entry => `<div class="history-row"><b>${['admin_grant','refund','paid_post_sale'].includes(entry.entry_type) ? '+' : '−'}${Number(entry.amount || 0).toLocaleString('fa-IR')} ⭐</b><span>${esc(entry.reason || 'بدون توضیح')}</span><small>${date(entry.created_at)} · موجودی پس از عملیات: ${Number(entry.balance_after || 0).toLocaleString('fa-IR')}</small></div>`).join('') || '<p class="empty">تراکنشی ثبت نشده است.</p>'}
              </div>
              <div><h4>رویدادهای اشتراک</h4>
                ${(history.entitlements || []).map(entry => `<div class="history-row"><b>${entry.event_type === 'premium_grant' ? 'فعال‌سازی پرمیوم' : 'لغو پرمیوم'}</b><span>${esc(entry.reason || 'بدون توضیح')}</span><small>${date(entry.created_at)} · ${entry.duration_days ? Number(entry.duration_days).toLocaleString('fa-IR')+' روز' : '—'}</small></div>`).join('') || '<p class="empty">رویدادی ثبت نشده است.</p>'}
              </div>
              <div><h4>هدایا</h4>
                ${[...(history.gifts_sent||[]).map(g=>({...g,direction:'ارسال'})),...(history.gifts_received||[]).map(g=>({...g,direction:'دریافت'}))].map(g=>`<div class="history-row"><b>🎁 ${esc(g.direction)} · ${esc(g.gift_key)}</b><span>${esc(g.note||'—')}</span><small>${date(g.created_at)} · ${Number(g.stars_spent||0).toLocaleString('fa-IR')} ⭐</small></div>`).join('') || '<p class="empty">هدیه‌ای ثبت نشده است.</p>'}
              </div>
              <div><h4>خریدها، فروش‌ها و Boost</h4>
                <h5>خرید محتوای ویژه</h5>
                ${(history.paid_posts||[]).map(p=>`<div class="history-row"><b>🔒 خرید محتوا</b><span>${Number(p.stars_paid||0).toLocaleString('fa-IR')} ⭐</span><small>${date(p.created_at)}</small></div>`).join('')}
                <h5>درآمد تولید محتوا</h5>
                ${(history.paid_post_sales||[]).map(p=>`<div class="history-row"><b>💠 فروش محتوای ویژه</b><span>${Number(p.creator_share||0).toLocaleString('fa-IR')} ⭐ سهم سازنده</span><small>${date(p.created_at)} · مبلغ کل ${Number(p.stars_paid||0).toLocaleString('fa-IR')} ⭐</small></div>`).join('')}
                <h5>Boost</h5>
                ${(history.boosts||[]).map(b=>`<div class="history-row"><b>🚀 ${esc(b.plan_key)}</b><span>${Number(b.stars_spent||0).toLocaleString('fa-IR')} ⭐</span><small>${date(b.created_at)} · پایان ${date(b.expires_at)}</small></div>`).join('')}
                ${!(history.paid_posts||[]).length && !(history.paid_post_sales||[]).length && !(history.boosts||[]).length ? '<p class="empty">خرید یا فروشی ثبت نشده است.</p>' : ''}
              </div>
            </div>
          </section>
        </article>`;

      target.querySelector('#economy-refresh')?.addEventListener('click', () => void loadTarget(userId));
      target.querySelector('#grant-stars-form')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const amount = Number(values.get('amount'));
        const reason = String(values.get('reason') || '').trim();
        if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000 || reason.length < 3) {
          notice('تعداد استارز یا دلیل اعطا معتبر نیست.', true);
          return;
        }
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          const { data: result, error } = await supabase.rpc('admin_grant_stars', {
            p_user_id: userId, p_amount: amount, p_reason: reason, p_operation_id: crypto.randomUUID()
          });
          if (error) throw error;
          notice(`${amount.toLocaleString('fa-IR')} استارز به حساب کاربر اضافه شد. موجودی جدید: ${Number(result?.stars_balance || 0).toLocaleString('fa-IR')}`);
          await loadTarget(userId);
        } catch (error) {
          notice(messageOf(error), true);
          button.disabled = false;
        }
      });
      target.querySelector('#grant-gift-form')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const giftKey = String(values.get('gift_key') || '');
        const noteText = String(values.get('note') || '').trim().slice(0,240);
        if (!giftKey) return;
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          const { error } = await supabase.rpc('admin_grant_gift', {
            p_recipient_id: userId,
            p_gift_key: giftKey,
            p_note: noteText,
            p_operation_id: crypto.randomUUID()
          });
          if (error) throw error;
          notice('هدیه هویت به حساب کاربر اضافه شد.');
          await loadTarget(userId);
        } catch (error) {
          notice(messageOf(error), true);
          button.disabled = false;
        }
      });
      target.querySelector('#grant-premium-form')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const plan = String(values.get('plan') || 'premium');
        const days = Number(values.get('days'));
        const reason = String(values.get('reason') || '').trim();
        if (!['premium','premium_plus'].includes(plan) || !Number.isSafeInteger(days) || days < 1 || days > 3650 || reason.length < 3) {
          notice('طرح، مدت یا دلیل فعال‌سازی معتبر نیست.', true);
          return;
        }
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          const { data: result, error } = await supabase.rpc('admin_grant_premium', {
            p_user_id: userId, p_days: days, p_plan: plan, p_reason: reason, p_operation_id: crypto.randomUUID()
          });
          if (error) throw error;
          notice(`اشتراک هویت برای ${days.toLocaleString('fa-IR')} روز فعال شد؛ پایان: ${date(result?.premium_until)}`);
          await loadTarget(userId);
        } catch (error) {
          notice(messageOf(error), true);
          button.disabled = false;
        }
      });
      target.querySelector('#revoke-premium')?.addEventListener('click', async (event) => {
        if (!user.premium_active || !confirm('اشتراک پرمیوم این کاربر لغو شود؟')) return;
        const reason = prompt('دلیل لغو اشتراک را وارد کنید:');
        if (!reason?.trim() || reason.trim().length < 3) return;
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const { error } = await supabase.rpc('admin_revoke_premium', {
            p_user_id: userId, p_reason: reason.trim().slice(0,500), p_operation_id: crypto.randomUUID()
          });
          if (error) throw error;
          notice('اشتراک پرمیوم لغو شد.');
          await loadTarget(userId);
        } catch (error) {
          notice(messageOf(error), true);
          button.disabled = false;
        }
      });
    } catch (error) {
      target.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`;
    }
  }

  panel.querySelector('#catalog-gift-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const price = Number(values.get('price'));
    if (!Number.isSafeInteger(price) || price < 0 || price > 1000000) return notice('قیمت هدیه معتبر نیست.', true);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await supabase.rpc('admin_set_gift_catalog', {
        p_gift_key: String(values.get('gift_key')).trim(),
        p_title: String(values.get('title')).trim(),
        p_emoji: String(values.get('emoji')).trim(),
        p_price_stars: price,
        p_active: values.get('active') === 'on'
      });
      if (error) throw error;
      notice('کاتالوگ هدایا ذخیره شد.');
      form.reset();
    } catch (error) {
      notice(messageOf(error), true);
    } finally { button.disabled = false; }
  });
  panel.querySelector('#catalog-boost-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const price = Number(values.get('price'));
    const days = Number(values.get('days'));
    if (!Number.isSafeInteger(price) || price < 1 || price > 1000000 || !Number.isInteger(days) || days < 1 || days > 365) return notice('قیمت یا مدت طرح Boost معتبر نیست.', true);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await supabase.rpc('admin_set_boost_catalog', {
        p_plan_key: String(values.get('plan_key')).trim(),
        p_title: String(values.get('title')).trim(),
        p_target_type: String(values.get('target_type')),
        p_price_stars: price,
        p_duration_days: days,
        p_active: values.get('active') === 'on'
      });
      if (error) throw error;
      notice('طرح Boost ذخیره شد.');
      form.reset();
    } catch (error) {
      notice(messageOf(error), true);
    } finally { button.disabled = false; }
  });
  const paidPostHolder = panel.querySelector('#paid-post-moderation');
  if (paidPostHolder) {
    supabase.from('hoviyat_paid_posts')
      .select('id,channel_id,creator_id,preview,price_stars,created_at,active')
      .order('created_at',{ascending:false}).limit(30)
      .then(({data,error}) => {
        if (error) throw error;
        paidPostHolder.innerHTML = (data || []).map(post => `
          <article class="item">
            <div class="item-head"><strong>${esc(post.preview)}</strong><span class="pill">${Number(post.price_stars).toLocaleString('fa-IR')} ⭐</span></div>
            <div class="meta"><span>${date(post.created_at)}</span><span dir="ltr">${esc(post.id.slice(0,8))}</span></div>
            <button type="button" class="danger" data-deactivate-paid-post="${esc(post.id)}" ${post.active ? '' : 'disabled'}>غیرفعال‌سازی محتوا</button>
          </article>`).join('') || '<div class="empty">محتوای پولی ثبت نشده است.</div>';
        paidPostHolder.querySelectorAll('[data-deactivate-paid-post]').forEach(button => button.addEventListener('click', async () => {
          if (!confirm('این محتوای پولی غیرفعال شود؟')) return;
          const reason = prompt('دلیل غیرفعال‌سازی:');
          if (!reason?.trim() || reason.trim().length < 3) return;
          button.disabled = true;
          try {
            const { error: rpcError } = await supabase.rpc('admin_deactivate_paid_post', {
              p_post_id: button.dataset.deactivatePaidPost, p_reason: reason.trim().slice(0,500)
            });
            if (rpcError) throw rpcError;
            notice('محتوای پولی غیرفعال شد.');
            button.textContent = 'غیرفعال شد';
          } catch (error) {
            notice(messageOf(error), true);
            button.disabled = false;
          }
        }));
      })
      .catch(error => { paidPostHolder.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`; });
  }

  searchForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const q = String(new FormData(searchForm).get('q') || '').trim().replace(/^@/, '');
    if (q.length < 2) return;
    target.innerHTML = '';
    results.innerHTML = '<div class="empty">در حال جستجو…</div>';
    try {
      const [byUsername, byName] = await Promise.all([
        supabase.from('profiles').select('id,username,display_name')
          .ilike('username', `%${q}%`).order('created_at', { ascending: false }).limit(25),
        supabase.from('profiles').select('id,username,display_name')
          .ilike('display_name', `%${q}%`).order('created_at', { ascending: false }).limit(25)
      ]);
      if (byUsername.error) throw byUsername.error;
      if (byName.error) throw byName.error;
      const users = [...new Map([...(byUsername.data || []), ...(byName.data || [])].map(user => [user.id, user])).values()].slice(0,30);
      results.innerHTML = users.map(user => `
        <button type="button" class="item economy-user" data-economy-user="${esc(user.id)}">
          <strong>${esc(user.display_name || user.username)}</strong>
          <span class="meta" dir="ltr">@${esc(user.username || '')} · ${esc(user.id.slice(0,8))}</span>
        </button>`).join('') || '<div class="empty">کاربری پیدا نشد.</div>';
      results.querySelectorAll('[data-economy-user]').forEach((button) => {
        button.addEventListener('click', () => void loadTarget(button.dataset.economyUser));
      });
    } catch (error) {
      results.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`;
    }
  });
}

async function renderModeration(panel) {
  const role = String(adminRole || '').trim().toLowerCase();
  const canModerate = ['admin','superadmin','moderator'].includes(role);
  if (!canModerate) {
    panel.innerHTML = '<div class="notice error">این حساب مجوز صفحه نظارت را ندارد.</div>';
    return;
  }
  panel.innerHTML = `
    <div class="section-head"><h2>تأیید هویت و نظارت</h2><span class="muted">درخواست‌های نشان تأیید، کنترل گروه‌ها و محدودیت حساب</span></div>
    <section class="admin-subsection">
      <h3>درخواست‌های تأیید هویت</h3>
      <div id="verification-list" class="list"><div class="empty">در حال بارگذاری…</div></div>
    </section>
    <section class="admin-subsection">
      <h3>نظارت بر گروه‌ها</h3>
      <form id="group-moderation-search" class="row">
        <input name="q" minlength="2" maxlength="60" placeholder="نام یا شناسه گروه" required />
        <button class="primary">جستجو</button>
      </form>
      <div id="group-moderation-results" class="list"><div class="empty">برای نمایش گروه‌ها جستجو کنید.</div></div>
    </section>
    <section class="admin-subsection">
      <h3>نظارت بر پست‌های کانال</h3>
      <form id="channel-post-search" class="row">
        <input name="q" minlength="2" maxlength="120" placeholder="متن پست یا شناسه پست" required />
        <button class="primary">جستجوی پست</button>
      </form>
      <div id="channel-post-results" class="list"><div class="empty">برای نمایش پست‌ها جستجو کنید.</div></div>
    </section>
    <section class="admin-subsection">
      <h3>تنظیم محدودیت‌های حساب</h3>
      <form id="restriction-search" class="row">
        <input name="q" minlength="2" maxlength="40" placeholder="نام کاربری یا شناسه کاربر" required />
        <button class="primary">جستجوی کاربر</button>
      </form>
      <div id="restriction-results" class="list"><div class="empty">کاربری را جستجو کنید تا وضعیت محدودیت و یادداشت مدیر باز شود.</div></div>
    </section>`;

  const verificationList = panel.querySelector('#verification-list');
  const groupResults = panel.querySelector('#group-moderation-results');
  try {
    const { data, error } = await supabase.from('verification_requests')
      .select('id,requester_id,target_type,target_id,message,status,admin_note,created_at')
      .eq('status','pending').order('created_at',{ascending:false}).limit(50);
    if (error) throw error;
    verificationList.innerHTML = (data || []).map(item => `
      <article class="item">
        <div class="item-head"><strong>${item.target_type === 'channel' ? 'درخواست تأیید کانال' : 'درخواست تأیید حساب'}</strong><span class="pill">${date(item.created_at)}</span></div>
        <div class="meta"><span>درخواست‌دهنده</span><code dir="ltr">${esc(item.requester_id)}</code></div>
        <div class="meta"><span>شناسه هدف</span><code dir="ltr">${esc(item.target_id)}</code></div>
        <p>${esc(item.message)}</p>
        <div class="row">
          <button type="button" class="primary" data-review-verification="approve" data-id="${esc(item.id)}">تأیید درخواست</button>
          <button type="button" class="danger" data-review-verification="reject" data-id="${esc(item.id)}">رد درخواست</button>
        </div>
      </article>`).join('') || '<div class="empty">درخواست معلقی وجود ندارد.</div>';
    verificationList.querySelectorAll('[data-review-verification]').forEach(button => button.addEventListener('click', async () => {
      const approve = button.dataset.reviewVerification === 'approve';
      const note = prompt(approve ? 'یادداشت مدیر (اختیاری):' : 'دلیل رد درخواست:');
      if (!approve && !note?.trim()) return;
      button.disabled = true;
      try {
        const { error } = await supabase.rpc('admin_review_verification_request', {
          p_request_id: button.dataset.id,
          p_approve: approve,
          p_admin_note: String(note || '').trim().slice(0,1000) || null
        });
        if (error) throw error;
        notice(approve ? 'درخواست تأیید هویت تأیید شد.' : 'درخواست تأیید هویت رد شد.');
        button.closest('.item')?.remove();
      } catch (error) {
        notice(messageOf(error), true);
        button.disabled = false;
      }
    }));
  } catch (error) {
    verificationList.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`;
  }

  panel.querySelector('#group-moderation-search').addEventListener('submit', async event => {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get('q') || '').trim();
    if (q.length < 2) return;
    groupResults.innerHTML = '<div class="empty">در حال جستجو…</div>';
    try {
      const byName = await supabase.from('groups')
        .select('id,name,owner_id,is_public,is_blocked,blocked_reason,created_at')
        .ilike('name', `%${q}%`).order('created_at',{ascending:false}).limit(30);
      if (byName.error) throw byName.error;
      let rows = byName.data || [];
      if (/^[0-9a-f-]{36}$/i.test(q)) {
        const exact = await supabase.from('groups')
          .select('id,name,owner_id,is_public,is_blocked,blocked_reason,created_at')
          .eq('id',q).limit(1);
        if (exact.error) throw exact.error;
        rows = [...new Map([...rows,...(exact.data||[])].map(item=>[item.id,item])).values()];
      }
      groupResults.innerHTML = rows.map(group => `
        <article class="item">
          <div class="item-head"><strong>${esc(group.name)}</strong><span class="pill">${group.is_blocked ? 'مسدود' : 'فعال'}</span></div>
          <div class="meta"><code dir="ltr">${esc(group.id)}</code><span>${group.is_public ? 'عمومی' : 'خصوصی'}</span><span>${date(group.created_at)}</span></div>
          <p class="muted">مالک: <code dir="ltr">${esc(group.owner_id)}</code></p>
          ${group.blocked_reason ? `<p>دلیل مسدودی: ${esc(group.blocked_reason)}</p>` : ''}
          <div class="row">
            <button type="button" class="${group.is_blocked ? 'primary' : 'danger'}" data-toggle-group-block="${esc(group.id)}" data-blocked="${group.is_blocked ? 'true':'false'}">${group.is_blocked ? 'رفع مسدودی' : 'مسدودکردن گروه'}</button>
          </div>
        </article>`).join('') || '<div class="empty">گروهی پیدا نشد.</div>';
      groupResults.querySelectorAll('[data-toggle-group-block]').forEach(button => button.addEventListener('click', async () => {
        const blocked = button.dataset.blocked !== 'true';
        const reason = blocked ? prompt('دلیل مسدودکردن گروه:') : '';
        if (blocked && !reason?.trim()) return;
        button.disabled = true;
        try {
          const { error } = await supabase.rpc('admin_set_group_blocked', {
            p_group_id: button.dataset.toggleGroupBlock,
            p_blocked: blocked,
            p_reason: String(reason || '').trim().slice(0,500) || null
          });
          if (error) throw error;
          notice(blocked ? 'گروه مسدود شد.' : 'مسدودی گروه برداشته شد.');
          panel.querySelector('#group-moderation-search').requestSubmit();
        } catch (error) {
          notice(messageOf(error), true);
          button.disabled = false;
        }
      }));
    } catch (error) {
      groupResults.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`;
    }
  });

  const channelPostResults = panel.querySelector('#channel-post-results');
  panel.querySelector('#channel-post-search').addEventListener('submit',async event=>{
    event.preventDefault();
    const q=String(new FormData(event.currentTarget).get('q')||'').trim();
    if(q.length<2) return;
    channelPostResults.innerHTML='<div class="empty">در حال جستجو…</div>';
    try{
      let query=supabase.from('channel_posts')
        .select('id,channel_id,sender_id,type,body,media_url,created_at,edited_at,deleted_at')
        .order('created_at',{ascending:false}).limit(60);
      if(/^[0-9a-f-]{36}$/i.test(q)) query=query.eq('id',q);
      else query=query.ilike('body',`%${q}%`);
      const {data,error}=await query;
      if(error) throw error;
      channelPostResults.innerHTML=(data||[]).map(post=>`
        <article class="item">
          <div class="item-head"><strong>${post.type==='text'?'پست متنی':esc(post.type)}</strong><span class="pill">${post.deleted_at?'مخفی‌شده':'نمایش‌داده‌شده'}</span></div>
          <div class="meta"><code dir="ltr">${esc(post.id)}</code><span>${date(post.created_at)}</span></div>
          <div class="meta"><span>کانال: <code dir="ltr">${esc(post.channel_id)}</code></span><span>فرستنده: <code dir="ltr">${esc(post.sender_id)}</code></span></div>
          <p>${esc(post.body||post.media_url||'بدون متن')}</p>
          ${post.deleted_at?`<p class="muted">زمان مخفی‌سازی: ${date(post.deleted_at)}</p>`:''}
          <div class="row"><button type="button" class="${post.deleted_at?'primary':'danger'}" data-moderate-channel-post="${esc(post.id)}" data-action="${post.deleted_at?'restore':'hide'}">${post.deleted_at?'بازگردانی پست':'مخفی‌کردن پست'}</button></div>
        </article>`).join('')||'<div class="empty">پستی پیدا نشد.</div>';
      channelPostResults.querySelectorAll('[data-moderate-channel-post]').forEach(button=>button.addEventListener('click',async()=>{
        const action=button.dataset.action;
        const reason=action==='hide'?prompt('دلیل مخفی‌سازی پست:'):'';
        if(action==='hide'&&!reason?.trim()) return;
        button.disabled=true;
        try{
          const {error}=await supabase.rpc('admin_moderate_channel_post',{
            p_post_id:button.dataset.moderateChannelPost,
            p_action:action,
            p_reason:String(reason||'').trim().slice(0,1000)||null
          });
          if(error) throw error;
          notice(action==='hide'?'پست برای کاربران مخفی شد.':'پست دوباره قابل‌مشاهده شد.');
          panel.querySelector('#channel-post-search').requestSubmit();
        }catch(error){notice(messageOf(error),true);button.disabled=false;}
      }));
    }catch(error){
      channelPostResults.innerHTML=`<div class="notice error">${esc(messageOf(error))}</div>`;
    }
  });

  const restrictionResults = panel.querySelector('#restriction-results');
  panel.querySelector('#restriction-search').addEventListener('submit', async event => {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get('q') || '').trim().replace(/^@/,'');
    if (q.length < 2) return;
    restrictionResults.innerHTML = '<div class="empty">در حال جستجو…</div>';
    try {
      const [byUsername,byName] = await Promise.all([
        supabase.from('profiles').select('id,username,display_name').ilike('username',`%${q}%`).limit(20),
        supabase.from('profiles').select('id,username,display_name').ilike('display_name',`%${q}%`).limit(20)
      ]);
      if (byUsername.error) throw byUsername.error;
      if (byName.error) throw byName.error;
      const users=[...new Map([...(byUsername.data||[]),...(byName.data||[])].map(u=>[u.id,u])).values()].slice(0,20);
      restrictionResults.innerHTML = users.map(user => `
        <article class="item">
          <div class="item-head"><strong>${esc(user.display_name||user.username)}</strong><code dir="ltr">${esc(user.id)}</code></div>
          <div class="meta"><span dir="ltr">@${esc(user.username||'—')}</span></div>
          <div class="restriction-editor" data-restriction-editor="${esc(user.id)}">
            <div class="empty">در حال دریافت محدودیت‌ها…</div>
          </div>
        </article>`).join('') || '<div class="empty">کاربری پیدا نشد.</div>';
      for (const user of users) {
        const holder=restrictionResults.querySelector(`[data-restriction-editor="${CSS.escape(user.id)}"]`);
        if (!holder) continue;
        const [restrictionResult,noteResult] = await Promise.all([
          supabase.from('user_restrictions').select('preset,restrictions,reason,expires_at,updated_at').eq('user_id',user.id).maybeSingle(),
          supabase.from('admin_user_notes').select('note,updated_at').eq('user_id',user.id).maybeSingle()
        ]);
        if (restrictionResult.error) throw restrictionResult.error;
        if (noteResult.error) throw noteResult.error;
        const current = restrictionResult.data;
        const currentFlags = current?.restrictions || {};
        const flags = [
          ['send_messages','ارسال پیام'],['send_media','ارسال رسانه'],['send_voice','پیام صوتی'],
          ['react','واکنش'],['call','تماس صوتی'],['video_call','تماس تصویری'],
          ['create_group','ساخت گروه'],['create_channel','ساخت کانال'],['story','استوری'],
          ['forward','بازارسال'],['edit_messages','ویرایش پیام'],['delete_messages','حذف پیام'],
          ['secret_chat','گفتگوی محرمانه'],['ai','ابزارهای هوش مصنوعی'],['add_users','افزودن کاربر'],
          ['profile_edit','ویرایش پروفایل'],['save_messages','ذخیره پیام'],['notifications','اعلان‌ها']
        ];
        holder.innerHTML = `
          <form class="restriction-form" data-restriction-form="${esc(user.id)}">
            <h4>محدودیت‌های حساب</h4>
            <label>پروفایل محدودیت
              <select name="preset">
                ${[['custom','دستی'],['full_lock','قفل کامل'],['read_only','فقط خواندن'],['no_media','بدون رسانه'],['no_calls','بدون تماس'],['no_ai','بدون هوش مصنوعی'],['no_story','بدون استوری'],['social_limited','محدودیت اجتماعی']].map(([value,label])=>`<option value="${value}" ${(current?.preset||'custom')===value?'selected':''}>${label}</option>`).join('')}
              </select>
            </label>
            <div class="restriction-grid">
              ${flags.map(([key,label])=>`<label class="inline-check"><input type="checkbox" name="${key}" ${currentFlags[key]!==false?'checked':''}> ${label}</label>`).join('')}
            </div>
            <label>انقضا (اختیاری)<input type="datetime-local" name="expires_at" value="${current?.expires_at ? new Date(current.expires_at).toISOString().slice(0,16) : ''}"></label>
            <label>دلیل محدودیت<textarea name="reason" rows="2" maxlength="1000">${esc(current?.reason||'')}</textarea></label>
            <div class="row"><button class="danger" type="submit">ذخیره محدودیت‌ها</button><button class="ghost" type="button" data-clear-restrictions="${esc(user.id)}">پاک‌کردن محدودیت</button></div>
          </form>
          <form class="note-form" data-note-form="${esc(user.id)}">
            <h4>یادداشت داخلی مدیر</h4>
            <textarea name="note" rows="2" maxlength="2000" placeholder="یادداشت فقط برای تیم مدیریت…">${esc(noteResult.data?.note||'')}</textarea>
            <button class="ghost" type="submit">ذخیره یادداشت</button>
          </form>
          <p class="meta">آخرین بروزرسانی محدودیت: ${date(current?.updated_at)}</p>`;
        holder.querySelector('[data-restriction-form]')?.addEventListener('submit',async e=>{
          e.preventDefault();
          const form=e.currentTarget, values=new FormData(form);
          const restrictions=Object.fromEntries(flags.map(([key])=>[key,form.elements[key].checked]));
          const localExpiry=String(values.get('expires_at')||'');
          const expiresAt=localExpiry?new Date(localExpiry).toISOString():null;
          const reason=String(values.get('reason')||'').trim();
          try{
            const {error}=await supabase.rpc('admin_set_user_restrictions',{
              p_uid:user.id,p_preset:String(values.get('preset')),p_restrictions:restrictions,
              p_expires_at:expiresAt,p_reason:reason
            });
            if(error) throw error;
            notice('محدودیت‌های کاربر ذخیره شد.');
          }catch(error){notice(messageOf(error),true);}
        });
        holder.querySelector('[data-clear-restrictions]')?.addEventListener('click',async()=>{
          if(!confirm('تمام محدودیت‌های این کاربر پاک شود؟')) return;
          try{
            const {error}=await supabase.rpc('admin_clear_user_restrictions',{p_uid:user.id});
            if(error) throw error;
            notice('محدودیت‌های کاربر پاک شد.');
            panel.querySelector('#restriction-search').requestSubmit();
          }catch(error){notice(messageOf(error),true);}
        });
        holder.querySelector('[data-note-form]')?.addEventListener('submit',async e=>{
          e.preventDefault();
          const note=String(new FormData(e.currentTarget).get('note')||'').trim();
          try{
            const {error}=await supabase.rpc('admin_set_user_note',{p_uid:user.id,p_note:note});
            if(error) throw error;
            notice('یادداشت داخلی ذخیره شد.');
          }catch(error){notice(messageOf(error),true);}
        });
      }
    } catch (error) {
      restrictionResults.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`;
    }
  });
}

async function renderSecurity(panel) {
  const canRevokeSessions = String(adminRole || '').trim().toLowerCase() === 'superadmin';
  panel.innerHTML = `
    <div class="section-head"><h2>امنیت و ممیزی</h2><span class="muted">آخرین نشست‌ها و رویدادهای ثبت‌شده</span></div>
    <section class="admin-subsection"><h3>نشست‌های فعال حساب‌ها</h3>
      <p class="muted">درخواست خروج در دستگاه بعد از بررسی نشست اعمال می‌شود؛ این عملیات توکن Supabase را در همان لحظه باطل نمی‌کند.</p>
      <div id="admin-sessions" class="list"><div class="empty">در حال بارگذاری…</div></div></section>
    <section class="admin-subsection"><h3>رویدادهای امنیتی</h3><div id="security-audit" class="list"><div class="empty">در حال بارگذاری…</div></div></section>
    <section class="admin-subsection"><h3>تاریخچه اقدامات مدیران</h3><div id="admin-audit" class="list"><div class="empty">در حال بارگذاری…</div></div></section>`;
  const holders = [
    ['#admin-sessions','user_sessions','id,uid,device_id,device_label,user_agent,created_at,last_active_at,revoked_at','last_active_at'],
    ['#security-audit','security_audit_log','id,uid,action,target_type,target_id,success,metadata,created_at','created_at'],
    ['#admin-audit','admin_action_log','id,actor_id,action,target_type,target_id,context_id,details,created_at','created_at']
  ];
  for (const [selector,table,columns,orderField] of holders) {
    const holder=panel.querySelector(selector);
    try {
      let query=supabase.from(table).select(columns).order(orderField,{ascending:false}).limit(60);
      if(table==='user_sessions') query=query.is('revoked_at',null);
      const {data,error}=await query;
      if(error) throw error;
      holder.innerHTML=(data||[]).map(row=>{
        if(table==='user_sessions') return `
          <article class="item">
            <div class="item-head"><strong>${esc(row.device_label||'دستگاه ناشناس')}</strong><span class="pill">فعال</span></div>
            <div class="meta"><code dir="ltr">${esc(row.uid)}</code><span>آخرین فعالیت: ${date(row.last_active_at)}</span></div>
            <div class="meta"><span>شناسه دستگاه: ${esc(row.device_id)}</span><span>شروع: ${date(row.created_at)}</span></div>
            <small>${esc(row.user_agent||'')}</small>
            ${canRevokeSessions && row.uid !== currentUser?.id ? `<div class="item-actions"><button type="button" class="danger small" data-revoke-session="${esc(row.id)}">درخواست خروج دستگاه</button></div>` : ''}
          </article>`;
        const details=row.metadata||row.details||{};
        return `
          <article class="item">
            <div class="item-head"><strong>${esc(row.action||'رویداد')}</strong><span class="pill">${row.success===false?'ناموفق':'ثبت‌شده'}</span></div>
            <div class="meta"><code dir="ltr">${esc(row.uid||row.actor_id||'—')}</code><span>${date(row.created_at)}</span></div>
            <p>${esc(row.target_type||'')} · ${esc(row.target_id||'')}</p>
            <pre class="audit-json">${esc(JSON.stringify(details,null,2))}</pre>
          </article>`;
      }).join('')||'<div class="empty">موردی برای نمایش وجود ندارد.</div>';
      if(table==='user_sessions' && canRevokeSessions) {
        holder.querySelectorAll('[data-revoke-session]').forEach(button=>button.addEventListener('click',async()=>{
          if(!confirm('برای این دستگاه درخواست خروج ثبت شود؟ نشست در بررسی بعدی برنامه بسته می‌شود.')) return;
          button.disabled=true;
          try {
            const {error}=await supabase.rpc('admin_revoke_session',{
              p_session_id:button.dataset.revokeSession,
              p_reason:'درخواست خروج از مرکز امنیت هویت'
            });
            if(error) throw error;
            notice('درخواست خروج ثبت و در گزارش مدیران ذخیره شد؛ دستگاه در بررسی بعدی از برنامه خارج می‌شود.');
            await renderSecurity(panel);
          } catch(error) {
            notice(messageOf(error),true);
            button.disabled=false;
          }
        }));
      }
    } catch (error) {
      holder.innerHTML=`<div class="notice error">${esc(messageOf(error))}</div>`;
    }
  }
}

async function renderActiveTab() {
  const panel = root.querySelector('#main-panel');
  if (!panel) return;
  if (activeTab === 'reports') {
    try { await loadReports(); await renderReports(panel); }
    catch (error) { panel.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`; }
  } else if (activeTab === 'users') {
    await renderUsers(panel);
  } else if (activeTab === 'moderation') {
    await renderModeration(panel);
  } else if (activeTab === 'security') {
    await renderSecurity(panel);
  } else if (activeTab === 'economy') {
    await renderEconomy(panel);
  }
}

async function boot() {
  try {
    const ok = await ensureAdmin();
    if (!ok) return;
    renderShell();
    await refreshAll();
  } catch (error) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    showAuth(messageOf(error));
  }
}

supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') {
    passwordRecoveryActive = true;
    showPasswordRecovery();
    return;
  }
  if (!session && currentUser) {
    currentUser = null;
    adminRole = null;
    showAuth('نشست شما پایان یافت. دوباره وارد شوید.');
  }
});

showAuth();
void registerAdminRecoveryDeepLinks().catch(error => {
  console.warn('[HOVIYAT_ADMIN] Native recovery deep-link initialization failed:', error);
});
supabase.auth.getSession().then(({ data, error }) => {
  if (error) return showAuth(messageOf(error));
  if (passwordRecoveryActive || isAdminRecoveryReturn()) {
    if (data.session?.user) showPasswordRecovery();
    else showAuth('نشست بازیابی پیدا نشد یا پیوند منقضی شده است. دوباره درخواست بازیابی بدهید.');
    return;
  }
  if (data.session) void boot();
});
