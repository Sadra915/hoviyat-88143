import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const sourceRoot = path.resolve(process.argv[2] || '');
if(!process.argv[2]) throw new Error('Pass the patched Telegram Web K source root.');
const read = file => fs.readFileSync(path.join(sourceRoot,file),'utf8');
const patcher=fs.readFileSync(path.resolve(process.cwd(),'scripts/patch-telegram-web-k.mjs'),'utf8');

const proxy=read('src/lib/getProxiedManagers.ts');
const api=read('src/lib/apiManagerProxy.ts');
const index=read('src/index.ts');
const bridge=read('src/hoviyat/managerBridge.ts');
const users=read('src/hoviyat/usersManager.ts');
const dialogsAdapter=read('src/hoviyat/dialogsManager.ts');

assert.ok(proxy.includes('dispatchHoviyatManager'),'proxied manager calls must route to HOVIYAT');
assert.ok(proxy.indexOf('dispatchHoviyatManager')<proxy.indexOf("apiManagerProxy.invoke('manager'"),'HOVIYAT branch must run before Telegram transport');
assert.ok(api.includes("VITE_HOVIYAT_MODE !== 'true'"),'worker/Service Worker/crypto worker registration must be disabled');
assert.ok(api.includes('buildHoviyatWorkerlessStates'),'Supabase state bootstrap must be used');
assert.ok(api.includes('HOVIYAT_DIRECT_WORKER_CALL_DISABLED'),'direct Telegram worker invokes must fail closed');
assert.ok(index.includes('ensureHoviyatAuthenticated'),'the UI must use Supabase Auth');
assert.ok(index.includes("if(!isHoviyatMode) await checkLastActiveAccountFromTMe()"),'Telegram t.me account restore must be disabled');
assert.ok(bridge.includes('HOVIYAT_UNSUPPORTED_MANAGER_METHOD'),'unsupported manager methods must reject');
assert.ok(users.includes('resolve_hoviyat_peer_ids')&&users.includes('get_hoviyat_peer_users'),'user identity reads must use Supabase RPCs');
assert.ok(dialogsAdapter.includes(".from('chats')")&&dialogsAdapter.includes(".from('groups')")&&dialogsAdapter.includes(".from('channels')"),'dialog list must read all HOVIYAT conversation tables');

const background=read('src/components/sidebarLeft/tabs/background.tsx');
const wallpaperPreview=read('src/components/popups/chatWallPaperPreview.tsx');
assert.ok(background.includes('prepareHoviyatWallPaperUpload')&&background.includes('onReady((wallPaper as any).hoviyat_url)'),'the original wallpaper picker must upload and preview through HOVIYAT Storage');
assert.ok(wallpaperPreview.includes('discardHoviyatWallPaperUpload'),'cancelled wallpaper uploads must be removed from HOVIYAT Storage');
const settings=read('src/components/sidebarLeft/tabs/settings.tsx');
const webAppUi=read('src/components/webApp.tsx');
assert.ok(settings.includes('makeSubTabConfig')&&settings.includes('onDevicesClick')&&settings.includes('openHoviyatMiniApps'),'preserve original Web K Settings and add the native HOVIYAT Mini Apps entry');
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
const emailAuth=read('src/hoviyat/emailAuth.ts');
const phoneIdentity=read('src/hoviyat/phoneIdentity.ts');
const dialogs=read('src/hoviyat/dialogsManager.ts');
const messageAdapter=read('src/hoviyat/messagesManager.ts');
const mediaAdapter=read('src/hoviyat/messagesManager.ts');
assert.ok(mediaAdapter.includes('uploadConversationMedia')&&mediaAdapter.includes('createSignedUrls'),'private media must upload to Supabase Storage and use signed URLs on read');
assert.ok(mediaAdapter.includes("info.kind==='user'?'chat':info.kind")&&mediaAdapter.includes("conversationKey+'/'+selfUuid+'/"),'private chat uploads must be stored under the actual chat id and uploader UUID');
assert.ok(mediaAdapter.includes("p_type:type")&&mediaAdapter.includes('HOVIYAT_MEDIA_BYTES_REQUIRED'),'media sends must use real HOVIYAT message RPCs and reject foreign Telegram document IDs without bytes');
assert.ok(bridge.includes("'sendFile'"),'the existing Web K sendFile control must dispatch through HOVIYAT');
assert.ok(patcher.includes("render Supabase-backed HOVIYAT media")&&patcher.includes("case 'messageMediaUnsupported'"),'the original Web K bubble must render signed HOVIYAT media rather than an unsupported-media plate');

const readManager=read('src/hoviyat/messagesManager.ts');
assert.ok(readManager.includes("select('last_read')")&&readManager.includes('readMarkerAt'),'private and group read markers must be loaded from existing conversation rows');
assert.ok(readManager.includes('calculateReadMax')&&!readManager.includes('getInboxReadMaxId(_peerId:number):number { return 0; }'),'read max IDs must not be hardcoded to zero');

const phonePrivacy=read('src/components/sidebarLeft/tabs/privacy/phoneNumber.tsx');
assert.ok(phoneIdentity.includes("auth.updateUser({phone})")&&phoneIdentity.includes("type:'phone_change'"),'existing HOVIYAT account must support verified Supabase phone linking');
assert.ok(phoneIdentity.includes("get_my_phone_verification_status")&&phonePrivacy.includes('requestHoviyatPhoneVerification')&&phonePrivacy.includes('verifyHoviyatPhoneNumber'),'phone identity must be verified and read through the existing privacy phone page');
assert.ok(phonePrivacy.includes('privacy-tab')&&phonePrivacy.includes('PhoneNumber'),'the original phone privacy route must remain the host for phone linking');

