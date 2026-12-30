import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
const secretChat=read('archive/legacy-root-pwa/js/secretchat.js');
const crypto=read('archive/legacy-root-pwa/js/secret-crypto.js');
const app=read('archive/legacy-root-pwa/js/app.js');
const security=read('archive/legacy-root-pwa/js/security.js');
const expiration=read('supabase/migrations/20261229190500_hoviyat_secret_chat_expiration_cron.sql');

assert.ok(secretChat.includes("supabase.rpc(\"publish_secret_public_key\"")&&!secretChat.includes('from("profiles").update({ secret_pubkey'), 'identity public keys must use the one-time server publication RPC and propagate failures');
assert.ok(secretChat.includes('const cacheKey = myUid + ":" + otherUid')&&secretChat.includes('supabase.auth.onAuthStateChange'), 'shared-secret cache must be scoped to the signed-in account and cleared on account switch');
assert.ok(secretChat.includes('hoviyat-secret-peer-fp-v2:')&&secretChat.includes('trustOtherSecretFingerprint')&&secretChat.includes('HOVIYAT_SECRET_PEER_KEY_NOT_TRUSTED'), 'old auto-saved key fingerprints must not be trusted for new secure-chat sends');
assert.ok(secretChat.includes('supabase.rpc("delete_secret_chat"')&&!secretChat.includes('from("secret_chats").delete()'), 'secret-chat deletion must use the participant-checked RPC');
assert.ok(secretChat.includes('return false;')&&!secretChat.includes('catch { /* بی‌اهمیت، دفعه‌ی بعد امتحان می‌شه */ }'), 'client must not hide a denied server-side cleanup request');
assert.ok(crypto.includes('name: "ECDH", namedCurve: "P-256"')&&crypto.includes('name: "AES-GCM"')&&crypto.includes('HKDF')&&crypto.includes('PROTOCOL_VERSION = 3'), 'legacy v3 crypto primitives must remain intact while the ratchet upgrade is pending');
const adapterCrypto=read('telegram-webk/adapter/secretChatManager.ts');
const secretUi=read('telegram-webk/adapter/secretChatUi.ts');
assert.ok(adapterCrypto.includes('for(const secret of sharedSecretCache.values()) secret.fill(0);'), 'secret-chat shared-secret cache must zero key bytes before dropping references');
assert.ok(secretUi.includes('activeChat?.sharedSecret.fill(0);')&&secretUi.includes('clearSecretChatKeyCache();'), 'closing the Secret Chat UI must zero the active key and clear cached shared-secret material');
assert.ok(adapterCrypto.includes("const cachePrefix=uid+':'+peerId+':'")&&adapterCrypto.includes('peerPublicKey.x')&&adapterCrypto.includes('peerPublicKey.y')&&adapterCrypto.includes('peerPublicKey.crv')&&adapterCrypto.includes('peerPublicKey.kty'), 'shared-secret cache must be scoped to the current peer public identity key and wipe superseded key material');
assert.ok(adapterCrypto.includes('function asArrayBuffer(bytes:Uint8Array):ArrayBuffer')&&adapterCrypto.includes('asArrayBuffer(secret)')&&adapterCrypto.includes('asArrayBuffer(aad)'), 'WebCrypto BufferSource inputs must be copied to ArrayBuffer for strict TypeScript typed-array compatibility');
assert.ok(app.includes('اثر انگشت فعلی')&&app.includes('trustOtherSecretFingerprint')&&app.includes('بدون Double Ratchet'), 'Secret Chat UI must require manual identity verification and disclose the missing ratchet');
assert.ok(app.includes('setSensitiveSurfaceProtection("secret-chat",true)')&&app.includes('HOVIYAT_SECRET_CHAT_REQUIRES_NATIVE_SCREEN_PROTECTION'), 'Android Secret Chat must require the native secure-window flag before decrypted messages render');
assert.ok(security.includes('FLAG_SECURE')===false&&security.includes("registerPlugin(\"HoviyatSecurity\")")&&security.includes('setScreenshotShield')&&security.includes('setSensitiveSurfaceProtection'), 'legacy security settings must delegate screenshot prevention to the native Capacitor plugin without faking native behavior');
assert.ok(security.includes('nativeSecurityPluginPromise=null;')&&security.includes('catch(error=>{'), 'a transient Capacitor plugin CDN/network failure must clear the cached promise so native screenshot protection can be retried');
assert.ok(expiration.includes("cron.schedule(")&&expiration.includes("'hoviyat-secret-chat-expiration'")&&expiration.includes("'* * * * *'")&&expiration.includes("select public.cleanup_expired_secret_chats();"), 'server-side Secret Chat expiry must be scheduled once per minute through the existing cleanup RPC');
assert.ok(expiration.includes('REVOKE ALL ON FUNCTION public.cleanup_expired_secret_chats() FROM PUBLIC, anon, authenticated')&&expiration.includes('GRANT EXECUTE ON FUNCTION public.cleanup_expired_secret_chats() TO service_role'), 'Secret Chat cleanup RPC must be inaccessible to normal client roles');

const publicKeyValidation=read('supabase/migrations/20261229195500_hoviyat_secret_chat_public_key_validation.sql');
assert.ok(publicKeyValidation.includes("p_pubkey ? 'd'")&&publicKeyValidation.includes("'P-256'"),'Secret Chat public-key publication must reject private JWK material and require P-256');
assert.ok(publicKeyValidation.includes("A-Za-z0-9_-]{43}$")&&publicKeyValidation.includes('pg_column_size(p_pubkey)>2048'),'Secret Chat JWK coordinates and serialized size must be bounded');
assert.ok(publicKeyValidation.includes("key_name NOT IN ('kty','crv','x','y','ext','key_ops','alg','use')"),'Secret Chat public-key publication must reject unrecognized JWK fields');
assert.ok(publicKeyValidation.includes('REVOKE ALL ON FUNCTION public.publish_secret_public_key(jsonb) FROM PUBLIC, anon, authenticated')&&publicKeyValidation.includes('GRANT EXECUTE ON FUNCTION public.publish_secret_public_key(jsonb) TO authenticated'),'Secret Chat key publication must be authenticated-only');

const requiredPublicKeyFieldsMigration=read('supabase/migrations/20261230135200_hoviyat_secret_chat_public_key_required_fields.sql');
assert.ok(requiredPublicKeyFieldsMigration.includes("p_pubkey ?& ARRAY['kty','crv','x','y']::text[]"),'public JWK publication must explicitly require all four mandatory fields');
assert.ok(requiredPublicKeyFieldsMigration.includes("p_pubkey->>'kty' IS DISTINCT FROM 'EC'")&&requiredPublicKeyFieldsMigration.includes("p_pubkey->>'crv' IS DISTINCT FROM 'P-256'"),'missing or null JWK type/curve fields must fail closed under SQL three-valued logic');
assert.ok(requiredPublicKeyFieldsMigration.includes("p_pubkey ? 'd'"),'the corrected publication function must continue to reject private JWK material');
console.log('HOVIYAT SECRET CHAT SECURITY AUDIT PASS');
