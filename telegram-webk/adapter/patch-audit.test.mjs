import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const sourceRoot = path.resolve(process.argv[2] || '');
if(!process.argv[2]) throw new Error('Pass the patched Telegram Web K source root.');
const read = file => fs.readFileSync(path.join(sourceRoot,file),'utf8');

const proxy=read('src/lib/getProxiedManagers.ts');
const api=read('src/lib/apiManagerProxy.ts');
const webPush=read('src/lib/webPushApiManager.ts');
const lottieLoader=read('src/lib/lottie/lottieLoader.ts');
const connectionStatus=read('src/components/connectionStatus.ts');
const index=read('src/index.ts');
const bridge=read('src/hoviyat/managerBridge.ts');
const users=read('src/hoviyat/usersManager.ts');
const dialogsAdapter=read('src/hoviyat/dialogsManager.ts');

const repoRead = file => fs.readFileSync(path.resolve(process.cwd(),file),'utf8');
const legacyGroups=repoRead('archive/legacy-root-pwa/js/groups.js');
const legacyChannels=repoRead('archive/legacy-root-pwa/js/channels.js');
const legacyApp=repoRead('archive/legacy-root-pwa/js/app.js');
const legacyPremiumUi=repoRead('telegram-webk/adapter/premiumUi.ts');
for(const [name,source] of [['legacy app visible copy',legacyApp],['Premium panel visible copy',legacyPremiumUi]]) {
  assert.ok(!/(?:تلگرام|\\btelegram\\b|premium bot)/i.test(source),name+' must not expose Telegram or Premium Bot branding to HOVIYAT users');
}
const legacyVisibleFiles=[
  ['js/ui.js',repoRead('archive/legacy-root-pwa/js/ui.js')],
  ['css/style.css',repoRead('archive/legacy-root-pwa/css/style.css')],
  ['dist-app/js/ui.js',repoRead('archive/legacy-root-pwa/dist-app/js/ui.js')],
  ['dist-app/css/style.css',repoRead('archive/legacy-root-pwa/dist-app/css/style.css')]
];
for(const [name,source] of legacyVisibleFiles) {
  assert.ok(!/(?:تلگرام|\\btelegram\\b)/i.test(source),name+' must not retain competitor branding in UI source/comments');
}
const linkSecuritySources=[
  ['js/security.js',repoRead('archive/legacy-root-pwa/js/security.js')],
  ['dist-app/js/security.js',repoRead('archive/legacy-root-pwa/dist-app/js/security.js')]
];
for(const [name,source] of linkSecuritySources) {
  assert.ok(source.includes('TRUSTED_BRAND_DOMAINS')&&source.includes('"telegram.org"')&&source.includes('"telegram.me"')&&source.includes('"telegram.dog"'),name+' must allow official Telegram domains to avoid false phishing positives');
  assert.ok(source.includes('brand === "telegram" ? "سرویس پیام‌رسان شناخته‌شده" : brand'),name+' must not reveal the competitor brand name in the HOVIYAT warning UI');
}

const pagesWorkflow=repoRead('.github/workflows/telegram-webk-hoviyat-build.yml');
const apkWorkflow=repoRead('.github/workflows/build-apk.yml');
const retiredWebkApkWorkflow=repoRead('.github/workflows/telegram-webk-hoviyat-apk.yml');
assert.ok(apkWorkflow.includes('scripts/fetch-telegram-web-k.sh')&&apkWorkflow.includes('pnpm exec vite build')&&apkWorkflow.includes('restore-webk-public-assets.mjs')&&apkWorkflow.includes('cp -a "$RUNNER_TEMP/telegram-web-k/dist/." dist-app/'),'the canonical Android APK workflow must package the original HOVIYAT Web K build, not the legacy PWA dist');
assert.ok(!/^\\s*push:/m.test(retiredWebkApkWorkflow)&&retiredWebkApkWorkflow.includes('if: ${{ false }}'),'the duplicate Web K Android workflow must stay disabled to prevent two APK variants per push');

const staticPreviewServer=repoRead('scripts/serve-hoviyat-preview.mjs');
const startupProbe=repoRead('scripts/test-hoviyat-webk-startup.mjs');
assert.ok(staticPreviewServer.includes('safeFileFor')&&staticPreviewServer.includes('response.writeHead(404')&&staticPreviewServer.includes('decoded.startsWith(base)'),'the Chromium test server must serve the real Pages base path and return true 404s for missing chunks');
assert.ok(startupProbe.includes('serve-hoviyat-preview.mjs')&&startupProbe.includes('modulepreload')&&startupProbe.includes('Main CSS'),'the mobile startup test must use the base-aware static server and validate module preload assets before boot');
assert.ok(startupProbe.includes('builtHtml.matchAll(/<link')&&startupProbe.includes('tag.match(/\\bhref='),'the module-preload scanner must use valid HTML attribute regexes');
const retiredJekyllWorkflow=repoRead('.github/workflows/jekyll-gh-pages.yml');
const retiredStaticWorkflow=repoRead('.github/workflows/static.yml');
for(const [name,workflow] of [['Jekyll',retiredJekyllWorkflow],['static',retiredStaticWorkflow]]) {
  assert.ok(!/^\s*push:/m.test(workflow),name+' legacy Pages workflow must never deploy on repository pushes');
  assert.ok(workflow.includes('if: ${{ false }}'),name+' legacy Pages workflow must remain hard-disabled even on manual dispatch');
}

const pagesSmoke=repoRead('scripts/smoke-test-hoviyat-pages.mjs');
assert.ok(pagesSmoke.includes('index-[A-Za-z0-9_-]+\\.js')&&pagesSmoke.includes('tgico.')&&pagesSmoke.includes('stylesheet'),'the live Pages smoke test must fetch the real Web K main entry, stylesheet and icon-font assets, not a sidecar script');
const brandPatch=repoRead('scripts/patch-telegram-web-k.mjs');
assert.ok(brandPatch.includes('rewriteHoviyatManifest')&&brandPatch.includes("rewriteHoviyatManifest('public/site.webmanifest')")&&brandPatch.includes("rewriteHoviyatManifest('public/site_apple.webmanifest',true)"),'both installable Web K manifests must be rewritten with HOVIYAT identity');
assert.ok(brandPatch.includes('delete manifest.scope_extensions')&&brandPatch.includes('delete manifest.gcm_sender_id'),'Telegram-origin scope extensions and the upstream push sender ID must not survive into HOVIYAT manifests');
assert.ok(brandPatch.includes('hoviyat-icon-192.png')&&brandPatch.includes('hoviyat-icon-512.png')&&brandPatch.includes('public/assets/img/browserconfig.xml'),'installed app icons and Windows tile config must use HOVIYAT assets');
assert.ok(brandPatch.includes('logo_filled.svg')&&brandPatch.includes('logo_padded.svg')&&brandPatch.includes('logo_plain.svg')&&brandPatch.includes('safari-pinned-tab.svg'),'all alternate SVG logo files must be rebranded, not only the primary logo');
assert.ok(brandPatch.includes('android-chrome-192x192.png')&&brandPatch.includes('apple-touch-icon.png')&&brandPatch.includes('logo_filled_rounded.png'),'all visible raster icon variants must be replaced with HOVIYAT-owned assets');
assert.ok(brandPatch.includes('telegramLogoPath')&&brandPatch.includes('hoviyat-icon-192.png'),'the inline Telegram plane fallback and social preview images must be replaced with HOVIYAT identity');
const restoreWebKAssets=repoRead('scripts/restore-webk-public-assets.mjs');
assert.ok(restoreWebKAssets.includes('fs.cpSync')&&restoreWebKAssets.includes('fonts/tgico.ttf')&&restoreWebKAssets.includes('fonts/tgico.woff')&&restoreWebKAssets.includes('fonts/tgico.svg'),'the Vite build must restore Telegram Web K public icon-font assets');
assert.ok(restoreWebKAssets.includes('site.webmanifest')&&restoreWebKAssets.includes('site_apple.webmanifest')&&restoreWebKAssets.includes('browserconfig.xml')&&restoreWebKAssets.includes('HOVIYATInstallManifests'),'the Vite build must restore and validate HOVIYAT installable manifests beside index.html');
assert.ok(pagesWorkflow.includes('Restore Telegram Web K fonts and static assets')&&pagesWorkflow.indexOf('Restore Telegram Web K fonts and static assets')<pagesWorkflow.indexOf('Verify the emitted HOVIYAT logo'),'the static public assets must be restored before the dist verifier runs');
assert.ok(pagesWorkflow.includes('Smoke-test deployed HOVIYAT Telegram Web K site')&&pagesWorkflow.indexOf('Smoke-test deployed HOVIYAT Telegram Web K site')>pagesWorkflow.indexOf('Deploy HOVIYAT development site'),'the live Pages entrypoint must be smoke-tested after deployment');
assert.ok(pagesSmoke.includes('HOVIYAT_PAGES_SMOKE_TEST_PASS')&&pagesSmoke.includes('GitHub Pages served its default missing-site page')&&pagesSmoke.includes('main Vite index-[hash].js entry'),'Pages smoke test must reject 404 and legacy/non-Vite deployments');
assert.ok(pagesWorkflow.split("if: github.ref == 'refs/heads/main'").length-1>=2,'only main may publish to the production GitHub Pages site; development builds must never overwrite it');
assert.ok(bridge.includes("'togglePeerMute'")&&bridge.includes("if(methodName==='togglePeerMute') return await notificationsManager.togglePeerMute(args[0] as any)")&&repoRead('telegram-webk/adapter/notificationsManager.ts').includes('async togglePeerMute(options:{peerId:number;mute?:boolean;threadId?:number})'),'the visible mute/unmute menu action must use the persisted HOVIYAT notification preference manager');


