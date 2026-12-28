import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const main = read("admin-panel/src/main.js");
const readme = read("admin-panel/README.md");

assert.match(main, /sb_publishable_[A-Za-z0-9_-]+/, "admin client must use only a public publishable key");
assert.ok(!/sb_secret_|service_role|SUPABASE_SERVICE_ROLE_KEY/i.test(main), "service-role secrets must never enter the admin SPA or APK");

const escSource = main.slice(main.indexOf("const esc ="), main.indexOf("const date ="));
assert.ok(escSource.includes("'&': '&amp;'") &&
  escSource.includes("'<': '&lt;'") &&
  escSource.includes("'>': '&gt;'") &&
  escSource.includes(`'"': '&quot;'`) &&
  escSource.includes(`"'": '&#39;'`),
  "untrusted values must be escaped before entering HTML templates");

assert.ok(main.includes("supabase.rpc('get_my_admin_status')"), "admin access must be verified by a server RPC after authentication");
assert.ok(main.includes("if (!data?.enabled)") && main.includes("supabase.auth.signOut({ scope: 'local' })"),
  "non-allowlisted users must be signed out locally before the admin console is shown");

const privilegedRpcs = [
  "admin_update_report", "admin_suspend_user", "admin_unsuspend_user",
  "admin_get_platform_revenue", "admin_get_economy_user", "admin_get_economy_history",
  "admin_grant_stars", "admin_grant_gift", "admin_grant_premium", "admin_revoke_premium",
  "admin_set_gift_catalog", "admin_set_boost_catalog", "admin_deactivate_paid_post",
  "admin_review_verification_request", "admin_set_group_blocked", "admin_moderate_channel_post",
  "admin_set_user_restrictions", "admin_clear_user_restrictions", "admin_set_user_note",
  "admin_revoke_session"
];
for (const rpc of privilegedRpcs) {
  assert.ok(main.includes(rpc), `admin action must call its server-authorized RPC: ${rpc}`);
}
const directSupabaseTableWrite = /supabase\.from\([^)]*\)[^;]*?\.(?:insert|update|delete)\s*\(/s;
assert.ok(!directSupabaseTableWrite.test(main),
  "admin UI must not perform direct Supabase table writes for privileged changes; URLSearchParams.delete is not a table mutation");
assert.ok(main.includes("supabase.auth.resetPasswordForEmail") &&
  main.includes("supabase.auth.updateUser({ password })") &&
  main.includes("supabase.functions.invoke('hoviyat-password-recovery'"),
  "password recovery must use Supabase Auth or the protected one-time recovery-code function, not direct table writes");
assert.ok(main.includes("import { App } from '@capacitor/app'") &&
  main.includes("Capacitor.isNativePlatform()") &&
  main.includes("supabase.auth.exchangeCodeForSession(code)"),
  "native admin email recovery must exchange its one-time PKCE code after a verified app deep link");
assert.ok(main.includes("hoviyatadmin://auth-callback?admin-recovery=1") &&
  main.includes("callback.protocol !== 'hoviyatadmin:'") &&
  main.includes("callback.hostname !== 'auth-callback'"),
  "native recovery callback must be restricted to the exact HOVIYAT Admin scheme and host");
const adminPackage = JSON.parse(read("admin-panel/package.json"));
assert.ok(adminPackage.dependencies["@capacitor/app"], "the native admin recovery deep link requires the pinned Capacitor App plugin");
const nativeDeepLinkPatch = read("scripts/patch-admin-android-deeplink.mjs");
assert.ok(nativeDeepLinkPatch.includes('android:scheme="hoviyatadmin"') && nativeDeepLinkPatch.includes('android:host="auth-callback"'),
  "the Android manifest patch must register only the HOVIYAT Admin recovery URI");


assert.ok(main.includes("const canRevokeSessions = String(adminRole || '').trim().toLowerCase() === 'superadmin'"),
  "only superadmins may see the session logout-request action");
assert.ok(main.includes("توکن Supabase را در همان لحظه باطل نمی‌کند"),
  "the UI must disclose delayed session enforcement, not claim immediate JWT revocation");
assert.ok(main.includes("admin_revoke_session") &&
  main.includes("app_logout_on_next_session_check") === false,
  "the UI must invoke the session request RPC and must not pretend to implement token revocation");
assert.ok(readme.includes("superadmin") && readme.includes("heartbeat/foreground") &&
  readme.includes("JWT") && readme.includes("فوراً"),
  "admin documentation must describe the exact delayed session logout semantics");

const dynamicUntrustedFields = [
  "${esc(report.content_preview", "${esc(report.reason", "${esc(user.display_name",
  "${esc(user.phone)", "${esc(user.id", "${esc(group.name)", "${esc(group.owner_id)",
  "${esc(post.body", "${esc(item.message)", "${esc(current?.reason",
  "${esc(noteResult.data?.note", "${esc(row.user_agent", "${esc(JSON.stringify(details"
];
for (const field of dynamicUntrustedFields) {
  assert.ok(main.includes(field), `dynamic admin data must be escaped before HTML rendering: ${field}`);
}
assert.ok(main.includes("el.textContent = text"), "status/error notices must use textContent, not HTML parsing");

console.log("HOVIYAT admin panel security and RLS boundary audit PASS");
