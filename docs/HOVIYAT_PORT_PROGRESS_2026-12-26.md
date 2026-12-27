# HOVIYAT — Port & Release Progress (2026-12-26)

## Branch and scope

- Repository: \`Sadra915/hoviyat-88143\` (private)
- Working branch: \`hoviyat-economy-notifications\`
- The original Web K UI is fetched at the pinned upstream commit \`9d427e76a688569596e495ab43873bf05513c45e\` and transformed by \`scripts/patch-telegram-web-k.mjs\`.
- Supabase is the independent HOVIYAT backend. The Web K HOVIYAT mode disables Telegram worker/MTProto bootstrap and routes only explicitly listed manager methods to the HOVIYAT bridge.

## Exact measurement boundaries

The previously supplied full source inventory measured 58 manager objects and 973 distinct manager-method pairs consumed by the UI. That count is the baseline from the 2025-12-25 audit, not a fresh AST scan of every current upstream call site.

The current adapter has these separate measurements:

| Measure | Count | Meaning |
|---|---:|---|
| Manager-method names listed in the current HOVIYAT dispatch allowlist | 118 | Names recognized by the adapter; this is not proof every behavior is implemented |
| HOVIYAT adapter manager-method pairs directly exercised by unit tests | 32 | Direct unit coverage across the five adapter test suites |
| Adapter unit tests | 26 | 5 Vitest files |
| Original UI manager-method contracts proven end-to-end through a real UI call path | 0 | No full UI/browser/device E2E has yet established this |
| Original UI manager-method contracts fully ported and accepted against the 973 baseline | 0 / 973 | Conservative release metric; static dispatch and adapter unit tests do not count as complete UI-port E2E |

The 32 directly exercised adapter method pairs are counted separately from the 26 test cases: a test case may exercise more than one method, and a tested repository method does not automatically establish the exact upstream UI contract.

## Unit-test suites

The current Web K CI runs:

| Suite | Test cases |
|---|---:|
| \`usersManager.test.ts\` | 5 |
| \`messagesManager.test.ts\` | 8 |
| \`dialogsManager.test.ts\` | 3 |
| \`filtersManager.test.ts\` | 4 |
| \`notificationsManager.test.ts\` | 6 |
| **Total** | **26** |

The 26 tests passed in Web K APK build #63 before the generated locale TypeScript syntax error stopped the later typecheck. The current locale generation fix is being revalidated by build #65; no result is assumed until CI reports it.

## Identity and phone privacy changes

- Root HOVIYAT and the original Web K auth gate now use phone + password for new signups; no guest/anonymous account creation and no OTP flow were added.
- Legacy email + password login is retained for existing accounts.
- Supabase Auth UUID remains the stable account key; the phone number is only an identifier, not proof of ownership.
- Supabase Auth must have Phone provider enabled and Phone Confirmations disabled for password-only phone signup to create an immediate session. The app does not fake success if confirmation remains enabled. Dashboard Auth settings were not changed or independently verified through the available project tools.
- Phone numbers were removed from the public profile value path and moved to \`private.hoviyat_user_phones\`. This table has RLS enabled and no direct grants to \`anon\` or \`authenticated\`.
- Public \`profiles.phone\` compatibility column is blank for the 25 existing profiles checked after migration.
- Phone discoverability is opt-in and defaults off. Matching only finds users who enabled it.
- Admin phone search is routed through \`admin_search_profiles_by_phone\`, which checks the server-side admin role.
- A transaction-based database test covered: default-off behavior, no match while disabled, opted-in match, duplicate number rejection, no direct private-table select grant and non-admin search denial. Test-only users were rolled back; a follow-up check showed zero remaining QA users.
- The contact match RPC processes phone numbers transiently and stores only matched HOVIYAT contacts, not the uploaded raw numbers. This still sends the phonebook numbers to Supabase for matching; a privacy-preserving keyed-HMAC Edge Function is a possible further hardening step.

## Android contacts changes

- A Capacitor native plugin \`HoviyatContacts\` reads the Android Contacts Provider after runtime \`READ_CONTACTS\` consent.
- The plugin is registered only in the original Web K Android build; the separate legacy client APK no longer requests an unused contacts permission.
- Contacts sync is explicit: merely opening the Contacts tab no longer invokes the native contacts provider.
- The Contacts header receives a sync action; it invokes the HOVIYAT user-manager method and refreshes the list on completion.
- A settings control lets the user opt into phone-number discoverability.
- Web K build #73 successfully compiled the native HoviyatContacts plugin, its Android permission declaration, the explicit sync action, and the settings privacy toggle. Runtime permission prompting and actual sync/list refresh on a physical Android device are still untested.

## Android UI and branding

- Web K patch removes the fixed handheld 8px vertical gutter and measures Android visual viewport resize events.
- HOVIYAT name/logo and ad removal are applied to the generated source. Required copyright/license notices remain.
- The supplied screenshot is a Telegram channel screen, not an HOVIYAT APK capture; it illustrates the desired top/bottom viewport problem but does not establish a reproducible HOVIYAT device bug.
- Real-device testing on Android 16 / Redmi Note 14 Pro+ is not yet recorded.

## Known release blockers

1. **Full Web K UI port:** 973 UI Manager method contracts remain unverified end-to-end. Many methods outside the current slice are unsupported or deliberately reject.
2. **Auth dashboard settings:** Phone provider enabled and Phone Confirmations disabled are not confirmed. No claim is made that password-only phone signup is active until this is checked in Supabase Auth settings.
3. **Device contacts:** Current explicit sync permission flow still needs real Android runtime test; unregistered phone contacts do not yet have a complete invite workflow.
4. **Native Push:** Browser/PWA Web Push exists; FCM native push has not been verified on a real device and remains blocked on Firebase configuration/credentials.
5. **Secret Chat:** no audited Signal/libsignal implementation and two-device crypto QA; keep disabled.
6. **Production signing:** current APKs are Debug-signed. An owner-controlled release keystore/password and GitHub Secrets are still required.
7. **Full E2E:** no complete two-real-account/device workflow covering media, groups, channels, notifications, economy and recovery has passed.
8. **Security lint:** Supabase reports leaked-password protection disabled and generic warnings for 95 exposed SECURITY DEFINER RPCs. Those warnings need function-by-function authorization review; the count alone does not mean all are exploitable, but the audit is not clean.

## Latest verified Web K Android artifact

- Workflow: **HOVIYAT Original Web K Android APK #73**
- Run ID: `51979089325`
- Artifact ID: `17923489282`
- Artifact size: `37,440,684` bytes (compressed workflow ZIP)
- APK copied and verified in the working container: `HOVIYAT_WebK_latest_debug.apk`
- APK size: `38,003,740` bytes
- SHA-256: `84a1d355e09b884c1912b13bc5bee352a63244cd75bf0caebddb9ed71e613d35`
- `unzip -t`: PASS
- Android package detection: PASS
- CI `apksigner verify --verbose`: PASS (debug signer)
- Compiled HOVIYAT Contacts plugin / READ_CONTACTS permission: present
- Adaptive, monochrome and legacy vector HOVIYAT launcher resources: present
- Old density-specific Capacitor launcher PNG fallbacks: rejected by CI audit
- TypeScript validation and all 26 adapter unit tests: PASS

The APK build ran from commit `05b3b70a29c9b602722fb29deb53d9fae53c4e2c`. Subsequent branch updates after this APK were database-only phonebook matching/privacy migrations; no Web K client code change after the artifact build is represented as included in this APK. Physical device install/runtime testing is still pending.

## Release status

**Not ready for public release.** Debug APK is not a Play Store release. Current work is an incremental, testable port slice; it is not completion of the full 973-method UI port.
