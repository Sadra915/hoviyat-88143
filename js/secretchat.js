/**
 * secretchat.js
 * لایه‌ی داده‌ی گفتگوی مخفی: جدا از جدول‌های چت اصلی (secret_chats /
 * secret_chat_messages)، با رمزنگاری E2E واقعی (secret-crypto.js) —
 * سرور فقط متن رمزشده را ذخیره می‌کند.
 */
import { supabase, auth, uniqueChannelName } from "./supabase-init.js";
import { assertActionAllowed } from './restrictions.js';
import { ensureKeyPair, getMyPublicKeyJwk, deriveSharedSecret, encryptText, decryptText, getKeyFingerprint, SECRET_CRYPTO_VERSION } from "./secret-crypto.js";

const keyCache = Object.create(null); // Cache is scoped to the signed-in account AND peer.
let keyCacheUid = auth.currentUser?.uid || null;

function clearSharedKeyCache() {
  for (const key of Object.keys(keyCache)) delete keyCache[key];
}

// Never carry a shared secret across an account switch/sign-out in a reused WebView.
supabase.auth.onAuthStateChange((_event, session) => {
  const nextUid = session?.user?.id || null;
  if (nextUid !== keyCacheUid) {
    clearSharedKeyCache();
    keyCacheUid = nextUid;
  }
});

function samePublicIdentityKey(left, right) {
  if(!left||!right) return false;
  return ['kty','crv','x','y'].every(field=>left[field]===right[field]);
}

function emitSecretChatError(operation, error) {
  try {
    window.dispatchEvent(new CustomEvent("hoviyat:secret-chat-error", {
      detail: { operation, message: error instanceof Error ? error.message : String(error || "Unknown error") }
    }));
  } catch { /* diagnostic events must never break the chat flow */ }
}

/** باید یک‌بار بعد از لاگین صدا زده شود: کلید عمومی این دستگاه را (اگر لازم بود) در پروفایل ثبت می‌کند */
export async function ensureMyPublicKeyPublished() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("جلسه کاربر آماده نیست.");
  await ensureKeyPair(uid);
  const pub = await getMyPublicKeyJwk(uid);
  const { data, error } = await supabase.from("profiles").select("secret_pubkey").eq("id", uid).maybeSingle();
  if (error) throw error;
  const already = data?.secret_pubkey;
  if (already && samePublicIdentityKey(already,pub)) return;
  // Use the one-time server publication RPC and never ignore its error.
  const { data: published, error: publishError } = await supabase.rpc("publish_secret_public_key", { p_pubkey: pub });
  if (publishError) throw publishError;
  if (!samePublicIdentityKey(published,pub)) throw new Error("HOVIYAT_SECRET_PUBLIC_KEY_PUBLISH_FAILED");
}

/** کلید عمومی طرف مقابل رو می‌گیره؛ اگه هنوز گفتگوی مخفی رو باز نکرده باشه، null برمی‌گردونه */
export async function getOtherPublicKey(otherUid) {
  const { data, error } = await supabase.from("profiles").select("secret_pubkey").eq("id", otherUid).maybeSingle();
  if (error) throw error;
  return data?.secret_pubkey || null;
}

async function getSharedKey(otherUid, otherPubJwk) {
  const myUid = auth.currentUser?.uid;
  if (!myUid) throw new Error("جلسه کاربر آماده نیست.");
  const cacheKey = myUid + ":" + otherUid;
  if (keyCache[cacheKey]) return keyCache[cacheKey];
  const key = await deriveSharedSecret(otherPubJwk, myUid);
  keyCache[cacheKey] = key;
  return key;
}

/** ساخت/بازکردن گفتگوی مخفی با یه کاربر؛ برمی‌گردونه { chat, aesKey } یا خطا اگه طرف مقابل هنوز کلید نداره */
export async function openSecretChatWith(otherUid) {
  await assertActionAllowed('secret_chat');
  await ensureMyPublicKeyPublished();
  const otherPub = await getOtherPublicKey(otherUid);
  if (!otherPub) {
    throw new Error("این کاربر هنوز گفتگوی مخفی رو روی دستگاهش فعال نکرده. وقتی وارد این بخش بشه، می‌تونی باهاش گفتگوی مخفی بسازی.");
  }
  const { data, error } = await supabase.rpc("get_or_create_secret_chat", { p_other_uid: otherUid });
  if (error) throw error;
  const aesKey = await getSharedKey(otherUid, otherPub);
  const peerFingerprint = await getKeyFingerprint(otherPub);
  return { chat: data, aesKey, peerFingerprint };
}

export function watchMySecretChats(callback, onError = null) {
  const myUid = auth.currentUser?.uid;
  if (!myUid) return () => {};
  let stopped = false;

  async function refetch() {
    try {
      const { data, error } = await supabase.from("secret_chats")
        .select("*").or("user_a.eq." + myUid + ",user_b.eq." + myUid).order("last_message_at", { ascending: false });
      if (error) throw error;
      if (!stopped) callback(data || []);
    } catch (error) {
      emitSecretChatError("list", error);
      if (typeof onError === "function" && !stopped) onError(error);
    }
  }

  refetch();
  const channel = supabase
    .channel(uniqueChannelName(`secret-chats-${myUid}`))
    .on("postgres_changes", { event: "*", schema: "public", table: "secret_chats" }, refetch)
    .subscribe();

  return () => { stopped = true; supabase.removeChannel(channel); };
}