assert.ok(legacyGroups.includes('hoviyat_get_chat_member_directory')&&legacyGroups.includes('hoviyat_chat_memberships'),'legacy group UI must use the authorized membership directory and membership history');
assert.ok(legacyChannels.includes('hoviyat_get_chat_member_directory')&&legacyChannels.includes('hoviyat_chat_memberships'),'legacy channel UI must use the authorized membership directory and membership history');
assert.ok(!legacyGroups.includes('from("groups").select("*")')&&!legacyGroups.includes('contains("members"'),'legacy group UI must not read protected member/admin arrays directly');
assert.ok(!legacyChannels.includes('from("channels").select("*")')&&!legacyChannels.includes('contains("subscribers"'),'legacy channel UI must not read protected subscriber/admin arrays directly');
assert.ok(!legacyApp.includes('contains("members"')&&!legacyApp.includes('contains("subscribers"')&&!legacyApp.includes('contains("admins"'),'legacy economy UI must not query protected group/channel arrays');
assert.ok(legacyGroups.includes('join_group_by_code')&&legacyGroups.includes('hoviyat_regenerate_group_invite_code')&&legacyGroups.includes('hoviyat_get_group_invite_code'),'legacy group invite/join must use authenticated server RPCs');
assert.ok(!legacyGroups.includes('Math.random().toString(36)')&&!legacyGroups.includes('permissions,invite_code'),'legacy group UI must not create weak invite codes or query invite secrets directly');
assert.ok(legacyApp.includes('group?.pending')&&legacyApp.includes('درخواست عضویت ثبت شد'),'legacy join UI must distinguish pending approval from successful membership');
assert.ok(legacyGroups.includes('hoviyat_add_chat_members')&&legacyGroups.includes('hoviyat_remove_chat_member')&&legacyGroups.includes('hoviyat_set_chat_admin'),'legacy group member and admin actions must use HOVIYAT RBAC RPCs');
assert.ok(!legacyGroups.includes('supabase.rpc("add_group_member"')&&!legacyGroups.includes('supabase.rpc("promote_group_admin"')&&!legacyGroups.includes('supabase.rpc("remove_group_member"'),'legacy group UI must not call weak legacy member/admin RPCs');
assert.ok(legacyChannels.includes('hoviyat_join_public_chat')&&legacyChannels.includes('hoviyat_set_chat_admin'),'legacy channels must use approval-aware joins and HOVIYAT admin RBAC');
assert.ok(!legacyChannels.includes('supabase.rpc("subscribe_channel"')&&!legacyChannels.includes('supabase.rpc("promote_channel_admin"'),'legacy channels must not call weak legacy join/promote RPCs');
const safeChatSettingsMigration=repoRead('supabase/migrations/20261227182000_hoviyat_chat_settings_safe_result.sql');
const chatSettingsCountFix=repoRead('supabase/migrations/20261227182100_hoviyat_chat_settings_json_count_fix.sql');
const channelLeaveSafety=repoRead('supabase/migrations/20261227182200_hoviyat_channel_leave_owner_safety.sql');
const selfLeaveGuard=repoRead('supabase/migrations/20261227182300_hoviyat_allow_admin_self_leave_guards.sql');
const channelReactionPolicy=repoRead('supabase/migrations/20261227182400_hoviyat_channel_reaction_settings_enforcement.sql');
assert.ok(safeChatSettingsMigration.includes("to_jsonb(g)-array['members','admins','invite_code','member_info','unread_counts','last_read']")&&safeChatSettingsMigration.includes("to_jsonb(c)-array['subscribers','admins','invite_code']"),'settings RPC responses must not serialize member/admin/invite secrets');
assert.ok(safeChatSettingsMigration.includes('USE_HOVIYAT_SET_DISCUSSION_GROUP'),'discussion links must only be mutated through the relation-aware RPC');
assert.ok(chatSettingsCountFix.includes('jsonb_object_keys(p_settings)')&&chatSettingsCountFix.includes('jsonb_object_length(p_settings)')&&chatSettingsCountFix.includes('execute v_definition'),'chat settings migration must replace the invalid JSON length call with jsonb_object_keys');
assert.ok(channelLeaveSafety.includes("hoviyat_remove_chat_member('channel',p_channel_id,v_uid)")&&channelLeaveSafety.includes('CHAT_OWNER_CANNOT_BE_REMOVED'),'channel owner must not be able to leave and orphan the channel');
assert.ok(selfLeaveGuard.includes('new.subscribers=array_remove(old.subscribers,v_uid)')&&selfLeaveGuard.includes('new.members=array_remove(old.members,v_uid)'),'admins must be able to self-leave without receiving admin-removal powers');
assert.ok(channelReactionPolicy.includes('allowed_reactions')&&channelReactionPolicy.includes('reactions_limit'),'channel reaction settings must be enforced by the server');
const adminLogMigration=repoRead('supabase/migrations/20261227182500_hoviyat_chat_admin_audit_log_backend.sql');
const adminLogManager=read('src/hoviyat/chatsManager.ts');
assert.ok(adminLogMigration.includes('hoviyat_chat_admin_logs')&&adminLogMigration.includes('hoviyat_get_chat_admin_logs'),'group/channel admin history must have protected persistent backend storage and an authorized read RPC');
assert.ok(adminLogMigration.includes('admin_rights_changed')&&adminLogMigration.includes('member_restrictions_changed')&&adminLogMigration.includes('invite_link_'),'admin audit events must cover roles, member restrictions and invite link changes');
assert.ok(adminLogMigration.includes('view_admin_log')&&adminLogMigration.toLowerCase().includes('revoke all on function public.hoviyat_get_chat_admin_logs'),'admin log reads must be permission-gated and RPC-only');
assert.ok(adminLogManager.includes('async fetchAdminLogs')&&adminLogManager.includes('async getAdminLogs')&&adminLogManager.includes('hoviyat_get_chat_admin_logs'),'the native Web K admin log UI must retrieve persistent HOVIYAT events');
const chatSettingsBranchFix=repoRead('supabase/migrations/20261227183300_hoviyat_chat_settings_missing_channel_branches.sql');
assert.ok(chatSettingsBranchFix.includes('scheduled_posts_enabled')&&chatSettingsBranchFix.includes('manage_welcome_messages')&&chatSettingsBranchFix.includes('_channels_guard'),'channel scheduled-post toggles and welcome-message rights must be enforced by server settings guards');

const readMarkerRpc=repoRead('supabase/migrations/20261227183000_hoviyat_message_read_markers_rpc.sql');
const readMarkerEvents=repoRead('supabase/migrations/20261227183200_hoviyat_read_marker_realtime_events.sql');
const messageIdentityFix=repoRead('supabase/migrations/20261227183100_hoviyat_message_identity_conflict_fix.sql');
assert.ok(readMarkerRpc.includes('read_inbox_max_id')&&readMarkerRpc.includes('read_outbox_max_id')&&readMarkerRpc.includes('hoviyat_message_identity_map'),'read cursors must be derived from persisted timestamps and native message ID mappings');
assert.ok(readMarkerEvents.includes('hoviyat_read_marker_events')&&readMarkerEvents.includes('hoviyat_can_read_read_marker_event'),'read receipt invalidations must be minimal and membership-authorized');
assert.ok(messageIdentityFix.includes('on conflict on constraint hoviyat_message_identity_entity_uuid_key'),'message ID resolver must use its named unique constraint to avoid PL/pgSQL output variable ambiguity');





assert.ok(dialogsAdapter.includes('hoviyat_get_chat_member_directory')&&dialogsAdapter.includes('hoviyat_chat_metadata_events'),'native Web K must use the authorized member directory and minimal metadata realtime events');
assert.ok(dialogsAdapter.includes('group list unavailable; continuing with other conversations')&&dialogsAdapter.includes('channel list unavailable; continuing with other conversations'),'optional group/channel bootstrap failures must not abort the signed-in messenger mount');
assert.ok(dialogsAdapter.includes('system unread count unavailable; continuing with zero')&&dialogsAdapter.includes('system service peer unavailable; continuing without system dialog'),'optional system-dialog dependencies must fail open without blocking the main conversation UI');
assert.ok(!dialogsAdapter.includes("'groups','channels','hoviyat_chat_admin_rights'"),'native Web K must not subscribe to full group/channel row changes');


assert.ok(proxy.includes('dispatchHoviyatManager'),'proxied manager calls must route to HOVIYAT');
assert.ok(proxy.indexOf('dispatchHoviyatManager')<proxy.indexOf("apiManagerProxy.invoke('manager'"),'HOVIYAT branch must run before Telegram transport');
assert.ok(api.includes("VITE_HOVIYAT_MODE !== 'true'"),'worker/Service Worker/crypto worker registration must be disabled');
assert.ok(api.includes('buildHoviyatWorkerlessStates'),'Supabase state bootstrap must be used');
assert.ok(webPush.includes("if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;")&&webPush.indexOf("if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;")<webPush.indexOf('this.setUpServiceWorkerChannel();'),'HOVIYAT must not start Telegram Push when its Service Worker channel is intentionally absent');
assert.ok(api.includes('HOVIYAT_DIRECT_WORKER_CALL_DISABLED'),'direct Telegram worker invokes must fail closed');
const lottieHoviyatStart=lottieLoader.indexOf("if(import.meta.env.VITE_HOVIYAT_MODE === 'true')");
const lottieUpstreamStart=lottieLoader.indexOf('await apiManagerProxy.registerThreadedWorker({',lottieHoviyatStart);
assert.ok(lottieHoviyatStart>=0&&lottieUpstreamStart>lottieHoviyatStart,'HOVIYAT must register its own isolated Lottie renderer before the upstream shared-worker path');
const lottieHoviyatBranch=lottieLoader.slice(lottieHoviyatStart,lottieUpstreamStart);
assert.ok(lottieHoviyatBranch.includes("new URL('./tlottie.worker.ts', import.meta.url)")&&lottieHoviyatBranch.includes('lottieMessagePort.attachPort(worker as unknown as MessageEventSource)'),'HOVIYAT Lottie must attach one dedicated renderer worker directly');
assert.ok(!lottieHoviyatBranch.includes('apiManagerProxy.invoke')&&!lottieHoviyatBranch.includes('apiManagerProxy.registerThreadedWorker'),'HOVIYAT Lottie must not call the disabled Telegram worker proxy');
const hoviyatConnectionGuard=connectionStatus.indexOf("if(import.meta.env.VITE_HOVIYAT_MODE === 'true')");
const telegramDcLookup=connectionStatus.indexOf('rootScope.managers.apiManager.getBaseDcId()');
assert.ok(hoviyatConnectionGuard>=0&&telegramDcLookup>hoviyatConnectionGuard,'HOVIYAT connection status must return before any Telegram MTProto DC lookup');
assert.ok(index.includes('ensureHoviyatAuthenticated'),'the UI must use Supabase Auth');
assert.ok(index.includes('markHoviyatStage')&&index.includes("'ui-mounted'"),'startup must emit durable milestones through the main UI mount');
assert.ok(read('index.html').includes('navigator.serviceWorker.getRegistrations')&&read('index.html').includes("caches.delete('cachedAssets')")&&read('index.html').includes('hv-sw-reset'),'HOVIYAT must unregister its scoped legacy Telegram service worker and clear the stale asset cache');
assert.ok(index.includes('__hoviyatCacheResetPromise')&&index.includes('await Promise.race')&&index.includes('1800'),'HOVIYAT startup must bound legacy cache cleanup wait so it can never remain stuck at html-ready');
assert.ok(index.includes('HOVIYAT_FONT_LOAD_SKIPPED')&&index.includes('Promise.race')&&index.includes('elem.style.opacity = \'\';'),'font loading must fail open and never leave the signed-in UI at opacity zero');
const authGateSource=read('src/hoviyat/authGate.ts');
assert.ok(authGateSource.includes('hoviyatWithTimeout')&&authGateSource.includes('HOVIYAT_STARTUP_TIMEOUT'),'HOVIYAT auth bootstrap must fail visibly when Supabase initialization hangs');
const rtmpCallsPatch=read('src/lib/calls/rtmpCallsController.ts');
const rtmpConstruct=rtmpCallsPatch.indexOf('public construct(managers: TabManagers)');
const rtmpWorkerBinding=rtmpCallsPatch.indexOf("apiManagerProxy.serviceMessagePort.addEventListener('rtmpStreamTime'");
assert.ok(rtmpConstruct>=0&&rtmpWorkerBinding>rtmpConstruct,'upstream RTMP controller construct must retain its method boundary');
assert.ok(rtmpCallsPatch.slice(rtmpConstruct,rtmpWorkerBinding).includes("if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;"),'RTMP controller must not touch the disabled upstream service worker in HOVIYAT mode');

