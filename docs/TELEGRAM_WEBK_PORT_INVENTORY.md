# Telegram Web K → HOVIYAT adapter port inventory

Audit source: supplied archive `HOVIYAT_FINAL_IMPLEMENTATION_SOURCE_2026-12-11.zip`, extracted project `telegram-web-k`.

## Measured contract surface

| Metric | Audit result |
|---|---:|
| JavaScript / TypeScript source files under `src` | 3,827 |
| Manager objects referenced by the client | 58 |
| Unique manager-method pairs referenced by UI code | 973 |
| Files importing/referencing `apiManagerProxy` | 248 |
| Files containing MTProto-related references | 133 |
| Adapter files in `src/hoviyat` | 15 |

The largest manager contracts include:

| Manager | Distinct methods | UI files referencing it |
|---|---:|---:|
| `appMessagesManager` | 145 | 111 |
| `appChatsManager` | 65 | 85 |
| `appUsersManager` | 57 | 93 |
| `appProfileManager` | 47 | 76 |
| `appStoriesManager` | 44 | 22 |
| `appWalletManager` | 42 | 26 |
| `appGroupCallsManager` | 33 | 29 |
| `appPeersManager` | 33 | 72 |
| `appStickersManager` | 33 | 34 |
| `appGiftsManager` | 29 | 19 |
| `appReactionsManager` | 28 | 23 |
| `appPaymentsManager` | 26 | 14 |
| `dialogsStorage` | 26 | 42 |

These are method contracts, not merely labels. Screens call them throughout message rendering, media handling, authentication, drafts, reactions, topic navigation, calls, wallets, stickers, payments, business tools, and background updates.

## Existing HOVIYAT adapter modules

The supplied source includes modules for:
- Supabase client and Auth/session
- users, profiles and contacts
- private messaging and communities
- media and storage
- identity mapping (UUID-first)
- settings, privacy and organizer
- stories, topics and moderation
- notifications and presence

The adapter APIs are a useful service layer, but they are not drop-in implementations of all 973 manager-method pairs.

## Why the original UI must remain inactive until the port is real

Telegram Web K bootstraps:
- `src/index.ts` and `apiManagerProxy`
- worker manager bootstrap and per-account manager proxies
- Telegram auth/account controller and Telegram session state
- MTProto API manager, update transport, peer/message caches and storage
- multiple worker-side crypto/media/network paths

The default archive entry deliberately loads `src/hoviyat/standalone.ts`, while the original Telegram Web K UI is parked in an inert template. The standalone verification passed and confirmed that its active import graph excludes MTProto and `apiManagerProxy`. The separate port audit reports: `Telegram UI imports Hoviyat adapter: NOT CONNECTED`.

Activating `src/index.ts` today would not be a HOVIYAT port. It would boot the original Telegram manager stack and expose Telegram account/network dependencies. Renaming text or swapping logos does not fix those dependencies.

## Required port gates

1. **Identity / Auth:** replace phone/code/Telegram login, account controller, session persistence, peer IDs and sign-in state with Supabase Auth + HOVIYAT UUID identity.
2. **Manager dispatch:** introduce a HOVIYAT manager registry in the main-worker dispatch path. Every supported call must be mapped to an RLS-protected table or a server RPC; unsupported manager methods must fail closed rather than fall through to Telegram.
3. **Storage and updates:** replace Telegram IndexedDB/cache, update-difference, sync and multi-tab assumptions with HOVIYAT storage, Realtime and offline semantics.
4. **Messaging and communities:** map dialogs, messages, channels, groups, topics, reactions, pins, drafts, files and search to HOVIYAT contracts and test every UI action.
5. **Media and crypto:** replace file uploads/downloads, thumbnails, voice/video processing and all Telegram crypto/worker operations with HOVIYAT-owned services. Secret chats require a separately audited cryptographic protocol, not a superficial adapter.
6. **Calls:** implement and test WebRTC signaling, TURN/STUN, call permissions, reconnect, group call state and native lifecycle.
7. **Monetization:** route Stars, gifts, paid content, Premium and Boost through HOVIYAT server RPCs; disable any unsupported Telegram invoice/bot payment path.
8. **Localization / brand:** audit every locale used by the mounted UI, while retaining GPL and upstream attribution.
9. **Release QA:** run full UI E2E tests against two accounts, storage, media, group/channel permissions, notifications, reconnect, mobile viewport and Android lifecycle.

## Current release boundary

The current HOVIYAT messenger build in this branch remains the existing HOVIYAT JavaScript client with its own UI. It has the HOVIYAT-managed economy and browser/PWA Push work described in `RELEASE_CANDIDATE_2026-12-25.md`, but it is not the original Telegram Web K UI. No claim of full Telegram Web K parity or complete manager migration is made.

The lockfile audit also remains blocked: the archive pins `pnpm@11.16.0`, which was unavailable in the local execution environment and could not be fetched because the package registry was unreachable. The source branch needs lockfile regeneration and CI build with that pinned package manager before the original UI can be evaluated as an integration candidate.
