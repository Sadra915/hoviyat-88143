# HOVIYAT Release Candidate — 2026-12-25

## What is implemented in this candidate

### Account economy and administrator controls
- Stars wallets and immutable transaction ledger.
- Admin-issued Stars, Premium and Premium Plus grants, renewals and revocations.
- Gift catalogue managed by enabled `admin` / `superadmin` roles, admin-issued gifts and member-to-member gifts purchased with Stars.
- Paid channel posts: only channel owners/admins can publish; previews are visible according to channel access; paid body is not directly readable from the table; unlocking is charged by server RPC.
- Paid-post purchase split: 80% creator share and 20% platform share.
- Group/channel Boost catalogue, purchase and sequential extension of active periods.
- Platform gross / platform share / creator share reporting.
- Paid-post deactivation refunds every buyer's full Stars purchase in the same DB transaction. Refunds are immutable ledger entries and counted against net platform revenue; the platform absorbs the refund cost rather than debiting creator balances.
- Per-account admin history includes Stars, Premium, gifts, paid-post purchases/sales and Boosts.
- Admin can deactivate paid posts; all prior buyers receive a full Stars refund in an atomic transaction, a refund ledger entry and a notification. Refunds reduce net platform revenue; the platform absorbs the refund amount rather than debiting creator wallets.
- Direct authenticated client INSERT/UPDATE/DELETE on economy tables is not granted. Server RPCs own mutations and enforce admin/ownership/access checks.
- No external payment processor or Telegram payment action is used; Stars/Premium distribution is an internal HOVIYAT economy.

### Notifications and browser Push
- DB triggers create private/group message notifications and story view/reply/reaction notifications.
- User category preferences and quiet-hours are applied to foreground and background delivery.
- Realtime notification center refreshes unread badge and notification list; message alerts can open the corresponding conversation.
- Edge Function `hoviyat-push` is active. The database dispatches new notification IDs through `pg_net`; the function checks a Vault-backed webhook token, loads user preferences and subscriptions, signs Web Push with a VAPID key stored in Vault, and removes expired subscriptions.
- Push subscriptions are account-bound and endpoint hosts are restricted to recognized browser push gateways; arbitrary HTTPS endpoints are rejected.
- The Service Worker handles background Web Push and notification-click navigation.
- A server-to-server smoke request with a valid secret and a deliberately nonexistent notification ID returned the expected `NOTIFICATION_NOT_FOUND` 404. This verified the network queue, Edge Function, Vault configuration access and webhook authentication without sending a real user notification.
- A real browser/PWA subscription and device delivery has not yet been end-to-end tested.
- VAPID public/private pair was regenerated as a valid P-256 key pair, independently derived and compared; private material and webhook token remain in Vault only.
- Final Vault-backed Edge Function smoke test through pg_net returned HTTP 404 `NOTIFICATION_NOT_FOUND` for a deliberately nonexistent notification id; this proves configuration retrieval and token authentication, not real device delivery.
- Economy notifications have a distinct user preference and quiet-hours use the stored IANA time zone.
- Endpoint allowlist was directly exercised in SQL: FCM and Mozilla push endpoints passed; an arbitrary `evil.example` endpoint failed.
- The APK explicitly reports that native push requires Firebase Cloud Messaging; browser/PWA Web Push is a separate path. No Firebase `google-services.json` or service-account credentials were present in the supplied project.

### Branding and licensing
- Active HOVIYAT interface uses HOVIYAT name, logo/icon assets and orange identity.
- Security credit displayed: «امنیت تأمین‌شده توسط تدافع سایبری هویت».
- The internal link-impersonation detector continues to recognise Telegram as a third-party brand to flag impersonation. GPL and third-party authorship notices are not replaced with HOVIYAT authorship.
- Full multilingual localisation audit remains outstanding.