assert.ok(authGateSource.includes("'device-auth',18000")&&authGateSource.includes("'device-session-sync',12000")&&authGateSource.includes("'login-event',12000"),'each critical auth bootstrap dependency must have its own bounded timeout');
assert.ok(index.includes("markHoviyatStage('auth-flow-mounted')")&&index.includes("markHoviyatStage('ui-mounted')"),'auth fallback and actual messenger UI mount must have distinct startup stages');
assert.ok(read('index.html').includes('hoviyat-startup-loading')&&read('index.html').includes('hoviyat-startup-stage'),'startup must show a visible HOVIYAT loading state with the current boot stage, not only a blank gradient');
assert.ok(index.includes('window.setTimeout(resolve, 300)')&&index.includes('await fontsPromise'),'the post-font Android WebView animation-frame wait must be bounded');

const bootstrapIm=read('src/pages/bootstrapIm.ts');
const hoviyatBootStart=bootstrapIm.indexOf("if(import.meta.env.VITE_HOVIYAT_MODE === 'true')");
const originalBootPromiseAll=bootstrapIm.indexOf('const [appDialogsManager, recorder] = await Promise.all([');
assert.ok(hoviyatBootStart>=0&&originalBootPromiseAll>hoviyatBootStart,'HOVIYAT must have a dedicated startup path before the untouched upstream bootstrap path');
const hoviyatBootBranch=bootstrapIm.slice(hoviyatBootStart,originalBootPromiseAll);
assert.ok(hoviyatBootBranch.includes('await importAppTopLevel()'),'HOVIYAT startup must wait for the critical application module');
assert.ok(!hoviyatBootBranch.includes('await Promise.all('),'optional fonts/recorder/video polyfill must not block first UI mount');
assert.ok(hoviyatBootBranch.includes('HOVIYAT_RECORDER_LOAD_SKIPPED')&&hoviyatBootBranch.includes('HOVIYAT_FONT_LOAD_SKIPPED')&&hoviyatBootBranch.includes('HOVIYAT_VIDEO_FRAME_POLYFILL_SKIPPED'),'optional startup assets must fail open with diagnostics');
assert.ok(hoviyatBootBranch.includes('Promise.race')&&hoviyatBootBranch.includes('setTimeout(resolve, 300)'),'Android WebView animation-frame stalls must not block the first paint indefinitely');
assert.ok(hoviyatBootBranch.includes("markHoviyatStage('im-ui-ready')")&&hoviyatBootBranch.includes("markHoviyatStage('im-bootstrap-failed')"),'HOVIYAT startup must report successful mount and failed mount stages');
assert.ok(hoviyatBootBranch.includes('bootstrapped = false'),'failed HOVIYAT startup must be retryable without trapping the app in an idempotency flag');
assert.ok(read('index.html').includes('hoviyat-startup-guard')&&read('index.html').includes('unhandledrejection')&&read('index.html').includes('hoviyat-startup-failure'),'fatal startup errors and unhandled promises must be visible instead of leaving only the wallpaper');
assert.ok(index.includes("if(!isHoviyatMode) await checkLastActiveAccountFromTMe()"),'Telegram t.me account restore must be disabled');
assert.ok(bridge.includes('HOVIYAT_UNSUPPORTED_MANAGER_METHOD'),'unsupported manager methods must reject');
assert.ok(users.includes('resolve_hoviyat_peer_ids')&&users.includes('get_hoviyat_peer_users'),'user identity reads must use Supabase RPCs');
assert.ok(users.includes(".from('hoviyat_contacts')")&&users.includes(".from('blocked_users')"),'user-owned contacts and block lists must read only their own RLS-scoped rows');
assert.ok(!users.includes(".from('hoviyat_peer_identity_map')")&&users.includes("rpc('get_hoviyat_peer_users'"),'internal peer identity mappings must be resolved only through the privacy-aware authenticated RPC');
assert.ok(users.includes('async updateMyOnlineStatus(offline:boolean)')&&bridge.includes("'updateMyOnlineStatus'"),'Web K online-status calls must be ported to the authenticated HOVIYAT presence RPC instead of Telegram MTProto');
const presenceMigration=repoRead('supabase/migrations/20261230234000_hoviyat_authenticated_presence_rpc.sql');
assert.ok(presenceMigration.includes('auth.uid()')&&presenceMigration.includes('WHERE p.id = v_uid')&&presenceMigration.includes('GRANT EXECUTE ON FUNCTION public.set_my_hoviyat_online_status(boolean) TO authenticated'),'presence updates must be limited to the signed-in profile');

const channelReadGrants=repoRead('supabase/migrations/20261230225500_hoviyat_channels_authenticated_select_grant.sql');
const userOwnedReadGrants=repoRead('supabase/migrations/20261230230000_hoviyat_user_owned_contact_read_grants.sql');
const userOwnedColumnGrants=repoRead('supabase/migrations/20261230232000_hoviyat_contacts_blocks_column_grants.sql');
assert.ok(userOwnedColumnGrants.includes('REVOKE SELECT ON TABLE public.hoviyat_contacts FROM authenticated')&&userOwnedColumnGrants.includes('GRANT SELECT (owner_id, contact_id)')&&userOwnedColumnGrants.includes('GRANT SELECT (blocker_id, blocked_id, created_at, is_blocked, block_my_stories_from)'),'contacts and block-list reads must be column-scoped rather than table-wide');

assert.ok(channelReadGrants.includes('GRANT SELECT ON TABLE public.channels TO authenticated'),'authenticated channel reads must have an explicit table grant while channels_select RLS controls row visibility');
assert.ok(userOwnedReadGrants.includes('GRANT SELECT ON TABLE public.hoviyat_contacts TO authenticated')&&userOwnedReadGrants.includes('GRANT SELECT ON TABLE public.blocked_users TO authenticated'),'direct reads of contacts and block lists must have explicit grants under their owner-only RLS policies');
const safeChatMetadataMigration=repoRead('supabase/migrations/20261230231000_hoviyat_chat_metadata_column_grants.sql');
const membershipSelfOnlyMigration=repoRead('supabase/migrations/20261231001000_hoviyat_memberships_self_only_select.sql');
assert.ok(membershipSelfOnlyMigration.includes('CREATE POLICY hoviyat_chat_memberships_select_own_rows')&&membershipSelfOnlyMigration.includes('user_id = (SELECT auth.uid())'),'direct membership table reads must expose only the authenticated user own rows');
assert.ok(!membershipSelfOnlyMigration.includes('hoviyat_can_manage_chat')&&!membershipSelfOnlyMigration.includes('hoviyat_can_view_chat_participants'),'membership RLS must not traverse group/channel tables; authorized member directories are RPC-only');
assert.ok(safeChatMetadataMigration.includes('REVOKE SELECT ON TABLE public.groups FROM authenticated')&&safeChatMetadataMigration.includes('REVOKE SELECT ON TABLE public.channels FROM authenticated'),'group and channel metadata must not retain table-wide SELECT grants');
assert.ok(safeChatMetadataMigration.includes('GRANT SELECT (')&&safeChatMetadataMigration.includes('private.hoviyat_can_view_chat_participants')&&safeChatMetadataMigration.includes('hoviyat_get_my_group_unread_counts'),'safe metadata columns, participant visibility and per-user unread counts must be served through least-privilege access paths');
assert.ok(!safeChatMetadataMigration.includes('GRANT SELECT (\n  id, name') || !safeChatMetadataMigration.match(/GRANT SELECT \([\s\S]*?\b(?:members|admins|subscribers|invite_code|member_info|unread_counts|last_read)\b[\s\S]*?\) ON TABLE public\.(?:groups|channels)/),'column grants must not expose member/admin arrays, invite secrets or private unread maps');
const legacyGroupColumns=legacyGroups.match(/const GROUP_SAFE_COLUMNS = "([^"]+)"/)?.[1]||'';
assert.ok(!/\b(?:members|admins|invite_code|member_info|unread_counts|last_read)\b/.test(legacyGroupColumns),'legacy group metadata selection must not request member/admin arrays, invite secrets or private unread maps');
assert.ok(dialogsAdapter.includes("rpc('hoviyat_get_my_group_unread_counts'")&&!dialogsAdapter.includes("select('id,name,description,photo_url,owner_id,member_info,unread_counts"),'native group dialogs must fetch per-user unread counts via RPC rather than select the private unread map');


assert.ok(dialogsAdapter.includes(".from('chats')")&&dialogsAdapter.includes(".from('groups')")&&dialogsAdapter.includes(".from('channels')"),'dialog list must read all HOVIYAT conversation tables');