/** واچ پیام‌های یه گفتگوی مخفی خاص؛ خودش رمزگشایی هم می‌کنه، فقط متن ساده به callback می‌ده */
export function watchSecretMessages(secretChatId, aesKey, callback, onError = null) {
  let stopped = false;

  async function decryptAll(rows) {
    const out = [];
    for (const row of rows) {
      try {
        const body = await decryptText(aesKey, row.ciphertext, row.iv, row.salt, { chatId: secretChatId, senderId: row.sender_id });
        out.push({ id: row.id, senderId: row.sender_id, body, createdAt: row.created_at });
      } catch {
        out.push({ id: row.id, senderId: row.sender_id, body: "⚠️ این پیام قابل رمزگشایی نیست", createdAt: row.created_at, broken: true });
      }
    }
    return out;
  }

  async function refetch() {
    try {
      const { data, error } = await supabase.from("secret_chat_messages")
        .select("*").eq("secret_chat_id", secretChatId).order("created_at", { ascending: true }).limit(500);
      if (error) throw error;
      if (stopped) return;
      const decrypted = await decryptAll(data || []);
      if (!stopped) callback(decrypted);
    } catch (error) {
      emitSecretChatError("messages", error);
      if (typeof onError === "function" && !stopped) onError(error);
    }
  }

  refetch();
  const channel = supabase
    .channel(uniqueChannelName(`secret-messages-${secretChatId}`))
    .on("postgres_changes", { event: "*", schema: "public", table: "secret_chat_messages", filter: `secret_chat_id=eq.${secretChatId}` }, refetch)
    .subscribe();

  return () => { stopped = true; supabase.removeChannel(channel); };
}

export async function sendSecretText(secretChatId, aesKey, text, peer = null) {
  await assertActionAllowed('secret_chat');
  const body = String(text || "").trim().slice(0, 2000);
  if (!body) return;
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("جلسه کاربر آماده نیست.");
  if (!peer?.otherUid || !peer?.fingerprint) {
    throw new Error("HOVIYAT_SECRET_FINGERPRINT_REQUIRED");
  }
  const currentFingerprint = await getOtherSecretFingerprint(peer.otherUid);
  const storedFingerprint = localStorage.getItem(peerFingerprintStorageKey(uid, peer.otherUid));
  if (!currentFingerprint || currentFingerprint !== peer.fingerprint || storedFingerprint !== currentFingerprint) {
    throw new Error("HOVIYAT_SECRET_PEER_KEY_NOT_TRUSTED");
  }
  const { ciphertext, iv, cryptoVersion, salt } = await encryptText(aesKey, body, { chatId: secretChatId, senderId: uid });
  const { error } = await supabase.rpc("send_secret_message", {
    p_secret_chat_id: secretChatId, p_ciphertext: ciphertext, p_iv: iv, p_crypto_version: cryptoVersion, p_salt: salt,
  });
  if (error) throw error;
}

export async function deleteSecretChat(secretChatId) {
  await assertActionAllowed("secret_chat");
  if (!secretChatId) throw new Error("HOVIYAT_SECRET_CHAT_ID_REQUIRED");
  const { data, error } = await supabase.rpc("delete_secret_chat", { p_secret_chat_id: secretChatId });
  if (error) throw error;
  return data === true;
}

/** Expired Secret Chats are deleted by the server-side pg_cron job.
 * Client roles intentionally cannot execute the SECURITY DEFINER cleanup RPC.
 * Keep this compatibility export as a no-op; never hide a denied cleanup RPC.
 */
export async function runExpiredCleanup() {
  return false;
}


export async function getMySecretFingerprint() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("جلسه کاربر آماده نیست.");
  return getKeyFingerprint(await getMyPublicKeyJwk(uid));
}

export async function getOtherSecretFingerprint(otherUid) {
  const pub = await getOtherPublicKey(otherUid);
  return pub ? getKeyFingerprint(pub) : null;
}

function peerFingerprintStorageKey(myUid, otherUid) {
  return "hoviyat-secret-peer-fp-v2:" + myUid + ":" + otherUid;
}

export async function checkOtherKeyChange(otherUid, observedFingerprint = null) {
  const myUid = auth.currentUser?.uid;
  if (!myUid || !otherUid) throw new Error("HOVIYAT_SECRET_FINGERPRINT_CONTEXT_MISSING");
  const fingerprint = await getOtherSecretFingerprint(otherUid);
  if (!fingerprint) throw new Error("HOVIYAT_PEER_SECRET_KEY_MISSING");
  if (observedFingerprint && fingerprint !== observedFingerprint) throw new Error("HOVIYAT_PEER_KEY_CHANGED_DURING_VERIFICATION");
  const previous = localStorage.getItem(peerFingerprintStorageKey(myUid, otherUid));
  return { changed: Boolean(previous && previous !== fingerprint), trusted: previous === fingerprint, fingerprint, previous };
}

/** Trust only after a manual comparison through a separate trusted channel. */
export async function trustOtherSecretFingerprint(otherUid, expectedFingerprint) {
  const myUid = auth.currentUser?.uid;
  if (!myUid || !otherUid || !expectedFingerprint) throw new Error("HOVIYAT_SECRET_FINGERPRINT_CONTEXT_MISSING");
  const actual = await getOtherSecretFingerprint(otherUid);
  if (!actual || actual !== expectedFingerprint) throw new Error("HOVIYAT_PEER_KEY_CHANGED_DURING_VERIFICATION");
  localStorage.setItem(peerFingerprintStorageKey(myUid, otherUid), actual);
  return actual;
}

export const SECRET_CHAT_CRYPTO_VERSION = SECRET_CRYPTO_VERSION;
