# Telegram Web K source inventory — 2026-12-25

## Reproducible source

- Upstream repository: `TelegramOrg/Telegram-web-k`
- Pinned source commit: `9d427e76a688569596e495ab43873bf05513c45e`
- License: GPL-3.0-only (the upstream `LICENSE` file is fetched and checked by the source script).
- Source fetch: `scripts/fetch-telegram-web-k.sh`
- Inventory script: `scripts/audit-telegram-web-k.mjs`
- CI run: [HOVIYAT Telegram Web K Source Audit #3](https://github.com/Sadra915/hoviyat-88143/actions/runs/51837163730)
- Artifact: `hoviyat-telegram-webk-source-audit`

## Current upstream measurements

| Measure | Result |
|---|---:|
| TypeScript / JavaScript source files under `src` | 4,358 |
| Manager objects constructed by `createManagers.ts` | 62 |
| Distinct UI-referenced manager-method pairs detected | 962 |
| Files referencing `apiManagerProxy` | 321 |
| Files containing MTProto/API transport markers | 216 |
| Files containing matched UI manager references | 526 |

The pair count is a static inventory, not a count of migrated methods. The detection is based on manager references in the current upstream tree; dynamic method access and indirect calls may not be represented.

## Highest-priority UI manager surfaces

| Manager | Referenced methods |
|---|---:|
| `appMessagesManager` | 145 |
| `appChatsManager` | 65 |
| `appUsersManager` | 57 |
| `appProfileManager` | 47 |
| `appStoriesManager` | 44 |
| `appPeersManager` | 33 |
| `appStickersManager` | 33 |
| `appGiftsManager` | 29 |
| `appReactionsManager` | 28 |
| `appPaymentsManager` | 26 |
| `dialogsStorage` | 26 |

## Difference from the earlier supplied ZIP audit

The original 2026-12-11 supplied archive was reported as 58 manager objects and 973 method pairs. The current pinned upstream checkout reports 62 manager objects and 962 regex-detected UI references. These are different source snapshots and different inventory conditions. Do not combine the counts or calculate a completion percentage across them. The 973-pair archive count remains a historical baseline until that exact archive is re-audited with the same script.

## Port status

- HOVIYAT Supabase backend: existing HOVIYAT auth, profile, private chat/message, groups, channels, media, notifications and economy services remain the backend system of record.
- Web K UI/source fetch: automated and reproducible.
- Manager-method pairs actually routed to Supabase and verified without a Telegram transport: **0 / 962** on this current upstream inventory.
- MTProto/Telegram worker boot: not activated in HOVIYAT mode.
- Full original UI runtime on Supabase: not yet release-ready.

## Required acceptance criteria for each migrated pair

A pair is marked migrated only after:
1. UI proxy dispatches the method to an explicit HOVIYAT service contract.
2. Identity mapping uses Supabase UUIDs plus a stable HOVIYAT peer/message ID map; no UUID-to-number truncation or hashing.
3. Database access is RLS/RPC-authorized and scoped to the current user.
4. Results are converted to the UI's expected model without exposing Telegram access hashes or Telegram credentials.
5. Tests verify success, unauthorized access, unsupported methods and network isolation.
6. No fallback to Telegram `ApiManager.invokeApi`, worker MTProto or Telegram storage is possible in HOVIYAT mode.
