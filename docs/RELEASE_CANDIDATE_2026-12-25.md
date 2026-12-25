# HOVIYAT Release Candidate — 2026-12-25

## What is included in this branch

### HOVIYAT account economy
- Administrator-issued Stars are stored in `hoviyat_star_wallets`.
- Every Stars grant is recorded in `hoviyat_star_ledger` with an idempotency key, actor, reason, and post-operation balance.
- Administrator-managed Premium and Premium Plus entitlements are stored in `hoviyat_user_entitlements`.
- Grant and revoke events are recorded in `hoviyat_entitlement_events`.
- Only enabled `admin` and `superadmin` accounts can use the economy RPCs. Moderators and regular users cannot issue Stars or Premium.
- Authenticated clients can only read their own account economy data; direct client inserts/updates/deletes are not granted.
- The admin panel can search users, grant Stars, grant/revoke Premium, and inspect transaction history.
- No external payment processor or Telegram payment action is used. This is administrator-managed distribution, not self-service purchasing.

### Notifications
- Private and group message inserts create notification records for the other members, without copying message content into notification metadata.
- Story view/reply/reaction notifications honor the corresponding preference categories.
- The in-app notification center listens to Supabase Realtime and refreshes the unread badge and list.
- Foreground notices respect the global preference and configured quiet-hours window. Important account-economy notices remain visible.
- Background Web Push / FCM delivery is not implemented in this candidate.

### Branding
- The active messenger entry continues to use the HOVIYAT name, icon assets, and visual identity.
- The requested credit line is displayed: «امنیت تأمین‌شده توسط تدافع سایبری هویت».
- Internal anti-phishing detection still recognises Telegram as a third-party brand so impersonation links can be flagged. GPL/source notices and upstream attribution are not rewritten as HOVIYAT authorship.

## Applied Supabase migrations
- `20261225190000_hoviyat_admin_economy_notifications.sql`
- `20261225195000_hoviyat_admin_economy_history.sql`
- `20261225200000_hoviyat_story_notification_preferences.sql`
- `20261225201000_hoviyat_notification_event_types.sql`

These migrations have been applied to the linked HOVIYAT Supabase project.

## Verification so far
- Confirmed all four economy tables exist with RLS enabled.
- Confirmed authenticated role has SELECT only and no direct INSERT/UPDATE grants on the economy tables.
- Confirmed Stars/Premium RPCs are executable by authenticated sessions but perform server-side admin/superadmin checks.
- Ran an authorization-negative test: a non-admin JWT could not issue Stars.
- Confirmed the self-service economy RPC returns the expected zero/default state for a new account.
- Confirmed message notification triggers, immutable audit triggers, and Realtime publication membership for `notifications`.
- Admin web build and Android debug APK build succeeded in GitHub Actions run 51817038069.
- Messenger static regression checks, web asset build, Capacitor sync, and Android debug build succeeded in GitHub Actions run 51817081259 for the earlier notification iteration. A final build including the account economy view, quiet-hours controls, and foreground notification alerts is being verified in GitHub Actions.

## Release blockers / not yet complete
- The current active messenger is the existing HOVIYAT JavaScript client. The supplied Telegram Web K archive's original manager stack has not been fully ported to the HOVIYAT adapter; the legacy MTProto client must not be activated.
- The current app does not yet expose every Telegram monetization concept (for example paid posts, gifts, or boosts). The backend entitlement system currently covers administrator-issued Stars and Premium / Premium Plus only.
- End-to-end testing with a real enabled HOVIYAT admin account and a second real user has not been performed. No live Stars or Premium were granted during QA.
- Native background push delivery is not wired.
- Current UI localization is primarily Persian; a full multi-language UI audit is pending.
- APKs from CI are debug-signed test builds, not a Play Store production-signed release. Production signing needs the project's release keystore and secrets.
- The repository remains private in this candidate branch. This branch is not a public release or a claim of production readiness.

## Source and licensing
The upstream Telegram Web K license and attribution notices are retained where required. User-facing HOVIYAT branding is separate from third-party source authorship.
