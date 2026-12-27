import { supabase, auth, waitForAuthReady } from "./supabase-init.js";

let registrationPromise = null;
const nativePlatform = () => !!window.Capacitor?.isNativePlatform?.();

function base64UrlToBytes(value) {
  const base64 = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  const raw = atob(padded);
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}

function deviceLabel() {
  const ua = navigator.userAgent || "";
  if (/Android/i.test(ua)) return "Android · HOVIYAT Web";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iOS · HOVIYAT Web";
  if (/Windows/i.test(ua)) return "Windows · HOVIYAT Web";
  if (/Macintosh/i.test(ua)) return "macOS · HOVIYAT Web";
  return "HOVIYAT Web";
}

async function getRegistration() {
  if (nativePlatform()) {
    throw new Error("اعلان Push نسخهٔ APK به اتصال Firebase Cloud Messaging نیاز دارد؛ این نسخه فقط Push مرورگر و PWA را فعال می‌کند.");
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    throw new Error("مرورگر فعلی از اعلان Push وب پشتیبانی نمی‌کند.");
  }
  if (!registrationPromise) {
    const swUrl = new URL("../service-worker.js", import.meta.url);
    const scope = new URL("../", import.meta.url).pathname;
    registrationPromise = navigator.serviceWorker.register(swUrl, { scope })
      .then(() => navigator.serviceWorker.ready)
      .catch(error => {
        registrationPromise = null;
        throw error;
      });
  }
  return registrationPromise;
}

export async function getPushStatus() {
  await waitForAuthReady();
  if (nativePlatform()) {
    return { supported: false, native: true, permission: "unsupported", subscribed: false,
      message: "برای Push بومی APK پیکربندی Firebase/FCM لازم است." };
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { supported: false, native: false, permission: "unsupported", subscribed: false,
      message: "مرورگر فعلی Push وب را پشتیبانی نمی‌کند." };
  }
  try {
    const registration = await getRegistration();
    const subscription = await registration.pushManager.getSubscription();
    return {
      supported: true,
      native: false,
      permission: Notification.permission,
      subscribed: !!subscription,
      message: subscription ? "اعلان پس‌زمینه روی این مرورگر فعال است." :
        Notification.permission === "denied" ? "اجازه اعلان در تنظیمات مرورگر مسدود شده است." :
        "اعلان پس‌زمینه هنوز روی این دستگاه فعال نشده است."
    };
  } catch (error) {
    return { supported: false, native: false, permission: "unsupported", subscribed: false,
      message: error?.message || "وضعیت Push قابل بررسی نیست." };
  }
}

export async function enablePushNotifications() {
  await waitForAuthReady();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("برای فعال‌کردن اعلان ابتدا وارد هویت شو.");
  if (nativePlatform()) {
    throw new Error("Push بومی APK نیازمند Firebase Cloud Messaging و فایل پیکربندی مخصوص برنامه است. در این نسخه Push وب/PWA فعال می‌شود.");
  }

  const registration = await getRegistration();
  let permission = Notification.permission;
  if (permission !== "granted") {
    permission = await Notification.requestPermission();
  }
  if (permission !== "granted") throw new Error("اجازهٔ نمایش اعلان داده نشد.");

  const { data: publicKey, error: keyError } = await supabase.rpc("get_hoviyat_push_public_key");
  if (keyError) throw keyError;
  if (!publicKey) throw new Error("کلید عمومی Push هویت در دسترس نیست.");

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(publicKey)
    });
  }

  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const authKey = json.keys?.auth;
  if (!subscription.endpoint || !p256dh || !authKey) {
    throw new Error("اطلاعات اشتراک Push مرورگر کامل نیست.");
  }

  const { error: saveError } = await supabase.rpc("save_hoviyat_push_subscription", {
    p_endpoint: subscription.endpoint,
    p_p256dh: p256dh,
    p_auth_key: authKey,
    p_expiration_time: subscription.expirationTime ? Math.floor(subscription.expirationTime) : null,
    p_device_label: deviceLabel()
  });
  if (saveError) {
    // Roll back the browser subscription when server binding fails.
    try { await subscription.unsubscribe(); } catch {}
    throw saveError;
  }

  return { subscribed: true, permission };
}

export async function disablePushNotifications() {
  await waitForAuthReady();
  if (nativePlatform()) return { removed: false, native: true };
  const registration = await getRegistration();
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return { removed: false };

  const { error } = await supabase.rpc("remove_hoviyat_push_subscription", {
    p_endpoint: subscription.endpoint
  });
  // Always unsubscribe locally, even when the database request fails. This
  // prevents a signed-out browser from continuing to show account notifications.
  try { await subscription.unsubscribe(); } catch {}
  if (error) throw error;
  return { removed: true };
}

window.HoviyatPush = {
  status: getPushStatus,
  enable: enablePushNotifications,
  disable: disablePushNotifications
};