const reactionManager=read('src/hoviyat/messagesManager.ts');
assert.ok(reactionManager.includes("import Emoji from '@config/emoji'")&&reactionManager.includes('Object.keys(Emoji)'),'the original built-in emoji index must supply the complete HOVIYAT reaction catalogue');
assert.ok(reactionManager.includes('assets/img/emoji/')&&reactionManager.includes('hoviyatEmojiUrl'),'built-in reaction assets must be rendered locally without Telegram sticker documents');
assert.ok(reactionManager.includes("state_key:'recentReactions'")&&reactionManager.includes("from('hoviyat_webk_state')"),'recent reactions must persist in the existing user state table');
assert.ok(reactionManager.includes('getQuickReactionOptions')&&reactionManager.includes('setDefaultReaction'),'the existing quick-reaction settings must work through HOVIYAT state');
assert.ok(reactionManager.includes('dispatchHoviyatStateManager(\'setByKey\''),'the selected quick reaction must persist in the existing HOVIYAT settings object');
assert.ok(bridge.includes('getQuickReactionOptions')&&bridge.includes('setDefaultReaction'),'quick-reaction methods must be allowlisted by the central manager bridge');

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
assert.ok(logo.includes('#f47721')&&logo.includes('>ه</text>'),'HOVIYAT orange logo asset must be installed');
assert.ok(avatar.includes('hoviyat-service-avatar')&&avatar.includes('SERVICE_PEER_ID')&&avatar.includes('HOVIYAT_SERVICE_LOGO'),'service avatar must render the bundled HOVIYAT logo');
assert.ok(bundledLogo.includes('#f47721')&&bundledLogo.includes('>ه</text>'),'bundled HOVIYAT logo SVG must exist inside the Vite source graph');
assert.ok(authGate.includes('record_hoviyat_login_event'),'login must create the HOVIYAT system event');
assert.ok(authGate.includes('record_hoviyat_login_event')&&authGate.includes('sync_hoviyat_device_session'),'device sessions and login history must use HOVIYAT backend RPCs');
assert.ok(authGate.includes('signInWithHoviyatEmail')&&authGate.includes('signUpWithHoviyatEmail'),'email/password auth must be used by the app startup gate');
assert.ok(emailAuth.includes('signInWithPassword')&&emailAuth.includes("auth.signUp("),'email/password login and signup must use Supabase Auth');
assert.ok(emailAuth.includes('auth.resend(')&&emailAuth.includes("type:'signup'"),'confirmation resend must use Supabase Auth');
assert.ok(emailAuth.includes('resetPasswordForEmail')&&emailAuth.includes('updateUser({password}'),'password recovery must use Supabase Auth');
assert.ok(!authGate.includes("functions.invoke('hoviyat-device-auth'")&&!authGate.includes('ensureSilentDeviceIdentity'),'startup must not create silent synthetic users');
assert.ok(authGate.includes('hv-auth-login')&&authGate.includes('hv-auth-signup')&&authGate.includes('hv-resend'),'the existing HOVIYAT email flow must cover login, signup and resend');
assert.ok(authGate.includes('hoviyat-email-auth')&&authGate.includes('background:radial-gradient(ellipse at 50% 0')&&!authGate.includes("panel.style.cssText='position:fixed;inset:0;z-index:2147483647"),'auth errors must not use the broken orange full-screen failure panel');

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
assert.ok(read('src/components/sidebarLeft/tabs/settings.tsx').includes('openHoviyatMiniApps'),'HOVIYAT Mini Apps must be reachable from the original Settings page');
assert.ok(read('src/hoviyat/miniAppsUi.ts').includes('HOVIYAT_MINIAPP_MAIN_BUTTON_CLICK'),'the host Mini App bridge must process first-party main-button actions');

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
assert.ok(!localeValues.some(value=>value.includes('Telegram')||value.includes('telegram.org')||value.includes('t.me/')),'active English UI values must not mention Telegram or its URLs');
assert.ok(locale.includes('Bot automation is not available in this HOVIYAT build yet.'),'Telegram-only bot automation must not be presented as an active HOVIYAT feature');

const langPackSource=read('src/lib/langPack.ts');
assert.ok(langPackSource.includes('HOVIYAT: downloaded translation packs must use our product identity too.'),'downloaded locale packs must pass through the HOVIYAT brand transformer');
assert.ok(langPackSource.includes('HOVIYAT: downloaded translation packs must use our product identity too.')&&langPackSource.includes('input = input'),'downloaded locale strings must pass through the brand replacement stage');

const loginLocale=read('src/langSign.ts');
const loginValues=loginLocale.split(String.fromCharCode(10)).filter(line=>!line.trimStart().startsWith('//')).map(line=>{
  const colon=line.indexOf(": ");
  if(colon<0) return '';
  const quote=line[colon+2];
  if(quote!=="'" && quote!=='"') return '';
  const close=line.lastIndexOf(quote);
  return close>colon+2 ? line.slice(colon+3,close) : '';
});
assert.ok(!loginValues.some(value=>value.includes('Telegram')||value.includes('telegram')),'the dedicated login/recovery text must be rebranded to HOVIYAT');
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


assert.ok(authGate.includes('signInWithHoviyatEmail')&&authGate.includes('signUpWithHoviyatEmail'),'Web K must require email and password for new sessions');
assert.ok(authGate.includes('hv-auth-login')&&authGate.includes('hv-auth-signup')&&authGate.includes('hv-auth-recovery'),'email login, signup and password recovery forms must exist');
assert.ok(!authGate.includes("functions.invoke('hoviyat-device-auth'")&&!authGate.includes('ensureSilentDeviceIdentity'),'synthetic device account creation must be retired from Web K startup');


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

console.log('HOVIYAT Web K source patch audit PASS');