const background=read('src/components/sidebarLeft/tabs/background.tsx');
const wallpaperPreview=read('src/components/popups/chatWallPaperPreview.tsx');
assert.ok(background.includes('prepareHoviyatWallPaperUpload')&&background.includes('onReady((wallPaper as any).hoviyat_url)'),'the original wallpaper picker must upload and preview through HOVIYAT Storage');
assert.ok(wallpaperPreview.includes('discardHoviyatWallPaperUpload'),'cancelled wallpaper uploads must be removed from HOVIYAT Storage');
const settings=read('src/components/sidebarLeft/tabs/settings.tsx');
const webAppUi=read('src/components/webApp.tsx');
assert.equal(settings.split("<Row.Title>{i18n('HOVIYAT.MiniApps')}</Row.Title>").length-1,1,'native Settings must contain exactly one HOVIYAT Mini App row');
assert.equal(settings.split("<Row.Title>{i18n('HOVIYAT.NewsCenter')}</Row.Title>").length-1,1,'native Settings must contain exactly one HOVIYAT News Center row');
assert.equal(settings.split("<Row.Title>استوری‌های هویت</Row.Title>").length-1,1,'native Settings must contain exactly one HOVIYAT Stories center row');
assert.ok(settings.includes('openHoviyatStoriesCenter')&&settings.includes("import {openHoviyatStoriesCenter} from '../../../hoviyat/storiesUi';"),'Stories center must be imported and accessible from native Settings');
assert.ok(!settings.includes("</Row>\\n          <Row clickable={onDevicesClick}>"),'Stories Settings patch must insert a real line break, not a literal backslash-n');


assert.ok(settings.includes('makeSubTabConfig')&&settings.includes('onDevicesClick')&&settings.includes('openHoviyatMiniApps')&&settings.includes('HOVIYAT.MiniApps'),'keep the HOVIYAT Mini App launcher in the native Web K Settings page');
assert.ok(webAppUi.includes('web_app_close')&&webAppUi.includes('sendWebViewData'),'the upstream Telegram Web App interface must remain intact');

const topbar=read('src/components/chat/topbarPlates.ts');
const messages=read('src/lib/appManagers/appMessagesManager.ts');
const adsToggle=read('src/components/premium/sponsoredToggle.tsx');
const aboutAd=read('src/components/popups/aboutAd.tsx');
const html=read('index.html');
const logo=read('public/assets/img/hoviyat-logo.svg');
const bundledLogo=read('src/hoviyat/assets/hoviyat-logo.svg');
const avatar=read('src/components/avatarNew.tsx');
const authGate=read('src/hoviyat/authGate.ts');
const dialogs=read('src/hoviyat/dialogsManager.ts');
const messageAdapter=read('src/hoviyat/messagesManager.ts');
const newsCenterUi=read('src/hoviyat/newsCenterUi.ts');
const forwardMigration=repoRead('supabase/migrations/20261227184400_hoviyat_forward_text_messages.sql');
const forwardHistory=repoRead('supabase/migrations/20261227184500_hoviyat_messages_history_forward_metadata.sql');
assert.ok(messageAdapter.includes('hoviyat_schedule_message')&&messageAdapter.includes('hoviyat_list_scheduled_messages')&&messageAdapter.includes('hoviyat_cancel_scheduled_messages')&&messageAdapter.includes('hoviyat_send_scheduled_messages_now'),'native Web K scheduled message APIs must use the HOVIYAT queue');
assert.ok(messageAdapter.includes("rpc('hoviyat_schedule_media_message'")&&messageAdapter.includes('isScheduledMedia')&&!messageAdapter.includes('HOVIYAT_SCHEDULED_MEDIA_NOT_SUPPORTED_YET'),'scheduled media must be stored privately and queued through the ownership-checked HOVIYAT RPC rather than sent immediately or rejected');
const mediaAdapter=read('src/hoviyat/mediaAttachment.ts');
const supabaseClient=read('src/hoviyat/supabaseClient.ts');
const bridgeAllowlist=read('src/hoviyat/managerBridge.ts');
assert.ok(messageAdapter.includes('async sendMedia')&&messageAdapter.includes('storage://')&&messageAdapter.includes("storage.from(bucket).upload"),'HOVIYAT media must upload to private Supabase Storage before invoking message RPCs');
assert.ok(messageAdapter.includes('send_chat_message')&&messageAdapter.includes('send_group_message')&&messageAdapter.includes('post_channel_message'),'private, group and channel media must use their server-authorized native message RPCs');
assert.ok(messageAdapter.includes('HOVIYAT_MEDIA_FILE_TOO_LARGE')&&messageAdapter.includes('HOVIYAT_MEDIA_MIME_NOT_ALLOWED')&&messageAdapter.includes('remove([storedPath])'),'media uploads must enforce size/MIME limits and delete orphaned objects when the send RPC fails');
assert.ok(messageAdapter.includes('async sendFile')&&messageAdapter.includes('async sendGrouped'),'native Web K sendFile must reach the HOVIYAT adapter and unsupported albums must fail closed');
assert.ok(bridgeAllowlist.includes("'sendFile'")&&bridgeAllowlist.includes("'sendGrouped'"),'the HOVIYAT manager bridge must expose the actual Original Web K attachment methods');
assert.ok(mediaAdapter.includes('createSignedUrl(location.path,1800')&&mediaAdapter.includes('noopener noreferrer')&&!mediaAdapter.includes('innerHTML'),'private media must render from expiring signed URLs with safe DOM APIs');
assert.ok(mediaAdapter.includes('\\/storage\\/v1\\/object\\/public\\/')&&mediaAdapter.includes('parsed.origin!==new URL(HOVIYAT_SUPABASE_URL).origin')&&mediaAdapter.includes('legacy:true'),'legacy public object URLs must be converted to private signed URLs only for the configured Supabase origin');
assert.ok(supabaseClient.includes('HOVIYAT_SUPABASE_URL'),'private media renderer must validate signed URL origin against the configured Supabase project');
const mediaBubblePatch=read('src/components/chat/bubbles.ts');
assert.ok(mediaBubblePatch.includes('createHoviyatMediaAttachment')&&mediaBubblePatch.includes('isHoviyatMediaMessage'),'the original Web K bubble renderer must display authenticated HOVIYAT image/video/document attachments');
assert.ok(messageAdapter.includes('hoviyat_get_chat_read_markers')&&messageAdapter.includes('hoviyat_read_marker_events'),'native messages adapter must load and refresh inbox/outbox markers through Supabase');
assert.ok(!messageAdapter.includes('getInboxReadMaxId(_peerId:number):number { return 0; }')&&!messageAdapter.includes('getReadMaxIdIfUnread(_peerId:number):number { return 0; }'),'message read marker manager methods must not remain hardcoded zero stubs');
assert.ok(messageAdapter.includes('async forwardMessages')&&messageAdapter.includes('hoviyat_forward_messages')&&messageAdapter.includes('get_hoviyat_messages_v2')&&messageAdapter.includes('fwd_from'),'native Web K forwarding must use the authorized RPC and display persisted origin metadata');
assert.ok(bridge.includes("'forwardMessages'"),'native forwardMessages calls must route through the HOVIYAT bridge');
assert.ok(forwardMigration.includes('FORWARD_PROTECTED_CONTENT')&&forwardMigration.includes('FORWARD_MESSAGE_NOT_FOUND_OR_UNSUPPORTED')&&forwardMigration.includes('send_chat_message')&&forwardMigration.includes('send_group_message')&&forwardMigration.includes('post_channel_message'),'forwarding must enforce source content protection and send through native message RPCs');
assert.ok(forwardHistory.includes('forwarded_from_sender_id')&&forwardHistory.includes('get_hoviyat_messages_v2'),'message history must return forwarded-origin metadata to the native client');
const scheduledQueueMigration=repoRead('supabase/migrations/20261227183400_hoviyat_scheduled_message_queue.sql');
assert.ok(scheduledQueueMigration.includes('hoviyat_scheduled_messages')&&scheduledQueueMigration.includes('process_hoviyat_scheduled_messages'),'scheduled messages must persist in a real queue and be dispatched by a database worker');
assert.ok(scheduledQueueMigration.includes("cron.schedule(")&&scheduledQueueMigration.includes("'* * * * *'"),'scheduled messages must have a real recurring dispatcher');
assert.ok(scheduledQueueMigration.includes('hoviyat_cancel_scheduled_messages')&&scheduledQueueMigration.includes('hoviyat_send_scheduled_messages_now'),'scheduled messages must support cancel and send-now operations');
const scheduledCompat=repoRead('supabase/migrations/20261227183700_hoviyat_scheduled_messages_legacy_table_compat.sql');
const scheduledWorkerIds=repoRead('supabase/migrations/20261227183800_hoviyat_scheduled_worker_capture_returned_ids.sql');
const scheduledQueueLockdown=repoRead('supabase/migrations/20261227184300_hoviyat_scheduled_queue_rls_write_lockdown.sql');
assert.ok(scheduledCompat.includes('scope_type')&&scheduledCompat.includes('scheduled_for')&&scheduledCompat.includes("'queued'")&&scheduledCompat.includes('native_id'),'scheduled queue compatibility must extend the existing user_id/scope_type/scheduled_for schema, not assume a replacement table');
assert.ok(scheduledCompat.includes('hoviyat_schedule_message')&&scheduledCompat.includes('hoviyat_list_scheduled_messages')&&scheduledCompat.includes('hoviyat_cancel_scheduled_messages')&&scheduledCompat.includes('hoviyat_send_scheduled_messages_now'),'scheduled queue must expose authenticated schedule/list/cancel/send-now RPCs');
assert.ok(scheduledWorkerIds.includes('send_chat_message')&&scheduledWorkerIds.includes('send_group_message')&&scheduledWorkerIds.includes('post_channel_message')&&scheduledWorkerIds.includes(').id into v_sent_id'),'scheduled worker must deliver through the native message RPCs and capture their returned message IDs');
assert.ok(scheduledQueueLockdown.includes('create policy hoviyat_scheduled_messages_read_own')&&scheduledQueueLockdown.includes('revoke all on public.hoviyat_scheduled_messages')&&scheduledQueueLockdown.includes('grant select on public.hoviyat_scheduled_messages'),'scheduled queue must be readable by the owner but writable only through server RPCs');
assert.ok(newsCenterUi.includes('hoviyat_get_news_feed')&&newsCenterUi.includes('hoviyat_admin_upsert_news_post')&&newsCenterUi.includes('hoviyat_admin_attach_news_media'),'news center UI must use persisted feed, admin publishing and Storage media attachment RPCs');
assert.ok(newsCenterUi.includes('hoviyat_news_events')&&newsCenterUi.includes('noopener noreferrer')&&!newsCenterUi.includes('.innerHTML'),'news center must refresh on Realtime, use safe external links and avoid HTML injection');
assert.ok(settings.includes('openHoviyatNewsCenter')&&settings.includes('HOVIYAT.NewsCenter'),'news center must be accessible from the original Settings page');
const newsBackend=repoRead('supabase/migrations/20261227184000_hoviyat_official_news_center_backend.sql');
const newsMedia=repoRead('supabase/migrations/20261227184100_hoviyat_news_media_admin_and_launch_post.sql');
const newsEvents=repoRead('supabase/migrations/20261227184200_hoviyat_news_publish_events_and_pinned_order.sql');
assert.ok(newsBackend.includes('hoviyat_news_posts')&&newsBackend.includes('hoviyat_news_revisions')&&newsBackend.includes('hoviyat_news_sources')&&newsBackend.includes('hoviyat_news_media'),'news center schema must persist posts, revisions, sources and media');
assert.ok(newsBackend.includes('hoviyat_publish_scheduled_news')&&newsBackend.includes('cron.schedule')&&newsBackend.includes('rights_status'),'news center must schedule publishing and retain content provenance/rights status');
assert.ok(newsMedia.includes('hoviyat_admin_attach_news_media')&&newsMedia.includes('news-center-launch'),'news center must protect media attachment and seed the independent HOVIYAT launch post');
assert.ok(newsEvents.includes('hoviyat_news_events')&&newsEvents.includes('event_type'),'published/updated/archived news must emit persistent Realtime events');

