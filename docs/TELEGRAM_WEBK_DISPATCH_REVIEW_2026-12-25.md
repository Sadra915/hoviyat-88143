# Telegram Web K → HOVIYAT dispatch architecture review

Review date: 2026-12-25

## Evidence and scope

The public upstream reference examined for the dispatch architecture is `morethanwords/tweb` at commit `d738cc3564703c9073ecb2dbba82802530e76e35`. This is an upstream reference snapshot; it is not claimed to be byte-identical to the user's previously supplied archive.

The previously audited supplied archive reported 58 manager objects, 973 distinct manager-method pairs across 3,827 source files, 248 files referencing `apiManagerProxy`, and 133 files with MTProto references. These figures remain the baseline from that archive and have not been re-counted against upstream master.

The current HOVIYAT repository branch contains the existing JavaScript application and Supabase client. Its tracked tree does not contain the original Web K source tree or the `src/hoviyat` adapter folder from the supplied archive. No Telegram Web K manager call is therefore claimed as migrated by this review.

## Verified manager dispatch

The upstream path is:

1. UI components get proxied manager objects from `src/lib/getProxiedManagers.ts`.
2. Each manager call is packaged as `{ name, method, args, accountNumber }` and sent through `apiManagerProxy.invoke('manager', ...)`.
3. Worker-side `AppManagersManager.start()` in `src/lib/appManagers/appManagersManager.ts` listens for the `manager` event.
4. The worker resolves the selected account's manager collection and dispatches to `callManager(managers, { name, method, args })`.
5. `callManager` selects `managers[name]` and invokes `manager[method](...args)`.

Manager instances are created in `src/lib/appManagers/createManagers.ts`. That factory includes Telegram-specific classes such as `ApiManager`, `ApiFileManager`, `NetworkerFactory`, `Authorizer`, and `DcConfigurator`, as well as UI managers such as `AppUsersManager`, `AppChatsManager`, and `AppMessagesManager`.

The Service Worker port has additional direct handlers for document parts/fetches, group-call RTMP state/parts, and push decryption. Not all of those paths use the ordinary `manager` RPC envelope.

## Safe HOVIYAT architecture

- Replacing only `apiManagerProxy` is insufficient; the worker's Telegram manager factory and direct Service Worker handlers would remain.
- HOVIYAT mode needs an alternate manager factory plus an explicit allowlisted dispatch registry at the worker boundary.
- Unknown manager names and unsupported methods must fail closed with a typed unsupported-operation error. Never fall through to Telegram `ApiManager.invokeApi`, network transport, account authorization, or Telegram storage.
- The HOVIYAT manager factory must not instantiate Telegram network/auth managers.
- Supabase UUID identity must be mapped deliberately to UI user/peer models; UUIDs must never be cast to Telegram numeric peer IDs.
- Worker Service Worker handlers need HOVIYAT-owned media/file and call implementations, or must be explicitly disabled until implemented.
- Telegram crypto-worker methods, update transport, payments/invoices, bot/inline paths, and MTProto account/session management remain unavailable unless replaced by HOVIYAT-owned services.

## Migration order

1. Identity/session: Supabase Auth, UUID map, account lifecycle, worker isolation.
2. Users/profiles/contacts: typed model conversion and RLS/RPC privacy.
3. Dialogs/chats: chat list, search, unread, open/create, archive/pin/folders, membership.
4. Messages: history paging, send/edit/delete/reply/forward/reactions/read receipts/drafts and idempotency.
5. Communities: groups/channels, roles, permissions, topics, invites and moderation.
6. Media: upload/download, thumbnails, protected URLs, progress, cancellation and offline semantics.
7. Stories, saved messages, notifications, calls, settings, gifts, Stars, Premium and Boost.
8. Release gates: no MTProto path, no hidden Telegram bootstrap, fail-closed tests, two-user UI E2E, worker/media tests, Android lifecycle tests, localization and branding review.

A manager-method pair is counted as ported only after its UI call is routed to a HOVIYAT service, data mapping and authorization are implemented, and a regression test proves that the operation works without a Telegram network path.
