/**
 * auth.js
 * ثبت‌نام/ورود با ایمیل و رمز عبور + رزرو یوزرنیم یکتا + وضعیت آنلاین/آخرین بازدید
 * (نسخه Supabase — یکتایی یوزرنیم توسط UNIQUE constraint جدول profiles تضمین می‌شود)
 */
import { supabase, auth } from "./supabase-init.js";

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export function validateUsername(u) {
  return USERNAME_RE.test(u);
}

/**
 * ثبت‌نام: کاربر Auth را می‌سازد. ساخت ردیف profiles دیگر اینجا انجام
 * نمی‌شود — چون اگر «تأیید ایمیل» روشن باشد، در این لحظه هنوز session
 * نداریم و RLS جلوی insert مستقیم را می‌گیرد. به‌جایش username/displayName
 * را به‌عنوان user metadata می‌فرستیم و یک تریگر Postgres (on_auth_user_created
 * در schema.sql) خودش ردیف profiles را می‌سازد، چه ایمیل تأیید شده باشد
 * چه نشده.
 */
export function getAuthRedirectUrl() {
  const native = window.Capacitor?.isNativePlatform?.() || /^(capacitor|ionic|http|https):$/.test(window.location.protocol) && window.Capacitor?.isNativePlatform?.();
  return native ? "ir.hoviyat.app://auth/oauth" : window.location.origin + window.location.pathname;
}

export async function signInWithGoogle() {
  const native = !!window.Capacitor?.isNativePlatform?.();
  const redirectTo = getAuthRedirectUrl();

  // On Android, never let the OAuth page replace the Capacitor WebView.
  // Supabase generates the Google authorization URL for us; the system
  // browser handles Google, and the final custom-scheme callback re-opens
  // Hoviyat through the Android deep link.
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo,
      skipBrowserRedirect: native,
      queryParams: { prompt: "select_account" },
    },
  });
  if (error) throw error;

  if (native && data?.url) {
    const browser = window.Capacitor?.Plugins?.Browser;
    if (browser?.open) {
      await browser.open({ url: data.url, presentationStyle: "popover" });
    } else {
      // Fallback for builds where the Browser plugin is unavailable.
      window.open(data.url, "_blank");
    }
  }

  return data;
}

const PHONE_DIGIT_MAP = {
  "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9",
  "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9",
};

export function normalizePhone(value) {
  let phone = String(value || "").replace(/[۰-۹٠-٩]/g, digit => PHONE_DIGIT_MAP[digit] || digit)
    .trim().replace(/[\s().-]/g, "");
  if (phone.startsWith("00")) phone = "+" + phone.slice(2);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
    throw new Error("شماره را با کد کشور وارد کن؛ مثال: +98912XXXXXXX");
  }
  return phone;
}

export async function signUp({ phone, password, username, displayName }) {
  const normalizedPhone = normalizePhone(phone);
  const uname = username.trim().toLowerCase();
  if (!validateUsername(uname)) {
    throw new Error("شناسه کاربری باید ۳ تا ۲۰ حرف/عدد انگلیسی کوچک یا _ باشد.");
  }
  if (String(password || "").length < 8) {
    throw new Error("رمز عبور باید حداقل ۸ نویسه باشد.");
  }

  const { data, error } = await supabase.auth.signUp({
    phone: normalizedPhone,
    password,
    options: {
      data: { username: uname, display_name: displayName || uname },
    },
  });
  if (error) {
    if (error.code === "23505" || /duplicate|unique|phone.*exists/i.test(error.message || "")) {
      throw new Error("این شماره تلفن یا شناسه کاربری قبلاً استفاده شده است.");
    }
    if (/phone_provider_disabled/i.test(error.message || "")) {
      throw new Error("ورود با شماره تلفن هنوز در تنظیمات Auth پروژه Supabase فعال نشده است.");
    }
    throw error;
  }
  const user = data.user;
  if (!user) throw new Error("ساخت حساب هویت ناموفق بود.");
  if (!data.session) {
    throw new Error("حساب ایجاد شد، اما Phone Confirmations در Supabase روشن است. برای ورود بدون OTP باید تأیید شماره در Auth خاموش شود.");
  }
  return { uid: user.id, phone: user.phone || normalizedPhone };
}

export async function logIn(identifier, password) {
  const value = String(identifier || "").trim();
  const credentials = value.includes("@")
    ? { email: value.toLowerCase(), password }
    : { phone: normalizePhone(value), password };
  const { data, error } = await supabase.auth.signInWithPassword(credentials);
  if (error) throw error;
  await supabase.from("profiles")
    .update({ online: true, last_seen_at: new Date().toISOString() })
    .eq("id", data.user.id);
  return { uid: data.user.id, email: data.user.email, phone: data.user.phone };
}