assert.ok(!topbar.includes('createChatSponsoredPlate'),'sponsored topbar must be removed');
assert.ok(topbar.includes('export type TopbarPlates')&&topbar.includes('export function createTopbarPlates'),'topbar module must remain intact after ad removal');
const reportAd=read('src/components/popups/reportAd.tsx');
assert.ok(reportAd.includes('export default function showReportAdPopup('),'generic report popup implementation must remain');
assert.ok(reportAd.includes('reportMessages(peerId, mids'),'message reporting must remain functional');
assert.ok(reportAd.includes('appStoriesManager.report('),'story reporting must remain functional');
assert.ok(reportAd.includes('reportProfilePhoto('),'profile-photo reporting must remain functional');
assert.ok(!reportAd.includes('reportSponsoredMessage('),'ad-specific reporting transport must be disabled');
for(const exported of ['showAdReport','showMessageReport','showPeerReport','showSelectedMessagesReport','showStoryReport','createProfilePhotoReport','showProfilePhotoReport']) {
  assert.ok(reportAd.includes('export function '+exported), 'reportAd compatibility export missing: '+exported);
}
assert.ok(messages.includes("messages.sponsoredMessagesEmpty"),'sponsored message retrieval must return empty in HOVIYAT mode');
assert.ok(messages.includes("VITE_HOVIYAT_MODE === 'true') return;"),'Telegram service notification updates must be ignored in HOVIYAT mode');
assert.ok(adsToggle.includes('return null'),'premium sponsored-ad toggle must be removed');
assert.ok(aboutAd.includes('function showAboutAdPopup'),'ads explainer must be removed');
assert.ok(html.includes('<title>هویت</title>'),'browser title must be HOVIYAT');
assert.ok(!html.includes('{{url}}')&&!html.includes('{{origin}}')&&html.includes('property="og:url" content="https://sadra915.github.io/hoviyat-88143/"')&&html.includes('property="twitter:url" content="https://sadra915.github.io/hoviyat-88143/"')&&html.includes('rel="canonical" href="https://sadra915.github.io/hoviyat-88143/"'),'canonical, OpenGraph and Twitter metadata must replace the real upstream placeholders with HOVIYAT URLs');
assert.ok(html.includes('property="og:url" content="https://sadra915.github.io/hoviyat-88143/"')&&html.includes('property="twitter:url" content="https://sadra915.github.io/hoviyat-88143/"')&&html.includes('rel="canonical" href="https://sadra915.github.io/hoviyat-88143/"'),'canonical, OpenGraph and Twitter metadata must all point to HOVIYAT');

assert.ok(logo.includes('#f47721')&&logo.includes('>ه</text>'),'HOVIYAT orange logo asset must be installed');
assert.ok(avatar.includes('hoviyat-service-avatar')&&avatar.includes('SERVICE_PEER_ID')&&avatar.includes('HOVIYAT_SERVICE_LOGO'),'service avatar must render the bundled HOVIYAT logo');
assert.ok(bundledLogo.includes('#f47721')&&bundledLogo.includes('>ه</text>'),'bundled HOVIYAT logo SVG must exist inside the Vite source graph');
assert.ok(authGate.includes('record_hoviyat_login_event'),'login must create the HOVIYAT system event');
assert.ok(authGate.includes("functions.invoke('hoviyat-device-auth'"),'first-run identity must be created silently by the server bootstrap function');
assert.ok(authGate.includes('sync_hoviyat_device_session'),'silent account must register a device session');
assert.ok(!authGate.includes('verifyOtp')&&!authGate.includes('signInWithPassword')&&!authGate.includes('createPasswordPhoneAccount'),'the original UI must not show phone OTP or password verification');

const economy=read('src/hoviyat/economyManager.ts');
const starsPopup=read('src/components/popups/stars.tsx');
const giftPopup=read('src/components/popups/sendGift.tsx');
const premiumPopup=read('src/components/popups/premium.tsx');
const giftGrid=read('src/components/stargifts/stargiftsGrid.tsx');
const giftBubble=read('src/components/chat/bubbles/starGift.tsx');
assert.ok(bridge.includes('appPaymentsManager')&&bridge.includes('appGiftsManager')&&bridge.includes('appBoostsManager'),'native Telegram economy managers must route through HOVIYAT');
assert.ok(economy.includes('payments.starsStatus')&&economy.includes('starsTransaction'),'Stars status/history must use original TL response shapes');
assert.ok(economy.includes('getStarGiftOptions')&&economy.includes('getPremiumGiftCodeOptions')&&economy.includes('getBoostsStatus'),'HOVIYAT must provide native gifts, premium and boost manager methods');
assert.ok(starsPopup.includes('create_hoviyat_stars_topup_request')&&starsPopup.includes('transfer_hoviyat_stars'),'the original Stars popup must top up and transfer using HOVIYAT');
assert.ok(giftPopup.includes('send_hoviyat_gift')&&giftPopup.includes('gift_hoviyat_premium'),'the original Send Gift flow must use HOVIYAT gift and Premium RPCs');
assert.ok(!giftPopup.includes('managers.appMessagesManager.sendText({peerId: props.peerId'),'gift delivery must use the atomic service-message row, not a second fake text message');
assert.ok(giftPopup.includes("rootScope.dispatchEvent('history_reload', props.peerId as any)"),'both native gift sends must refresh the committed HOVIYAT service message');
assert.ok(!premiumPopup.includes('https://t.me/PremiumBot')&&!premiumPopup.includes('selected?.bot_url'),'HOVIYAT Premium requests must not send users to PremiumBot');
const premiumUi=read('src/hoviyat/premiumUi.ts');
assert.ok(!premiumUi.includes('PremiumBot')&&!premiumUi.includes('t.me/'),'HOVIYAT Premium wallet must not retain any Telegram bot checkout route');
assert.ok(read('src/components/sidebarLeft/tabs/settings.tsx').includes('openHoviyatMiniApps')&&read('src/components/sidebarLeft/tabs/settings.tsx').includes('HOVIYAT.MiniApps'),'native Web K Settings must expose the HOVIYAT first-party Mini App catalogue');
assert.ok(webAppUi.includes('web_app_close')&&webAppUi.includes('sendWebViewData'),'keep Telegram Web K own Web App UI and close/data events intact');

assert.ok(premiumPopup.includes('createPremiumPurchaseRequest'),'the native Premium popup must create a HOVIYAT purchase request');
assert.ok(giftGrid.includes('wrapLocalSticker')&&giftGrid.includes('hoviyat_animation_asset'),'the original gift picker must play bundled HOVIYAT gift animations');
assert.ok(giftBubble.includes('HoviyatStarGiftAnimation')&&giftBubble.includes('wrapLocalSticker'),'gift messages must render inside the native Telegram service bubble');

assert.ok(dialogsAdapter.includes('get_hoviyat_system_unread_count'),'service conversation unread state must come from Supabase');
assert.ok(messageAdapter.includes('get_hoviyat_system_messages')&&messageAdapter.includes('mark_hoviyat_system_messages_read'),'service history and read state must use Supabase');


const locale=read('src/lang.ts');
assert.ok(locale.includes("'AppName': 'هویت'"),'the active app name must be HOVIYAT');
const localeValues=locale.split(String.fromCharCode(10)).filter(line=>!line.trimStart().startsWith('//')).map(line=>{
  const colon=line.indexOf(": ");
  if(colon<0) return '';
  const quote=line[colon+2];
  if(quote!=="'" && quote!=='"') return '';
  const close=line.lastIndexOf(quote);
  return close>colon+2 ? line.slice(colon+3,close) : '';
});
assert.ok(!localeValues.some(value=>/telegram/i.test(value)||value.includes('t.me/')),'active English UI values must not mention Telegram or its URLs');
assert.ok(locale.includes('Bot automation is not available in this HOVIYAT build yet.'),'Telegram-only bot automation must not be presented as an active HOVIYAT feature');

const langPackSource=read('src/lib/langPack.ts');
assert.ok(langPackSource.includes(".replace(/تلگرام|تليجرام|تلغرام|تيليجرام|تليغرام/gi, 'هویت')")&&langPackSource.includes(".replace(/Телеграм/gi, 'HOVIYAT')"),'downloaded Persian, Arabic and Cyrillic brand variants must be rewritten before display');
assert.ok(langPackSource.includes('HOVIYAT: downloaded translation packs must use our product identity too.'),'downloaded locale packs must pass through the HOVIYAT brand transformer');
assert.ok(langPackSource.includes('HOVIYAT: downloaded translation packs must use our product identity too.')&&langPackSource.includes('input = input'),'downloaded locale strings must pass through the brand replacement stage');
assert.ok(langPackSource.includes(".replace(/تلگرام|تليجرام|تلغرام|تيليجرام|تليغرام/gi, 'هویت')")&&langPackSource.includes(".replace(/Телеграм/gi, 'HOVIYAT')")&&langPackSource.includes(".replace(/\\bTelegram\\b/gi, 'HOVIYAT')"),'all downloaded Persian, Arabic, Cyrillic and Latin Telegram brand variants must be rebranded before display');

