import { createClient } from '@supabase/supabase-js';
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

function showAuth(note = '') {
  root.innerHTML = `
    <main class="auth-wrap">
      <section class="auth-card">
        <div class="brand"><div class="brand-mark">ه</div><div>هویت <small>· مرکز مدیریت</small></div></div>
        <h1>ورود مدیران هویت</h1>
        <p class="muted">ورود با حساب مدیریتی مجازشده در سامانه</p>
        <form id="login-form">
          <label>ایمیل<input name="email" type="email" autocomplete="username" required /></label>
          <label>رمز عبور<input name="password" type="password" autocomplete="current-password" minlength="8" required /></label>
          <button class="primary" type="submit">ورود امن</button>
        </form>
        <div id="notice" class="notice ${note ? 'error' : ''}" role="status">${esc(note || 'مجوز مدیریت پس از ورود در سرور بررسی می‌شود.')}</div>
      </section>
    </main>`;
  root.querySelector('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector('button');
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
      showAuth(messageOf(error));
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
      </nav>
      <section class="section" id="main-panel"></section>
      <div id="notice" class="notice" style="margin-top:12px" role="status">پنل مدیریت هویت آماده است.</div>
    </main>`;
  root.querySelector('#logout').addEventListener('click', async () => {
    await supabase.auth.signOut();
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
    await supabase.auth.signOut();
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
    <div class="section-head"><h2>مدیریت کاربران</h2><span class="muted">جستجو بر اساس شناسه یا نام کاربری</span></div>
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
      const [byUsername, byName] = await Promise.all([
        supabase.from('profiles').select('id,username,display_name,verified,online,suspended_until,suspension_reason')
          .ilike('username', `%${q}%`).order('created_at', { ascending: false }).limit(30),
        supabase.from('profiles').select('id,username,display_name,verified,online,suspended_until,suspension_reason')
          .ilike('display_name', `%${q}%`).order('created_at', { ascending: false }).limit(30)
      ]);
      if (byUsername.error) throw byUsername.error;
      if (byName.error) throw byName.error;
      const data = [...new Map([...(byUsername.data || []), ...(byName.data || [])].map(user => [user.id, user])).values()].slice(0,30);
      results.innerHTML = (data || []).map((user) => `
        <article class="item">
          <div class="item-head"><div><strong>${esc(user.display_name || user.username)}</strong><div class="meta"><span dir="ltr">@${esc(user.username)}</span><span>${user.verified?'تأییدشده':'تأییدنشده'}</span><span>${user.online?'آنلاین':'آفلاین'}</span></div></div><small dir="ltr">${esc(user.id.slice(0,8))}</small></div>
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
          event.currentTarget.requestSubmit();
        } catch (error) { notice(messageOf(error), true); button.disabled = false; }
      }));
    } catch (error) {
      results.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`;
    }
  });
}

async function renderActiveTab() {
  const panel = root.querySelector('#main-panel');
  if (!panel) return;
  if (activeTab === 'reports') {
    try { await loadReports(); await renderReports(panel); }
    catch (error) { panel.innerHTML = `<div class="notice error">${esc(messageOf(error))}</div>`; }
  } else {
    await renderUsers(panel);
  }
}

async function boot() {
  try {
    const ok = await ensureAdmin();
    if (!ok) return;
    renderShell();
    await refreshAll();
  } catch (error) {
    await supabase.auth.signOut().catch(() => {});
    showAuth(messageOf(error));
  }
}

supabase.auth.onAuthStateChange((_event, session) => {
  if (!session && currentUser) {
    currentUser = null;
    adminRole = null;
    showAuth('نشست شما پایان یافت. دوباره وارد شوید.');
  }
});

showAuth();
supabase.auth.getSession().then(({ data, error }) => {
  if (error) return showAuth(messageOf(error));
  if (data.session) void boot();
});
