# Telegram Web K → HOVIYAT: verified manager-dispatch review

Review date: 2026-12-25

## Source identity and limits

The public upstream reference used for this architectural review is `morethanwords/tweb` at commit `d738cc3564703c9073ecb2dbba82802530e76e35`. This is a reference snapshot only. It is not asserted to be byte-identical to the user's supplied 2026-12-11 archive.

The original supplied archive audit remains the source of the baseline migration count: 58 manager objects and 973 distinct manager-method pairs across 3,827 source files. Those numbers have not been re-counted against this upstream commit and are not changed by this review.

The current HOVIYAT GitHub branch contains the existing JavaScript application and its Supabase client. Its tracked tree does not contain the original Telegram Web K source tree or the custom `src/hoviyat` adapter folder from the supplied archive. Therefore this review does not claim that any Telegram Web K manager call has been migrated.

## Verified dispatch path

The public upstream source shows that `apiManagerProxy` is a worker/message-port transport and state-mirror coordinator. It is not, by itself, the full application backend or the manager registry.

The normal method call path is:

1. UI code receives proxied manager objects from `src/lib/getProxiedManagers.ts`.
2. Each manager method call is packaged as `{ name, method, args, accountNumber }` and sent using `apiManagerProxy.invoke('manager', ...)`.
3. The worker-side `AppManagersManager.start()` in `src/lib/appManagers/appManagersManager.ts` listens for the `manager` event.
4. The worker resolves the selected account's managers and dispatches the method through `callManager(managers, { name, method, args })`.
5. `callManager` selects `managers[name]` and invokes `manager[method](...args)`.

Manager instances are created in `src/lib/appManagers/createManagers.ts`. The current factory constructs many Telegram-specific classes, including `ApiManager`, `ApiFileManager`, `NetworkerFactory`, `Authorizer`, and `DcConfigurator`, as well as UI-facing managers such as `AppUsersManager`, `AppChatsManager`, and `AppMessagesManager`.

A separate Service Worker message-port path in `AppManagersManager.onServiceWorkerPort()` handles document parts, document fetches, group-call RTMP state/parts, and push decryption. Those calls do not all pass through the normal `manager` RPC envelope.

## Consequences for a safe HOVIYAT port

- Replacing or monkey-patching only `apiManagerProxy` is insufficient. It would leave the worker's Telegram manager factory and direct service-worker handlers intact.
- A HOVIYAT mode needs an alternate manager factory and an explicit allowlisted dispatch registry at the worker boundary.
- Unknown manager names and unsupported methods must reject with a typed unsupported-operation error. They must never fall through to Telegram `ApiManager.invokeApi`, network transport, account authorization, or Telegram storage.
- The HOVIYAT manager factory must not instantiate Telegram network/auth managers in HOVIYAT mode.
- Supabase UUID identity must be mapped deliberately to the UI's peer/user identifier representation. A UUID must not be cast to a Telegram numeric peer id.
- The worker's Service Worker message-port handlers need their own HOVIYAT implementations for media/file transfer and calls, or must be disabled explicitly until implemented.
- Telegram crypto-worker methods, Telegram update transport, Telegram payments/invoices, bot/inline paths, and MTProto account/session management must remain unavailable in HOVIYAT mode unless replaced by HOVIYAT-owned services.

## Migration order and acceptance criteria

1. **Identity/session boundary:** Supabase Auth session, UUID identity map, sign-in/sign-out, account lifecycle, and per-account worker isolation.
2. **User/profile/contact managers:** explicit typed converters between HOVIYAT profile rows and the UI-facing user/peer models; profile privacy enforced by RLS and RPCs.
3. **Dialogs/chats:** chat list, search, unread state, open/create, archive/pin/folders, membership checks.
4. **Messages:** history paging, send/edit/delete/reply/forward/reactions/read receipts/drafts, optimistic UI reconciliation and idempotency.
5. **Communities:** groups/channels, members, roles, permissions, topics, invites and moderation.
6. **Media:** upload/download, thumbnails, protected URLs, progress, cancellation and offline cache semantics.
7. **Additional features:** stories, saved messages, notifications, calls, settings, gifts, Stars, Premium and Boost.
8. **Release gates:** no active MTProto/API manager path, no hidden Telegram account bootstrap, unknown-method fail-closed tests, two-user UI E2E, worker/service-worker media tests, Android lifecycle tests, and localization/branding review.

A manager-method pair is only counted as migrated after the corresponding UI call is routed to a HOVIYAT service, its data mapping and authorization are implemented, and a regression test proves the operation works without a Telegram network path.