const loginLocale=read('src/langSign.ts');
const loginValues=loginLocale.split(String.fromCharCode(10)).filter(line=>!line.trimStart().startsWith('//')).map(line=>{
  const colon=line.indexOf(": ");
  if(colon<0) return '';
  const quote=line[colon+2];
  if(quote!=="'" && quote!=='"') return '';
  const close=line.lastIndexOf(quote);
  return close>colon+2 ? line.slice(colon+3,close) : '';
});
assert.ok(!loginValues.some(value=>/telegram/i.test(value)),'the dedicated login/recovery text must be rebranded to HOVIYAT');
assert.ok(loginLocale.includes("'Login.Title': 'Sign in to HOVIYAT'"),'login title must use HOVIYAT');
assert.ok(loginLocale.includes('message in HOVIYAT'),'in-app login code copy must use HOVIYAT');

const ageSource=read('src/components/popups/ageVerification.tsx');
assert.ok(!ageSource.includes('TelegramAge'),'age verification must not redirect users to the upstream Telegram bot');
assert.ok(ageSource.includes('options.onVerify(false)'),'unavailable HOVIYAT age verification must fail closed');
const automationSource=read('src/components/sidebarLeft/tabs/chatAutomation.tsx');
assert.ok(automationSource.includes('hoviyat-feature-disabled'),'unported bot automation must show a HOVIYAT unavailable notice');
assert.ok(!automationSource.includes('https://telegram.org'),'the bot automation UI must not link to Telegram');
const dictionary=read('src/lang.ts');
assert.ok(dictionary.includes('Age verification is not available in this HOVIYAT build.'),'age-verification messaging must not claim Telegram selfie handling');
assert.ok(dictionary.includes('HOVIYAT bot services are not enabled in this build.'),'bot automation must not be presented as a working Telegram feature');

const columns=read('src/helpers/updateColumnWidths.ts');
assert.ok(columns.includes('PAGE_CHATS_PADDING_CHAT_HANDHELD = 0;'),'HOVIYAT handheld pages must not reserve the upstream 8px vertical gutter');
const viewport=read('src/index.ts');
assert.ok(viewport.includes("VITE_HOVIYAT_MODE === 'true' && /Android/i.test(navigator.userAgent)"),'Android HOVIYAT WebView must measure the visual viewport');
assert.ok(viewport.includes("(w as VisualViewport).addEventListener('resize', setVH)"),'Android WebView viewport changes must update the app height');


assert.ok(authGate.includes("functions.invoke('hoviyat-device-auth'"),'new HOVIYAT installs must silently provision a server-issued device identity');
assert.ok(authGate.includes('ensureSilentDeviceIdentity'),'auth gate must create an identity automatically without a login screen');
assert.ok(authGate.includes('sync_hoviyat_device_session'),'silent identities must be registered as device sessions');
assert.ok(authGate.includes('record_hoviyat_login_event'),'silent identities must retain HOVIYAT session logging');
assert.ok(!authGate.includes('hv-auth-form')&&!authGate.includes('verifyOtp')&&!authGate.includes('one-time-code'),'Web K must not display a phone/password/OTP login form');
assert.ok(!authGate.includes('createPasswordPhoneAccount')&&!authGate.includes('phoneLoginEmail'),'the new no-login path must not require a phone alias or password');


const privacySettings=read('src/components/sidebarLeft/tabs/privacyAndSecurity.tsx');
const contactsTab=read('src/components/sidebarLeft/tabs/contacts.tsx');
const contactsList=read('src/components/sidebarLeft/contactsList.tsx');
assert.ok(privacySettings.includes('get_my_phone_discoverability')&&privacySettings.includes('set_my_phone_discoverability'),'phone discoverability must be user-controlled in privacy settings');
assert.ok(privacySettings.includes('HOVIYAT.PhoneDiscoveryDescription'),'phone discovery privacy description must be visible');
assert.ok(contactsTab.includes('syncPhoneContacts()')&&contactsTab.includes('isNativePlatform'),'Android contacts sync must require an explicit native user action');
assert.ok(contactsList.includes('hoviyat_contacts_updated'),'contacts list must refresh after an explicit phonebook sync');
assert.ok(users.includes('async syncPhoneContacts()'),'phonebook sync must be an explicit manager method');
const contactsMethodStart=users.indexOf('async getContacts(');
const contactsMethodEnd=users.indexOf('async getContactsPeerIds(',contactsMethodStart);
assert.ok(contactsMethodStart>=0&&contactsMethodEnd>contactsMethodStart,'contacts list method boundaries must remain explicit');
assert.ok(!users.slice(contactsMethodStart,contactsMethodEnd).includes('syncNativePhoneContacts'),'opening the contacts list must not request phonebook permission automatically');
assert.ok(bridge.includes("'syncPhoneContacts'"),'explicit contact sync must be exposed through manager dispatch');

// Independent admin console security and feature wiring regression checks.
const adminPanel=repoRead('admin-panel/src/main.js');
const adminPackage=repoRead('admin-panel/package.json');
assert.ok(adminPanel.includes("supabase.auth.getUser()")&&adminPanel.includes("supabase.rpc('get_my_admin_status')"),'admin console must verify the authenticated user and server-side allowlist before rendering privileged data');
assert.ok(adminPanel.includes("supabase.auth.signOut({ scope: 'local' })"),'admin console must clear the local session when access is denied or the user signs out');
assert.ok(adminPanel.includes("supabase.rpc('admin_dashboard_metrics')")&&adminPanel.includes("'admin_update_report'"),'admin dashboard metrics and report mutations must use server RPCs');
assert.ok(adminPanel.includes("supabase.rpc('admin_revoke_session'")&&adminPanel.includes('canRevokeSessions'),'remote session actions must use the dedicated admin RPC and explicit role gate');
assert.ok(adminPanel.includes('const esc =')&&adminPanel.includes('JSON.stringify(details,null,2)')&&adminPanel.includes('esc(JSON.stringify(details,null,2))'),'admin audit metadata must be HTML-escaped before rendering');
assert.ok(!/service[_-]?role|sb_secret_/i.test(adminPanel),'the admin browser bundle must not contain a Supabase service-role or secret key');
assert.ok(adminPackage.includes('"@supabase/supabase-js"')&&adminPackage.includes('"vite"'),'the isolated admin console must retain its own pinned runtime/build dependencies');
assert.ok(adminPanel.includes("supabase.auth.resetPasswordForEmail")&&adminPanel.includes("supabase.auth.updateUser({ password })"),'admin must support a signed email recovery link and secure password update');
assert.ok(adminPanel.includes("event === 'PASSWORD_RECOVERY'")&&adminPanel.includes("redirect.searchParams.set('admin-recovery', '1')"),'admin password reset callback must only enter recovery mode after a Supabase recovery session');
assert.ok(adminPanel.includes("supabase.functions.invoke('hoviyat-password-recovery'")&&adminPanel.includes("scope: 'admin'"),'one-time recovery codes must be checked by the existing server-side admin recovery function');
assert.ok(adminPanel.includes('password.length < 12')&&adminPanel.includes('password !== confirmation'),'admin password reset must enforce a 12-character minimum and exact confirmation');


const nativeMessagesAdapter=read('src/hoviyat/messagesManager.ts');
assert.ok(dialogsAdapter.includes('allowed_reactions,reactions_limit')&&dialogsAdapter.includes('reactions_limit:Number(row.reactions_limit||0)'),'chat reaction allowlists and unique-reaction caps must be loaded from canonical group/channel rows');
assert.ok(nativeMessagesAdapter.includes("configured?._==='chatReactionsNone'")&&nativeMessagesAdapter.includes("configured?._==='chatReactionsSome'")&&nativeMessagesAdapter.includes('reactionsLimit'),'native reaction picker must honor chatReactionsNone, chatReactionsSome and the server-configured unique-reaction cap');
const storiesAdapter=read('src/hoviyat/storiesManager.ts');
assert.ok(bridge.includes('HoviyatStoriesManager')&&bridge.includes("['appStoriesManager',new Set<string>(HOVIYAT_APP_STORIES_METHODS)]"),'native Web K Stories calls must route through a dedicated HOVIYAT adapter rather than an unported upstream request');
const economyAdapter=read('src/hoviyat/economyManager.ts');
const nativeGiftManager=read('src/lib/appManagers/appGiftsManager.ts');
assert.ok(nativeGiftManager.includes('const sixMonth = map.get(6)')&&nativeGiftManager.includes('if(sixMonth) calcDiscount(sixMonth, 2)')&&nativeGiftManager.includes('Boolean(option)'), 'native Premium gift mapping must support HOVIYAT catalogs that do not offer every upstream gift duration');
assert.ok(bridge.includes("'getPremiumGiftOptions'")&&economyAdapter.includes('async getPremiumGiftOptions():Promise<any[]>'),'Premium gift options declared by the native Web K Gifts manager must be implemented in the HOVIYAT economy adapter');

assert.ok(storiesAdapter.includes("from('stories')")&&storiesAdapter.includes(".gt('expires_at'")&&storiesAdapter.includes(".is('archived_at',null)"),'HOVIYAT Stories feed must be based on non-expired and non-archived Supabase rows');
assert.ok(storiesAdapter.includes("_:'stories.allStories'")&&storiesAdapter.includes('peer_stories:[]')&&storiesAdapter.includes("console.warn('[HOVIYAT] story feed unavailable during startup:'"),'empty or temporarily unavailable Stories data must use the native empty feed shape and fail open for chat startup');
const themeAdapter=read('src/hoviyat/economyManager.ts');
assert.ok(bridge.includes("'setThemeParams'")&&themeAdapter.includes('setThemeParams(input:any)')&&themeAdapter.includes('HOVIYAT_THEME_PARAMS_INVALID'),'native app theme parameter updates must be handled by the HOVIYAT API manager and validated before use');
const startupPatch=repoRead('scripts/patch-telegram-web-k.mjs');
assert.ok(startupPatch.includes("value = value.replace(/telegram/gi, 'HOVIYAT');"),'English UI brand replacement must be case-insensitive');
assert.ok(startupPatch.includes(String.raw`"        .replace(/\\bTelegram\\b/gi, 'HOVIYAT');"`),'downloaded locale patch must preserve the \b regex boundary in generated TypeScript instead of inserting a backspace character');
assert.ok(startupPatch.includes(`source = source.replace('href="https://web.telegram.org/"', 'href="https://sadra915.github.io/hoviyat-88143/"');`),'the generated Vite document canonical URL must be rewritten from the upstream domain to HOVIYAT');
assert.ok(startupPatch.includes("patch('src/lib/lottie/lottieLoader.ts'")&&startupPatch.includes("].join('\\n');")&&!startupPatch.includes("].join('\\\\n');"),'Lottie patch must emit real newlines and never inject literal backslash-n sequences into TypeScript');