## Applied Supabase migrations
- `20261225190000_hoviyat_admin_economy_notifications.sql`
- `20261225195000_hoviyat_admin_economy_history.sql`
- `20261225200000_hoviyat_story_notification_preferences.sql`
- `20261225201000_hoviyat_notification_event_types.sql`
- `20261225210000_hoviyat_gifts_paid_posts_boosts.sql`
- `20261225211000_hoviyat_commerce_notifications_history.sql`
- `20261225212000_hoviyat_economy_rls_hardening.sql`
- `20261225213000_hoviyat_economy_notification_preferences.sql`
- `20261225214000_hoviyat_web_push.sql`
- `20261225215000_hoviyat_push_trigger_security.sql`
- `20261225216000_hoviyat_commerce_accounting_access_fixes.sql`
- `20261225217000_hoviyat_admin_commerce_history.sql`
- `20261225218000_hoviyat_paid_post_moderation_fix.sql`
- `20261225219000_hoviyat_push_endpoint_and_private_channel_rls.sql`
- `20261225220000_hoviyat_paid_post_refunds.sql`
- `20261225221000_hoviyat_paid_post_refund_push_category.sql`

These migrations have been applied to the linked HOVIYAT Supabase project.

## Verification so far
- Confirmed RLS is enabled on all economy and Push tables. Authenticated users have no direct mutation grants on these tables; paid content body has no direct client SELECT grant.
- Confirmed server-only Vault RPC is executable by `service_role` only; no `anon` or `authenticated` execution.
- Negative authorization tests passed for a non-admin attempting Stars issuance, gift/Boost catalogue updates, gift grants, paid-post moderation and platform revenue access.
- Negative Push endpoint test passed: arbitrary `https://evil.example` endpoint was rejected by the server.
- Confirmed notification type constraint, message/story/economy triggers and Supabase Realtime publication.
- Browser Push server-path smoke test reached the Edge Function and got the expected 404 for a nonexistent notification ID after webhook authentication.
- GitHub Actions run `51825096301`: messenger static audit, navigation/story/economy/Push checks, JavaScript syntax checks, web asset build, Capacitor sync and Android debug APK succeeded.
- GitHub Actions run `51825028264`: admin web build and Android debug APK succeeded.
- Final APK artifacts: messenger `17863472496`, admin `17863408581`. Both archives passed `unzip -t`; APK files were identified as Android packages. SHA-256 — Messenger: `f35f552b96d84390d856844773c0233f7be0b35c706caadd22b5337403c6ea76`; Admin: `bd95777500d54ccea1d0aad4eeb14dab954710cc9b9845e1e44dca1ce6b072f1`.
- Messenger APK inspection confirmed `js/push-notifications.js`, Service Worker push handlers, `send_hoviyat_gift`, `get_hoviyat_target_boost_status`, `n_economy`, and `paid_post_refund` are in the packaged web assets. Browser bundle contains no VAPID private key or webhook token.
- No live customer Stars, gift, paid-post purchase or Premium grant was performed during QA. A full purchase → 80/20 split → moderator deactivation → full buyer refund scenario was executed inside one transaction using throwaway auth users, then rolled back; post-rollback checks confirmed zero test users, channels or refunds remained. No real enabled admin + second-user device E2E test has been completed.

## Major release blockers

### Telegram Web K interface port
- The active messenger in this candidate is still the existing HOVIYAT JavaScript client, not the original Telegram Web K UI.
- The supplied source audit found 58 manager objects and 973 distinct manager-method pairs across 3,827 TypeScript/JavaScript source files. The largest contracts include messages, chats, users, profiles, stories, wallet, calls, reactions and payments.
- 248 source files reference `apiManagerProxy`; 133 include MTProto-related references.
- The supplied ZIP's `src/hoviyat` adapter modules pass their standalone checks, but the original Telegram UI does not import the HOVIYAT adapter and manager dispatch is still Telegram/MTProto-based.
- The original Telegram entry is therefore not activated. Activating it without replacing the worker manager bootstrap, authentication, account/storage/update managers and all network methods would leak Telegram account/network dependencies and break session isolation.
- Adapter-module presence is not full UI parity. A full production port remains a separate, unfinished engineering milestone.

### Remaining infrastructure and release work
- Native Android push requires a Firebase project, Android `google-services.json` and server-side FCM credentials. These are not present in the supplied project.
- Production Android signing requires the user's release keystore and protected CI secrets. Current APKs are debug-signed test builds.
- Real device QA with at least one enabled admin, two normal accounts and browser/PWA Push subscription is still required.
- Full translation review across every language is still pending.
- Repository remains private and changes remain in Draft PR #1; no public-release or main-branch merge is implied.

## Source and licensing
The upstream Telegram Web K license and attribution notices are retained where required. User-facing HOVIYAT branding is separate from third-party source authorship.
