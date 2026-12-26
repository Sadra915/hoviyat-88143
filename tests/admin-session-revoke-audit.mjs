import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root=process.cwd();
const security=fs.readFileSync(path.join(root,"js/security.js"),"utf8");
const admin=fs.readFileSync(path.join(root,"admin-panel/src/main.js"),"utf8");
const migration=fs.readFileSync(path.join(root,"supabase/migrations/20261226143248_hoviyat_admin_revoke_app_session_request.sql"),"utf8");
const touchMigration=fs.readFileSync(path.join(root,"supabase/migrations/20261226143602_hoviyat_touch_my_app_session.sql"),"utf8");

assert.ok(security.includes("startCurrentSessionWatcher"),"device session watcher must be available");
assert.ok(security.includes("visibilitychange"),"session status must be checked when app returns to foreground");
assert.ok(security.includes("setInterval"),"session status must be rechecked while app remains active");
assert.ok(security.includes('supabase.rpc("touch_my_session"'),"session heartbeat must validate and refresh the device record server-side");
assert.ok(touchMigration.includes("and revoked_at is null"),"revoked device sessions must fail the next server-side validation");
assert.ok(touchMigration.includes("set last_active_at=now()"),"session last-active time must stay current");
assert.ok(security.includes("supabase.auth.signOut({ scope: \"local\" })"),"revoked device must only sign out the local session");
assert.ok(migration.includes("a.role='superadmin'"),"only superadmins may request device logout");
assert.ok(migration.includes("update public.user_sessions")&&migration.includes("set revoked_at=now()"),"session revocation must be marked server-side");
assert.ok(migration.includes("public.admin_action_log"),"session logout requests must be auditable");
assert.ok(migration.includes("app_logout_on_next_session_check"),"server response must describe its real delayed effect");
assert.ok(admin.includes("admin_revoke_session"),"security panel must call the admin RPC");
assert.ok(admin.includes("توکن Supabase را در همان لحظه باطل نمی‌کند"),"admin panel must disclose that JWT revocation is not immediate");
console.log("ADMIN-SESSION-REVOKE AUDIT PASS");