const bootstrapPatchStart=startupPatch.indexOf("patch('src/pages/bootstrapIm.ts'");
const bootstrapPatchEnd=startupPatch.indexOf("patch('src/components/avatarNew.tsx'",bootstrapPatchStart);
assert.ok(bootstrapPatchStart>=0&&bootstrapPatchEnd>bootstrapPatchStart,'HOVIYAT IM bootstrap patch boundaries must remain explicit');
const hoviyatBootstrapPatch=startupPatch.slice(bootstrapPatchStart,bootstrapPatchEnd);
const replacementStart=hoviyatBootstrapPatch.indexOf('const replacement = [');
const hoviyatBranchStart=hoviyatBootstrapPatch.indexOf("if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",replacementStart);
const hoviyatBranchEnd=hoviyatBootstrapPatch.indexOf('    "    return;",',hoviyatBranchStart);
assert.ok(replacementStart>=0&&hoviyatBranchStart>replacementStart&&hoviyatBranchEnd>hoviyatBranchStart,'the HOVIYAT-only bootstrap branch must be explicit');
const hoviyatBranch=hoviyatBootstrapPatch.slice(hoviyatBranchStart,hoviyatBranchEnd);
assert.ok(!hoviyatBranch.includes("pushToState('authState'"),'protected authState must be initialized only by Supabase workerless bootstrap, not mutated through the generic State RPC');
assert.ok(startupPatch.includes("detailNode.textContent=['مرحله: '+(window.__hoviyatBootStage||stage),kind,String(detail||'بدون جزئیات')].join(String.fromCharCode(10))"),'startup diagnostic script must generate valid JavaScript without raw newlines inside string literals');


function declaredArray(name) {
  const marker='export const '+name+'=';
  const start=bridge.indexOf(marker);
  if(start<0) throw new Error('Missing manager allowlist: '+name);
  const open=bridge.indexOf('[',start);
  const close=bridge.indexOf('] as const',open);
  if(open<0||close<0) throw new Error('Malformed manager allowlist: '+name);
  const section=bridge.slice(open,close);
  return [...section.matchAll(/'([^']+)'/g)].map(item=>item[1]);
}
function classMethods(file) {
  const source=read('src/hoviyat/'+file+'.ts');
  const methods=new Set();
  for(const line of source.split('\n')) {
    if(!line.startsWith('  ')||line.startsWith('    ')) continue;
    const opening=line.indexOf('(');
    if(opening<0) continue;
    const prefix=line.slice(2,opening).trim();
    const name=prefix.split(' ').pop();
    if(name&&/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) methods.add(name);
  }
  return methods;
}
const managerCoverage=[
  ['HOVIYAT_USER_MANAGER_METHODS','usersManager'],
  ['HOVIYAT_APP_PRIVACY_METHODS','privacyManager'],
  ['HOVIYAT_APP_ACCOUNT_METHODS','accountManager'],
  ['HOVIYAT_APP_THEMES_METHODS','themesManager'],
  ['HOVIYAT_APP_PAYMENT_METHODS','economyManager'],
  ['HOVIYAT_APP_GIFT_METHODS','economyManager'],
  ['HOVIYAT_APP_BOOST_METHODS','economyManager'],
  ['HOVIYAT_APP_PROFILE_METHODS','profileManager'],
  ['HOVIYAT_APP_CHAT_INVITE_METHODS','chatInvitesManager'],
  ['HOVIYAT_APP_API_METHODS','economyManager'],
  ['HOVIYAT_APP_STORIES_METHODS','storiesManager']
];
for(const [allowlist,file] of managerCoverage) {
  const methods=declaredArray(allowlist);
  const implemented=classMethods(file);
  const missing=methods.filter(method=>!implemented.has(method));
  assert.deepEqual(missing,[],allowlist+' contains methods that are not implemented by '+file);
}
function bridgeObjectMethods(manager) {
  const marker=manager+':[';
  const start=bridge.indexOf(marker);
  if(start<0) throw new Error('Missing bridge manager method list: '+manager);
  const open=bridge.indexOf('[',start);
  const close=bridge.indexOf(']',open);
  if(open<0||close<0) throw new Error('Malformed bridge manager method list: '+manager);
  return [...bridge.slice(open,close).matchAll(/'([^']+)'/g)].map(item=>item[1]);
}
const objectManagerCoverage=[
  ['appMessagesManager','messagesManager'],
  ['appChatsManager','chatsManager'],
  ['appNotificationsManager','notificationsManager'],
  ['filtersStorage','filtersManager'],
  ['dialogsStorage','dialogsManager'],
  ['appReactionsManager','messagesManager']
];
const routedObjectMethods=[
  {
    sourceManager:'appMessagesManager',
    method:'togglePeerMute',
    targetManager:'notificationsManager',
    targetMethod:'togglePeerMute',
    bridgeRoute:"if(methodName==='togglePeerMute') return await notificationsManager.togglePeerMute(args[0] as any);"
  }
];
for(const [manager,file] of objectManagerCoverage) {
  const methods=bridgeObjectMethods(manager);
  const implemented=classMethods(file);
  const missing=methods.filter(method=>{
    if(implemented.has(method)) return false;
    const route=routedObjectMethods.find(item=>item.sourceManager===manager&&item.method===method);
    if(!route) return true;
    return !classMethods(route.targetManager).has(route.targetMethod)||!bridge.includes(route.bridgeRoute);
  });
  assert.deepEqual(missing,[],manager+' contains methods without an adapter implementation or explicit routed destination');
}


const scheduledMediaAdapter=read('src/hoviyat/messagesManager.ts');
const scheduledMediaMigration=repoRead('supabase/migrations/20261228145151_hoviyat_scheduled_media_support.sql');
const mediaSizeMigration=repoRead('supabase/migrations/20261228145535_hoviyat_media_server_size_limit.sql');
assert.ok(mediaSizeMigration.includes('6291456')&&mediaSizeMigration.includes("metadata->>'size'")&&mediaSizeMigration.includes("'chat-media','group-media','channel-media'"),'private media buckets and the server-side Storage ownership check must enforce the same 6 MiB upload cap');

assert.ok(scheduledMediaAdapter.includes("rpc('hoviyat_schedule_media_message'")&&scheduledMediaAdapter.includes('hoviyat_media_url=row.media_url')&&!scheduledMediaAdapter.includes('HOVIYAT_SCHEDULED_MEDIA_NOT_SUPPORTED_YET'),'scheduled media must upload to private Storage, enqueue through the guarded RPC and render from scheduled history');
assert.ok(scheduledMediaMigration.includes('private.hoviyat_storage_media_owned')&&scheduledMediaMigration.includes("GRANT EXECUTE ON FUNCTION public.hoviyat_schedule_media_message")&&scheduledMediaMigration.includes('REVOKE ALL ON FUNCTION public.process_hoviyat_scheduled_messages(uuid[]) FROM PUBLIC,anon,authenticated'),'scheduled media creation must validate media ownership and keep the worker unavailable to client roles');
assert.ok(scheduledMediaMigration.includes('v_job.message_type')&&scheduledMediaMigration.includes('v_job.media_url')&&scheduledMediaMigration.includes('private.hoviyat_expired_media_queue'),'scheduled delivery must send the stored media type/URI and queue cancelled uploads for private Storage cleanup');


const deviceSecurityAdapter=read('src/hoviyat/deviceSecurity.ts');
assert.ok(deviceSecurityAdapter.includes("registerPlugin<HoviyatSecurityPlugin>('HoviyatSecurity')")&&deviceSecurityAdapter.includes('WindowManager.LayoutParams.FLAG_SECURE')===false,'web adapter must call the registered native plugin and must not pretend Android implementation runs in browser code');
assert.ok(deviceSecurityAdapter.includes("from('security_settings')")&&deviceSecurityAdapter.includes("'screenshot_shield'")&&deviceSecurityAdapter.includes('setSensitiveSurfaceProtection'),'screenshot protection must persist per account and support forced sensitive-surface protection');
assert.ok(deviceSecurityAdapter.includes('let protectionApplyQueue=Promise.resolve()')&&deviceSecurityAdapter.includes('applyProtectionSerial'),'native screenshot policy transitions must be serialized to avoid a late disable racing a forced Secret Chat shield');
const screenshotPatcher=repoRead('scripts/patch-telegram-web-k.mjs');
assert.ok(screenshotPatcher.includes('openHoviyatMiniApps')&&screenshotPatcher.includes('محافظت از تصویر صفحه')&&screenshotPatcher.includes("import('../../../hoviyat/deviceSecurity')"),'Web K settings must retain Mini Apps and expose the persisted screenshot shield');
assert.ok(screenshotPatcher.includes("@capacitor/core'] = '6.1.2'"),'Web K must pin Capacitor Core for the native security bridge');
const profileAdapter=read('src/hoviyat/profileManager.ts');
const managerBridge=read('src/hoviyat/managerBridge.ts');
assert.ok(managerBridge.includes('HOVIYAT_MANAGER_NETWORK_UNAVAILABLE')&&managerBridge.includes('hoviyat:manager-network-error'),'failed manager network requests must report the exact manager and method instead of a generic Promise TypeError');

assert.ok(bridge.includes("'getProfileByPeerId'")&&profileAdapter.includes('async getProfileByPeerId('),'native appProfileManager.getProfileByPeerId must be allowlisted and implemented in HOVIYAT');
assert.ok(managerBridge.includes("['appProfileManager',new Set<string>(HOVIYAT_APP_PROFILE_METHODS)]"),'the appProfileManager allowlist must be registered in the live HOVIYAT manager method map');
assert.ok(managerBridge.includes("if(managerName==='appProfileManager' && methodSets.get(managerName)?.has(methodName))")&&managerBridge.includes('return await method.apply(profileManager,args);'),'appProfileManager calls must dispatch to the HoviyatProfileManager instance rather than falling through to the unsupported-method error');
assert.ok(profileAdapter.includes("rpc('get_hoviyat_user_profile_full'")&&profileAdapter.includes('common_chats_count')&&profileAdapter.includes('this.fullProfiles.set(id,result)'),'user full profiles must use the privacy-aware server RPC and cache the authorized shared-chat result rather than reading the profiles table directly');
assert.ok(profileAdapter.includes('if(id===0) return undefined;')&&profileAdapter.includes("if(id===0) return 0;"),'the Telegram Web K NULL_PEER_ID sentinel must be treated as absence and never queried as HOVIYAT user 0');
const profilePatchSource=repoRead('scripts/patch-telegram-web-k.mjs');
const profileNullGuard=profilePatchSource.includes("treat the Web K NULL_PEER_ID sentinel as absence before requesting profiles or photos")
  && profilePatchSource.includes('if(!peerId) return undefined;')
  && profilePatchSource.includes('if(!peerId) return Promise.resolve(undefined);');
