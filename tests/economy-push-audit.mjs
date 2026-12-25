import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const index = read("index.html");
const app = read("js/app.js");
const stories = read("js/stories.js");
const push = read("js/push-notifications.js");
const sw = read("service-worker.js");
const admin = read("admin-panel/src/main.js");
const economyMigration = read("supabase/migrations/20261225210000_hoviyat_gifts_paid_posts_boosts.sql");
const pushMigration = read("supabase/migrations/20261225214000_hoviyat_web_push.sql");
const accountingMigration = read("supabase/migrations/20261225216000_hoviyat_commerce_accounting_access_fixes.sql");
const refundMigration = read("supabase/migrations/20261225220000_hoviyat_paid_post_refunds.sql");
const pushHardeningMigration = read("supabase/migrations/20261225219000_hoviyat_push_endpoint_and_private_channel_rls.sql");
const pushHardeningMigration = read("supabase/migrations/20261225219000_hoviyat_push_endpoint_and_private_channel_rls.sql");

const check = (condition, message) => assert.ok(condition, message);

// Brand and active runtime must never load Telegram/MTProto networking.
check(index.includes('src="./js/push-notifications.js"'), "Push client must be loaded by the active app.");
check(index.includes("امنیت تأمین‌شده توسط تدافع سایبری هویت"), "HOVIYAT security credit is missing.");
for (const [file, source] of [["index.html", index], ["js/app.js", app], ["js/stories.js", stories], ["js/push-notifications.js", push]]) {
  const hasLegacyEndpoint = /apiManagerProxy|MTProto/i.test(source)
    || ["https://telegram.org","http://telegram.org","www.telegram.org","https://t.me/","http://t.me/","www.t.me/"].some(value => source.toLowerCase().includes(value));
  check(!hasLegacyEndpoint, `Unsafe legacy Telegram network reference in active file: ${file}`);
}

// Member economy UI calls server-authoritative APIs only.
for (const rpc of [
  "get_my_economy", "send_hoviyat_gift", "boost_hoviyat_target",
  "create_hoviyat_paid_post", "unlock_hoviyat_paid_post",
  "get_hoviyat_paid_post_content", "get_hoviyat_target_boost_status"
]) check(app.includes(rpc), `Member economy RPC missing: ${rpc}`);

for (const rpc of [
  "admin_grant_stars", "admin_grant_premium", "admin_revoke_premium",
  "admin_grant_gift", "admin_set_gift_catalog", "admin_set_boost_catalog",
  "admin_deactivate_paid_post", "admin_get_platform_revenue",
  "admin_get_economy_history"
]) check(admin.includes(rpc), `Admin economy RPC missing: ${rpc}`);
check(admin.includes("paid_post_sales"), "Admin account history omits creator sales.");

// Background Push uses authenticated server registration, never exposes private VAPID material.
check(push.includes("save_hoviyat_push_subscription"), "Push subscription is not saved server-side.");
check(push.includes("get_hoviyat_push_public_key"), "Push public key RPC is missing.");
check(!push.includes("vapidPrivateKey") && !push.includes("webhookToken"), "Private Push credentials leaked into browser code.");
check(sw.includes('addEventListener("push"'), "Service Worker push handler missing.");
check(sw.includes('addEventListener("notificationclick"'), "Service Worker notification click handler missing.");
check(sw.includes("hoviyat-economy-push-v2"), "Service Worker cache was not refreshed.");
check(app.includes('n_economy'), "Economy notification category is not user-configurable.");
check(app.includes('timezone:Intl.DateTimeFormat().resolvedOptions().timeZone'), "Quiet-hours timezone is not saved.");
check(stories.includes("notification_preferences?.[category] === false"), "Foreground notification category preferences are not enforced.");
check(stories.includes("paid_post_refund"), "Paid-post refunds are not displayed in notifications.");
check(accountingMigration.includes("get_hoviyat_target_boost_status"), "Boost target status RPC missing.");
check(accountingMigration.includes("v_share := floor"), "Paid-post creator share calculation missing.");
check(refundMigration.includes("paid_post_refunds"), "Paid-post refund ledger missing.");
check(refundMigration.includes("refund_stars"), "Paid-post refund amount missing.");
check(refundMigration.includes("'refund'"), "Paid-post refunds are not recorded in the Star ledger.");
check(refundMigration.includes("'paid_post_refund'"), "Paid-post refund notification missing.");
check(refundMigration.includes("net_platform_stars"), "Net platform revenue does not account for refunds.");
check(pushHardeningMigration.includes("fcm.googleapis.com"), "Push endpoint host allowlist missing.");
check(pushHardeningMigration.includes("push.services.mozilla.com"), "Mozilla Push endpoint allowlist missing.");

// Commerce must remain server-guarded and paid content must be access checked.
for (const token of ["hoviyat_platform_revenue", "platform_share", "creator_share"]) {
  check(accountingMigration.includes(token), `Commerce accounting/security fix missing: ${token}`);
}
check(economyMigration.includes("get_hoviyat_paid_post_content"), "Paid content access RPC is missing.");
check(economyMigration.includes("enable row level security"), "Commerce RLS is missing.");
check(economyMigration.includes("admin_set_gift_catalog"), "Admin gift catalogue RPC is missing.");
check(pushMigration.includes("service_role"), "Push Vault configuration is not service-role protected.");
check(pushMigration.includes("hoviyat_notifications_background_push"), "Database Push dispatch trigger missing.");

console.log("HOVIYAT ECONOMY/PUSH STATIC AUDIT PASS");
