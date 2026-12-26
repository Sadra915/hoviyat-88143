/**
 * auth.js
 * ثبت‌نام/ورود با شمارهٔ حساب و رمز عبور؛ بدون OTP.
 * شمارهٔ ثبت‌شده تا احراز مستقل، شناسهٔ تأییدنشده می‌ماند و برای کشف مخاطب استفاده نمی‌شود.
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
  throw new Error("برای حفظ امنیت حساب، ورود با شناسهٔ شماره و رمز عبور انجام می‌شود؛ OTP در هویت وجود ندارد.");
}

let hoviyatSessionHeartbeat = null;
let hoviyatSessionSyncInFlight = false;

function getHoviyatDeviceId() {
  const key = "hoviyat_device_id";
  try {
    let value = localStorage.getItem(key);
    if (value && /^[a-zA-Z0-9._:-]{12,128}$/.test(value)) return value;
    value = globalThis.crypto?.randomUUID?.() || ("hv-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
    localStorage.setItem(key, value);
    return value;
  } catch {
    return globalThis.crypto?.randomUUID?.() || ("hv-" + Date.now().toString(36));
  }
}

export async function syncCurrentDeviceSession() {
  const ua = navigator.userAgent || "";
  const devicePlatform = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iOS" :
    /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "macOS" : "Web";
  const { data, error } = await supabase.rpc("sync_hoviyat_device_session", {
    p_device_id: getHoviyatDeviceId(),
    p_device_label: devicePlatform === "Android" ? "هویت · Android" : "هویت · " + devicePlatform,
    p_platform: devicePlatform,
    p_system_version: ua.slice(0, 64),
    p_app_version: "HOVIYAT",
  });
  if (error) throw error;
  if (typeof data !== "string") throw new Error("HOVIYAT_SESSION_SYNC_FAILED");
  window.__hoviyatSessionId = data;
  return data;
}

function startHoviyatSessionHeartbeat() {
  if (hoviyatSessionHeartbeat) return;
  const tick = async () => {
    if (hoviyatSessionSyncInFlight || !auth.currentUser?.uid) return;
    hoviyatSessionSyncInFlight = true;
    try {
      await syncCurrentDeviceSession();
    } catch (error) {
      const message = error?.message || String(error);
      if (/session has been revoked|HOVIYAT_SESSION_REVOKED|phone login identifier is missing/i.test(message)) {
        setTimeout(() => supabase.auth.signOut({ scope: "local" }).catch(() => {}), 0);
      } else {
        console.warn("[HOVIYAT] session heartbeat failed:", message);
      }
    } finally {
      hoviyatSessionSyncInFlight = false;
    }
  };
  hoviyatSessionHeartbeat = setInterval(tick, 30000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void tick();
  });
  void tick();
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

async function phoneLoginEmail(phone) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("HOVIYAT_PHONE_LOGIN_V1:" + phone)
  );
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return "p" + hash + "@login.hoviyat.invalid";
}

async function ensurePhoneLoginIdentity() {
  const { data, error } = await supabase.rpc("get_my_phone_login_identifier");
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.phone) throw new Error("شناسهٔ شماره برای این حساب ثبت نشده است.");
  return row;
}

export async function signUp({ phone, password, username, displayName }) {
  const normalizedPhone = normalizePhone(phone);
  const uname = String(username || "").trim().toLowerCase();
  if (!validateUsername(uname)) {
    throw new Error("شناسه کاربری باید ۳ تا ۲۰ حرف/عدد انگلیسی کوچک یا _ باشد.");
  }
  if (String(password || "").length < 10 || String(password || "").length > 128) {
    throw new Error("رمز عبور باید حداقل ۱۰ و حداکثر ۱۲۸ نویسه باشد.");
  }

  const { data, error } = await supabase.functions.invoke("hoviyat-auth", {
    body: {
      action: "signup",
      phone: normalizedPhone,
      password,
      username: uname,
      displayName: String(displayName || uname).trim().slice(0, 48),
    },
  });
  if (error) throw new Error(error.message || "ساخت حساب انجام نشد.");
  if (!data?.access_token || !data?.refresh_token) {
    throw new Error(data?.message || "ساخت نشست ورود انجام نشد.");
  }

  const { error: sessionError } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  });
  if (sessionError) throw sessionError;
  await ensurePhoneLoginIdentity();
  await syncCurrentDeviceSession();
  startHoviyatSessionHeartbeat();
  return {
    uid: data.user?.id || auth.currentUser?.uid,
    phone: normalizedPhone,
    verified: false,
  };
}

export async function logIn(identifier, password) {
  const phone = normalizePhone(String(identifier || "").trim());
  const alias = await phoneLoginEmail(phone);

  let result = await supabase.auth.signInWithPassword({ email: alias, password });
  if (result.error) {
    // Compatibility for pre-migration accounts that use Supabase phone identities.
    result = await supabase.auth.signInWithPassword({ phone, password });
  }
  if (result.error) {
    if (/phone not confirmed|not confirmed/i.test(result.error.message || "")) {
      throw new Error("این حساب قدیمی نیازمند انتقال امن است. در این نسخه کد OTP نمایش داده نمی‌شود؛ با پشتیبانی هویت تماس بگیر.");
    }
    throw new Error("شماره یا رمز عبور صحیح نیست.");
  }
  if (!result.data.session || !result.data.user) {
    await supabase.auth.signOut({ scope: "local" });
    throw new Error("نشست ورود ایجاد نشد.");
  }

  await ensurePhoneLoginIdentity();
  await syncCurrentDeviceSession();
  startHoviyatSessionHeartbeat();
  await supabase.from("profiles")
    .update({ online: true, last_seen_at: new Date().toISOString() })
    .eq("id", result.data.user.id);

  return {
    uid: result.data.user.id,
    phone,
    verified: Boolean(result.data.user.phone_confirmed_at),
  };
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
    const user = session?.user;
    const legacyVerifiedPhone = Boolean(user?.phone && user?.phone_confirmed_at);
    const hoviyatAlias = Boolean(
      user?.email?.endsWith("@login.hoviyat.invalid")
      && (user?.email_confirmed_at || user?.confirmed_at)
    );
    const allowed = legacyVerifiedPhone || hoviyatAlias;
    if (user && !allowed) {
      lastUid = null;
      callback(null);
      setTimeout(() => supabase.auth.signOut({ scope: "local" }).catch(() => {}), 0);
      return;
    }
    const uid = allowed ? user.id : null;
    if (uid === lastUid) return;
    lastUid = uid;
    callback(allowed ? {
      uid: user.id,
      email: null,
      phone: legacyVerifiedPhone ? user.phone : null,
      phoneVerified: legacyVerifiedPhone,
    } : null);
    if (allowed) {
      // The server verifies that this UUID owns a phone-login identifier;
      // the identifier itself is not treated as phone-verified.
      setTimeout(() => {
        ensurePhoneLoginIdentity()
          .then(() => syncCurrentDeviceSession())
          .then(startHoviyatSessionHeartbeat)
          .catch(error => {
            console.warn("[HOVIYAT] phone identifier/session validation failed:", error?.message || error);
            supabase.auth.signOut({ scope: "local" }).catch(() => {});
          });
      }, 0);
    }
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
    phone: row.id === auth.currentUser?.id ? (auth.currentUser?.phone || null) : null,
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