assert.ok(profileNullGuard,'native full profile, photo and refresh methods must short-circuit NULL_PEER_ID before a HOVIYAT RPC is dispatched');
assert.ok(bridge.includes("'getCachedProfileByPeerId'")&&profileAdapter.includes('HOVIYAT_PROFILE_NETWORK_UNAVAILABLE'),'cached full-profile lookup must be exposed and transient profile network failures must use a bounded, diagnosable retry');
const fullProfileRpcMigration=repoRead('supabase/migrations/20261228154500_hoviyat_user_full_profile_rpc.sql');
assert.ok(fullProfileRpcMigration.includes('profile_photo_visibility')&&fullProfileRpcMigration.includes('profile_visibility')&&fullProfileRpcMigration.includes('last_seen_visibility'),'full profile RPC must enforce server-side profile, photo and last-seen privacy');
assert.ok(!fullProfileRpcMigration.includes("'email'")&&!fullProfileRpcMigration.includes("'phone'")&&!fullProfileRpcMigration.includes("'secret_pubkey'"),'full profile RPC must not expose email, phone or secret public-key metadata');


const webkSecretManager=read('src/hoviyat/secretChatManager.ts');
const webkSecretUi=read('src/hoviyat/secretChatUi.ts');
const secretChatSettingsPatcher=repoRead('scripts/patch-telegram-web-k.mjs');
const secretChatListMigration=repoRead('supabase/migrations/20261229193000_hoviyat_secret_chat_member_profiles.sql');
const secretChatPeerMigration=repoRead('supabase/migrations/20261229194500_hoviyat_secret_chat_peer_identity.sql');
const secretChatPeerVolatilityFix=repoRead('supabase/migrations/20261229195000_fix_secret_chat_peer_lookup_volatility.sql');
assert.ok(webkSecretManager.includes("rpc('publish_secret_public_key'")&&webkSecretManager.includes("rpc('get_or_create_secret_chat'")&&webkSecretManager.includes("rpc('send_secret_message'")&&webkSecretManager.includes("rpc('delete_secret_chat'"),'Web K Secret Chat must use the existing server-validated key, create, send and delete RPCs');
assert.ok(webkSecretManager.includes("rpc('list_my_secret_chats'")&&webkSecretManager.includes("rpc('get_secret_chat_peer_identity_by_username'")&&webkSecretManager.includes("hoviyat-secret-peer-fp-v2:"),'Web K Secret Chat list and identity lookup must use restricted RPCs and the current manual-trust fingerprint namespace');
assert.ok(webkSecretManager.includes("name:'ECDH',namedCurve:'P-256'")&&webkSecretManager.includes("name:'AES-GCM'")&&webkSecretManager.includes("name:'HKDF'")&&webkSecretManager.includes('PROTOCOL_VERSION=3'),'Web K Secret Chat must use the compatible v3 ECDH/HKDF/AES-GCM envelope and keep its version explicit');
assert.ok(webkSecretManager.includes('hoviyatSupabase.auth.onAuthStateChange')&&webkSecretManager.includes('sharedSecretCache.clear()'),'Web K shared-secret memory cache must be cleared on account changes');
assert.ok(webkSecretUi.includes("setSensitiveSurfaceProtection('hoviyat-secret-chat-center',true)")&&webkSecretUi.includes('trustSecretChatPeerKey')&&webkSecretUi.includes('checkSecretChatPeerTrust')&&webkSecretUi.includes('بدون Double Ratchet'),'Web K Secret Chat UI must require Native sensitive-surface protection and manual peer fingerprint trust while disclosing the missing ratchet');
assert.ok(!webkSecretUi.includes('.innerHTML')&&webkSecretUi.includes('textContent'),'Secret Chat UI must render peer names and decrypted text as text, not untrusted HTML');
assert.ok(webkSecretUi.includes("usernameInput.type='text'")&&webkSecretUi.includes('نام کاربری هویت')&&webkSecretUi.includes('شماره تلفن لازم نیست'),'HOVIYAT Secret Chat must address peers by username and explicitly not request a phone number');
const secretChatTests=read('src/hoviyat/secretChatManager.test.ts');
assert.ok(secretChatTests.includes('rejects a phone number before any identity lookup'),'Secret Chat must reject phone-number addressing before making a backend request');
assert.ok(secretChatSettingsPatcher.includes('openHoviyatSecretChatCenter')&&secretChatSettingsPatcher.includes("HOVIYAT.SecretChats")&&secretChatSettingsPatcher.includes('openHoviyatMiniApps'),'Web K Settings must expose Secret Chat without removing the HOVIYAT Mini Apps row');
assert.ok(secretChatListMigration.includes('auth.uid()')&&secretChatListMigration.includes('secret_chats')&&secretChatListMigration.includes('peer.display_name')&&secretChatListMigration.includes('REVOKE ALL ON FUNCTION public.list_my_secret_chats() FROM PUBLIC, anon, authenticated'),'Secret Chat peer directory must be participant-scoped and expose only minimal identity fields');
assert.ok(secretChatPeerMigration.includes('p.secret_pubkey')&&secretChatPeerMigration.includes('secret_key_lookup')&&secretChatPeerMigration.includes('20')&&secretChatPeerMigration.includes('blocked_users')&&secretChatPeerMigration.includes('REVOKE ALL ON FUNCTION public.get_secret_chat_peer_identity_by_username(text) FROM PUBLIC, anon, authenticated'),'Secret Chat peer-key lookup must be exact-username, rate-limited, block-aware and authenticated-only');
assert.ok(secretChatPeerVolatilityFix.includes('VOLATILE')&&secretChatPeerVolatilityFix.includes('INSERT INTO public._rate_events'),'rate-limited Secret Chat peer-key lookup must remain VOLATILE because it writes its rate event');

const miniAppPatcher=repoRead('scripts/patch-telegram-web-k.mjs');
const miniAppUi=read('src/hoviyat/miniAppsUi.ts');
const miniAppBridge=repoRead('supabase/functions/hoviyat-miniapp-bridge/index.ts');
const miniAppRestoreMigration=repoRead('supabase/migrations/20261229173700_restore_hoviyat_first_party_mini_apps.sql');
const miniAppFinalRestoreMigration=repoRead('supabase/migrations/20261229173952_restore_hoviyat_first_party_mini_apps.sql');
const miniAppHistoryMigration=repoRead('supabase/migrations/20261229172226_retire_hoviyat_first_party_mini_apps.sql');
assert.ok(miniAppPatcher.includes('openHoviyatMiniApps')&&miniAppPatcher.includes('HOVIYAT.MiniApps'),'the HOVIYAT Mini App launcher must be injected into Settings on every Original Web K build');
assert.ok(miniAppUi.includes("rpc('get_hoviyat_mini_apps'")&&miniAppUi.includes("rpc('launch_hoviyat_mini_app'")&&miniAppUi.includes('HOVIYAT_MINIAPP_INIT'),'the Mini App catalogue, launch session and host bridge must be present in the frontend adapter');
assert.ok(miniAppBridge.includes('SUPABASE_SERVICE_ROLE_KEY')&&miniAppBridge.includes('resolve_hoviyat_mini_app_session')&&miniAppBridge.includes('MINI_APP_SESSION_INVALID_OR_EXPIRED')&&!miniAppBridge.includes('HOVIYAT_MINIAPP_DISABLED'),'the authenticated Mini App Edge API must validate session tokens and origins instead of returning a retired response');
assert.ok(miniAppRestoreMigration.includes('GRANT EXECUTE ON FUNCTION public.get_hoviyat_mini_apps() TO authenticated')&&miniAppRestoreMigration.includes('GRANT EXECUTE ON FUNCTION public.resolve_hoviyat_mini_app_session(text,text) TO service_role'),'the Mini App restore migration must restore role-separated frontend and Edge API permissions');
assert.ok(miniAppFinalRestoreMigration.includes('GRANT EXECUTE ON FUNCTION public.get_hoviyat_mini_apps() TO authenticated')&&miniAppFinalRestoreMigration.includes('GRANT EXECUTE ON FUNCTION public.resolve_hoviyat_mini_app_session(text,text) TO service_role')&&!/DROP TABLE|TRUNCATE TABLE/i.test(miniAppFinalRestoreMigration),'the final Mini App migration must retain the catalogue and service-role bridge grants without deleting Mini App data');
assert.ok(miniAppHistoryMigration.includes('SET status=')&&miniAppHistoryMigration.includes('REVOKE ALL ON FUNCTION'),'retain the historical retirement migration for auditability; the later restore migration must override only its access changes');
assert.ok(!miniAppUi.includes('SUPABASE_SERVICE_ROLE_KEY')&&!miniAppUi.includes('service_role'),'the frontend Mini App launcher must never embed service-role credentials');
assert.ok(webAppUi.includes('web_app_close')&&webAppUi.includes('sendWebViewData'),'the upstream Telegram Web App user interface must remain enabled');


const peerSemantics=read('src/hoviyat/peerSemantics.ts');
const peerBridge=read('src/hoviyat/managerBridge.ts');
assert.ok(peerSemantics.includes('resolveHoviyatDialogKind')&&peerSemantics.includes('normalizeHoviyatPeerRestrictions')&&peerSemantics.includes('isHoviyatSavedDialog'),'peer semantics helper must implement Web K dialog kinds, restrictions and Saved Messages');
assert.ok(peerBridge.includes('getHoviyatSelfPeerId')&&peerBridge.includes('hasHoviyatPeerFlag')&&peerBridge.includes('normalizeHoviyatPeerRestrictions'),'peer manager bridge must call the semantics helper and cache the authenticated self peer ID');
assert.ok(!peerBridge.includes("if(methodName==='isSavedDialog') return false;")&&!peerBridge.includes("if(methodName==='isMonoforum') return false;")&&!peerBridge.includes("if(methodName==='getPeerRestrictions') return undefined;"),'known Peer manager hardcoded stubs must not return after the HOVIYAT semantics port');
console.log('HOVIYAT Web K + Admin source patch audit PASS');