export async function logOut() {
  const uid = auth.currentUser?.uid;
  if (uid) {
    await supabase.from("profiles")
      .update({ online: false, last_seen_at: new Date().toISOString() })
      .eq("id", uid);
  }
  await supabase.auth.signOut();
}

/**
 * شبیه‌ساز onAuthStateChanged قبلی: callback با {uid,...} یا null صدا زده می‌شود.
 *
 * نکته مهم: supabase-js با فراخوانی onAuthStateChange بلافاصله یک رویداد اولیه
 * (INITIAL_SESSION) هم می‌فرستد، و بعداً هر بار که توکن به‌صورت خودکار تازه‌سازی
 * می‌شود (معمولاً هر حدود یک ساعت، TOKEN_REFRESHED) دوباره رویداد می‌فرستد — با
 * همان کاربر قبلی. اگر callback را بدون فیلتر روی این رویدادها صدا بزنیم،
 * enterApp() در app.js هر بار دوباره اجرا می‌شود: یعنی Realtime Subscriptionهای
 * چت/گروه/کانال هر بار دوباره ساخته می‌شوند (و نسخه قبلی هرگز پاک نمی‌شود چون
   فقط آخرین unsub ذخیره می‌ماند — نشتی اتصال) و کاربر هم به‌طور ناگهانی از هر
 * صفحه‌ای (مثلاً وسط تایپ در تنظیمات) به صفحه اصلی پرت می‌شود. برای همین، اینجا
 * فقط وقتی uid واقعاً عوض شده callback را صدا می‌زنیم.
 */
export function watchAuth(callback) {
  let lastUid;
  const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
    if (_event === "PASSWORD_RECOVERY" || window.__HOVIYAT_RECOVERY_MODE) return;
    const uid = session?.user?.id || null;
    if (uid === lastUid) return;
    lastUid = uid;
    callback(session ? { uid: session.user.id, email: session.user.email, phone: session.user.phone } : null);
  });
  return () => sub.subscription.unsubscribe();
}

export async function getUserDoc(uid) {
  const { data } = await supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
  return data ? mapProfile(data) : null;
}

/** آپلود عکس پروفایل خودم به باکت avatars و ذخیره آدرسش روی ردیف profiles؛
 * برمی‌گرداند: آدرس عمومی عکس تازه‌آپلودشده */
export async function updateMyAvatar(file) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("ابتدا وارد شوید.");
  const safeName = String(file.name || "avatar").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-60);
  const path = `${uid}/${Date.now()}_${safeName}`;
  const { error: upErr } = await supabase.storage.from("avatars").upload(path, file);
  if (upErr) throw upErr;
  const { data: pub } = supabase.storage.from("avatars").getPublicUrl(path);
  const { error } = await supabase.from("profiles").update({ photo_url: pub.publicUrl }).eq("id", uid);
  if (error) throw error;
  return pub.publicUrl;
}

/** تبدیل نام ستون‌های snake_case پایگاه‌داده به همان کلیدهایی که بقیه کد (camelCase قبلی) انتظار دارد */
export function mapProfile(row) {
  if (!row) return row;
  return {
    uid: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    phone: row.phone,
    photoURL: row.photo_url,
    weatherCity: row.weather_city,
    verified: row.verified,
    online: row.online,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    suspendedUntil: row.suspended_until || null,
    suspensionReason: row.suspension_reason || null,
  };
}

/** درخواست تیک آبی برای حساب خودم */
export async function requestAccountVerification(message) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("ابتدا وارد حساب شوید.");
  const { error } = await supabase.rpc("submit_verification_request", {
    p_target_type: "account", p_target_id: uid, p_message: message,
  });
  if (error) throw error;
}

/** وضعیت مسدودی حساب خودم را برمی‌گرداند: null اگر مسدود نیست، وگرنه
 * {until, reason}. برای نمایش بنر هشدار در بالای اپ استفاده می‌شود. */
export async function checkMySuspension() {
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  const { data } = await supabase.from("profiles").select("suspended_until, suspension_reason").eq("id", uid).maybeSingle();
  if (!data?.suspended_until) return null;
  if (new Date(data.suspended_until).getTime() <= Date.now()) return null;
  return { until: data.suspended_until, reason: data.suspension_reason || "نقض قوانین" };
}

// هنگام بستن تب، وضعیت را آفلاین علامت بزن (best-effort سمت کلاینت — درست مثل نسخه قبلی
// این هم تضمین‌شده نیست که همیشه اجرا شود؛ منبع اصلی حقیقت باید last_seen_at باشد)
window.addEventListener("beforeunload", () => {
  const uid = auth.currentUser?.uid;
  if (uid) {
    supabase.from("profiles")
      .update({ online: false, last_seen_at: new Date().toISOString() })
      .eq("id", uid);
  }
});
