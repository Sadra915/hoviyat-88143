import {hoviyatSupabase} from './supabaseClient';
import {HoviyatUsersManager} from './usersManager';
import {HoviyatDialogsManager} from './dialogsManager';
import {HoviyatMessagesManager} from './messagesManager';
import {dispatchHoviyatStateManager} from './stateStore';
import {HoviyatFiltersManager} from './filtersManager';
import {HoviyatNotificationsManager} from './notificationsManager';
import {HoviyatPrivacyManager} from './privacyManager';
import {HoviyatAccountManager} from './accountManager';
import {HoviyatThemesManager} from './themesManager';
import {HoviyatEconomyManager} from './economyManager';
import {HoviyatChatsManager} from './chatsManager';
import {HoviyatChatInvitesManager} from './chatInvitesManager';
import {HoviyatProfileManager} from './profileManager';
import {HoviyatStoriesManager} from './storiesManager';
import {HoviyatEmojiManager} from './emojiManager';
import {HoviyatTimeManager} from './timeManager';
import {HoviyatApiManager} from './apiManager';
import {HoviyatSeamlessLoginManager} from './seamlessLoginManager';
import {hasHoviyatPeerFlag,isHoviyatSavedDialog,normalizeHoviyatPeerRestrictions,resolveHoviyatDialogKind} from './peerSemantics';

export class HoviyatUnsupportedManagerMethodError extends Error {
  readonly code='HOVIYAT_UNSUPPORTED_MANAGER_METHOD';
  constructor(managerName:string,methodName:string){
    super('HOVIYAT backend method is not ported: '+managerName+'.'+methodName);
    this.name='HoviyatUnsupportedManagerMethodError';
  }
}

export const HOVIYAT_USER_MANAGER_METHODS=[
  'getSelf','getUser','getUsers','getApiUsers','resolveUsername','resolveUserByUsername',
  'hasUser','isContact','isRegularUser','isNonContactUser','isBot','getUserStatus',
  'getUserStatusForSort','isUserOnlineVisible','getUserSearchText','getContacts',
  'getContactsPeerIds','syncPhoneContacts','getBlocked','toggleBlock','updateMyOnlineStatus','getUserString','getUserId','getHoviyatUserUuid'
] as const;

export const HOVIYAT_DIALOG_MANAGER_METHODS={
  dialogsStorage:['getDialogs','getFolderDialogs','getFolder','getFolderUnreadCount','getPinnedOrderForFilter','isDialogsLoaded','isDialogPinned','getDialogIndex'],
  appMessagesManager:[
    'fillConversations','getDialogOnly','getHistory','getMessageByPeer','getMessageById','togglePeerMute',
    'getConversationPreviews','loadConversationPreviews','sendText','sendMedia','sendFile','sendGrouped','editMessage','deleteMessages',
    'getScheduledMessages','getScheduledHistory','getScheduledMessageByPeer','deleteScheduledMessages','sendScheduledMessages',
    'forwardMessages',
    'readHistory','readMessages','getInboxReadMaxId','getReadMaxIdIfUnread',
    'isDialogUnread','getDialogUnreadCount','canEditMessage','canDeleteMessage'
  ],
  appChatsManager:[
    'getChat','getChatInputPeer','getChannelInput','getChannelInputPeer','getInputPeer','getChats','hasChat',
    'saveApiChat','saveApiChats','getAdminedPublicChannels','createChannel','inviteToChannel','createChat',
    'joinChannel','joinChat','leaveChannel','addToChat','addChatUser','deleteChatUser','leaveChat','leave',
    'delete','deleteChannel','deleteChat','processChatInviteJoinResult','isCommunity','isBroadcastGroup','isLikeGroup',
    'isBroadcast','isChannel','isForum','isMegagroup','isInChat','hasRights',
    'canBoostsLiftRestriction','isRestrictionLiftedByBoosts','canManageDirectMessages',
    'editTitle','editAbout','editPhoto','setExistingPhoto','deletePhoto','updateUsername','makeChannelPrivate','editChatDefaultBannedRights','editAdmin',
    'editBanned','clearChannelParticipantBannedRights','kickFromChannel','kickFromChat','deleteChatUser',
    'editParticipantRank','setChatAvailableReactions','updateChannelPaidMessagesPrice',
    'toggleParticipantsHidden','togglePreHistoryHidden','toggleSignatures','toggleJoinToSend','toggleJoinRequest',
    'toggleForum','toggleAntiSpam','toggleViewForumAsMessages','toggleAutotranslation','setGroupStickerSet',
    'toggleSlowMode','toggleNoForwards','setDiscussionGroup','getGroupsForDiscussion','isPublic',
    'setBoostsToUnblockRestrictions','hideChatJoinRequest','hideAllChatJoinRequests'
  ],
  appReactionsManager:[
    'sendReaction','getAvailableReactions','getActiveAvailableReactions','getAvailableReactionsForPeer',
    'getAvailableReactionsByMessage','getQuickReaction','getReactionCached','getReaction',
    'getTopReactions','getRecentReactions','getSavedReactionTags','getTagReactions','getMessagesReactions',
    'isPaidReactionAvailable','resetAvailableReactions','clearRecentReactions'
  ],
  appPeersManager:[
    'getPeer','getPeerId','getPeerString','getPeerActiveUsernames','getPeerSearchText','getPeerUsername',
    'getPeerPhoto','getPeerRestrictions','isAnyGroup','isBot','isBroadcast','isBroadcastGroup',
    'isChannel','isContact','isForum','isLikeGroup','isMegagroup','isMonoforum','isPeerRestricted',
    'isSavedDialog','noForwards','getDialogType','canManageDirectMessages','canPinMessage',
    'getPeerMigratedTo','peerId'
  ],
  appNotificationsManager:[
    'getNotifyPeerTypeSettings','getNotifySettings','isMuted','isPeerLocalMuted','isPeerLocalSoundOff',
    'isPeerSoundOff','setPeerSoundOff','editNotifySettings','updateNotifySettings',
    'generateLocalNotifySettingsUpdate','getNotifyExceptions','resetNotifySettings',
    'resetPeersNotifySettings','getContactSignUpNotification','setContactSignUpNotification',
    'getReactionsNotifySettings','setReactionsNotifySettings','getStoryReactionNotifySettings',
    'isPeerStoriesMuted','toggleStoriesMute'
  ],
  filtersStorage:[
    'getDialogFiltersToStart','getDialogFilters','getFilter','getFilters','syncDialogFilters',
    'getSuggestedDialogsFilters','testDialogForFilter','saveDialogFilter','createDialogFilter',
    'updateDialogFilter','updateDialogFiltersOrder','getOutputDialogFilter','toggleDialogPin',
    'toggleDialogsPin','reorderPinnedDialogs','isFilterIdAvailable'
  ]
} as const;

export const HOVIYAT_APP_PRIVACY_METHODS=[
  'getPrivacy','setPrivacy','getGlobalPrivacySettings','setGlobalPrivacySettings',
  'getDefaultAutoDeletePeriod','setDefaultAutoDeletePeriod','getAutoDeletePeriodFor','setAutoDeletePeriodFor',
  'getContentSettings','setContentSettings','isSensitiveBlocked','getIgnoredRestrictionReasons','notifyAgeVerified'
] as const;

export const HOVIYAT_APP_ACCOUNT_METHODS=[
  'getAuthorizations','getUnconfirmedAuthorizations','getAuthorizationTTL','setAuthorizationTTL','getAccountTTL','setAccountTTL',
  'resetAuthorization','resetAuthorizations','changeAuthorizationSettings','confirmUnconfirmedAuthorization',
  'syncCurrentDeviceSession','getAuthorizationSessionStatus'
] as const;

export const HOVIYAT_APP_THEMES_METHODS=[
  'saveWallPaper','getWallPaper','getInputWallPaper','getWallPaperById','getWallPaperBySlug',
  'getWallPapers','getThemes','setChatWallPaper','setChatTheme','getUniqueGiftChatThemes'
] as const;

export const HOVIYAT_APP_PAYMENT_METHODS=[
  'getCachedStarsStatus','getStarsStatus','getStarsStatusTon','getPeerStarsStatus',
  'getStarsTransactions','getStarsTransactionsByID','getStarsSubscriptions',
  'getStarsTopupOptions','getStarsGiftOptions','getPremiumPromo',
  'getPremiumGiftCodeOptions','reportPremiumPromoShown','reportPremiumPromoAccepted',
  'createPremiumPurchaseRequest','purchasePremiumWithStars','createStarsTopupRequest','sendGift','giftPremium'
] as const;

export const HOVIYAT_APP_GIFT_METHODS=[
  'getStarGiftOptions','getPremiumGiftOptions','getProfileGifts','getPinnedGifts',
  'getGiftBySlug','getSavedGiftBySlug','getChatGiftNotifications',
  'toggleChatGiftNotifications','checkCanSendGift','wrapGift','wrapGiftFromMessage'
] as const;

export const HOVIYAT_APP_BOOST_METHODS=[
  'saveBoost','saveBoosts','getBoostsList','getMyBoosts','getBoostsStatus','applyBoost'
] as const;

export const HOVIYAT_APP_PROFILE_METHODS=[
  'getProfile','getProfileByPeerId','getCachedProfileByPeerId','getCachedFullChat','getCachedFullChats','getChatFull','getChannelFull','getParticipants',
  'getParticipant','getParticipantOrMissing','getChannelParticipants','getChatInviteLink',
  'setCachedChatInvite','modifyCachedFullChat','toggleNoForwards','canViewStatistics','applyParticipantRank'
] as const;

export const HOVIYAT_APP_CHAT_INVITE_METHODS=[
  'exportChatInvite','checkChatInvite','importChatInvite','getExportedChatInvites',
  'editExportedChatInvite','deleteRevokedExportedChatInvites','deleteExportedChatInvite',
  'getAdminsWithInvites','getChatInviteImporters','reloadPendingJoinRequests','saveChatInvite'
] as const;

export const HOVIYAT_APP_API_METHODS=['getConfig','getAppConfig','getThemeParams','setThemeParams','getPeerColors','getPeerProfileColors','getTimezonesList'] as const;

export const HOVIYAT_APP_STORIES_METHODS=['hasArchive','getAllStories','getPinnedStories','getStealthMode'] as const;
export const HOVIYAT_APP_EMOJI_METHODS=['prepareAndSearchEmojis','getEmojiVariants','saveEmojiVariant','getRecentEmojis','modifyRecentEmoji','pushRecentEmoji','deleteRecentEmoji','getCustomEmojiDocuments','getCachedCustomEmojiDocuments','getCustomEmojiDocument','getCustomEmojis','getEmojiGroups','searchCustomEmoji'] as const;
export const HOVIYAT_APP_SEAMLESS_LOGIN_METHODS=['getWebAuthorizations','resetWebAuthorization','resetWebAuthorizations','requestUrlAuth','acceptUrlAuth'] as const;
export const HOVIYAT_TIME_MANAGER_METHODS=['getServerTime','getServerTimeOffset','toServerTime'] as const;

const usersManager=new HoviyatUsersManager(hoviyatSupabase);
const dialogsManager=new HoviyatDialogsManager(hoviyatSupabase,usersManager);
const messagesManager=new HoviyatMessagesManager(hoviyatSupabase,usersManager,dialogsManager);
const filtersManager=new HoviyatFiltersManager(dialogsManager,usersManager);
const notificationsManager=new HoviyatNotificationsManager(dialogsManager,usersManager);
const privacyManager=new HoviyatPrivacyManager(hoviyatSupabase);
const accountManager=new HoviyatAccountManager(hoviyatSupabase);
const themesManager=new HoviyatThemesManager(hoviyatSupabase);
const economyManager=new HoviyatEconomyManager(hoviyatSupabase);
const chatsManager=new HoviyatChatsManager(hoviyatSupabase,dialogsManager,usersManager);
const chatInvitesManager=new HoviyatChatInvitesManager(hoviyatSupabase,dialogsManager,usersManager);
const profileManager=new HoviyatProfileManager(hoviyatSupabase,dialogsManager,usersManager,chatsManager,chatInvitesManager);
const storiesManager=new HoviyatStoriesManager(hoviyatSupabase);
const emojiManager=new HoviyatEmojiManager();
const seamlessLoginManager=new HoviyatSeamlessLoginManager(accountManager);
const timeManager=new HoviyatTimeManager();
const apiManager=new HoviyatApiManager(economyManager);

let selfPeerIdPromise:Promise<number>|null=null;
async function getHoviyatSelfPeerId():Promise<number> {
  if(!selfPeerIdPromise) {
    selfPeerIdPromise=usersManager.getSelf().then(user=>Number(user.id)).catch(error=>{
      selfPeerIdPromise=null;
      throw error;
    });
  }
  return selfPeerIdPromise;
}
hoviyatSupabase.auth.onAuthStateChange(()=>{
  selfPeerIdPromise=null;
});
const methodSets=new Map<string,Set<string>>([
  ...Object.entries(HOVIYAT_DIALOG_MANAGER_METHODS).map(([name,methods])=>[name,new Set<string>(methods)] as [string,Set<string>]),
  ['appPrivacyManager',new Set<string>(HOVIYAT_APP_PRIVACY_METHODS)],
  ['appAccountManager',new Set<string>(HOVIYAT_APP_ACCOUNT_METHODS)],
  ['appThemesManager',new Set<string>(HOVIYAT_APP_THEMES_METHODS)],
  ['appPaymentsManager',new Set<string>(HOVIYAT_APP_PAYMENT_METHODS)],
  ['appGiftsManager',new Set<string>(HOVIYAT_APP_GIFT_METHODS)],
  ['appBoostsManager',new Set<string>(HOVIYAT_APP_BOOST_METHODS)],
  ['appChatInvitesManager',new Set<string>(HOVIYAT_APP_CHAT_INVITE_METHODS)],
  ['appProfileManager',new Set<string>(HOVIYAT_APP_PROFILE_METHODS)],
  ['appStoriesManager',new Set<string>(HOVIYAT_APP_STORIES_METHODS)],
  ['appEmojiManager',new Set<string>(HOVIYAT_APP_EMOJI_METHODS)],
  ['appSeamlessLoginManager',new Set<string>(HOVIYAT_APP_SEAMLESS_LOGIN_METHODS)],
  ['timeManager',new Set<string>(HOVIYAT_TIME_MANAGER_METHODS)],
  ['apiManager',new Set<string>(HOVIYAT_APP_API_METHODS)]
]);
const userMethodSet=new Set<string>(HOVIYAT_USER_MANAGER_METHODS);

async function callHoviyatMethod(managerName:string,methodName:string,args:unknown[]):Promise<unknown>{
  if(managerName==='appStateManager') return await dispatchHoviyatStateManager(methodName,args);
  if(managerName==='appPrivacyManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(privacyManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(privacyManager,args);
  }
  if(managerName==='appAccountManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(accountManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(accountManager,args);
  }
  if(managerName==='appThemesManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(themesManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(themesManager,args);
  }
  if(managerName==='apiManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(apiManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(apiManager,args);
  }
  if(
    (managerName==='appPaymentsManager'||managerName==='appGiftsManager'||managerName==='appBoostsManager')
    && methodSets.get(managerName)?.has(methodName)
  ) {
    const method=(economyManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(economyManager,args);
  }
  if(managerName==='appProfileManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(profileManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(profileManager,args);
  }
  if(managerName==='appStoriesManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(storiesManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(storiesManager,args);
  }
  if(managerName==='appEmojiManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(emojiManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(emojiManager,args);
  }
  if(managerName==='appSeamlessLoginManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(seamlessLoginManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(seamlessLoginManager,args);
  }
  if(managerName==='timeManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(timeManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(timeManager,args);
  }
  if(managerName==='appChatInvitesManager' && methodSets.get(managerName)?.has(methodName)) {
    const method=(chatInvitesManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(chatInvitesManager,args);
  }
  if(managerName==='rootScope' && methodName==='getPremium'){
    const {data,error}=await hoviyatSupabase.rpc('get_my_economy');
    if(error) throw error;
    return Boolean((data as any)?.premium_active);
  }
  if(managerName==='appUsersManager' && userMethodSet.has(methodName)){
    const method=(usersManager as any)[methodName];
    if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
    return await method.apply(usersManager,args);
  }
  if(methodSets.get(managerName)?.has(methodName)){
    if(managerName==='dialogsStorage') return await (dialogsManager as any)[methodName](...args);
    if(managerName==='appMessagesManager'){
      if(methodName==='togglePeerMute') return await notificationsManager.togglePeerMute(args[0] as any);
      const method=(messagesManager as any)[methodName];
      if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
      return await method.apply(messagesManager,args);
    }
    if(managerName==='appReactionsManager'){
      const method=(messagesManager as any)[methodName];
      if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
      return await method.apply(messagesManager,args);
    }
    if(managerName==='appChatsManager'){
      const method=(chatsManager as any)[methodName];
      if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
      return await method.apply(chatsManager,args);
    }
    if(managerName==='appPeersManager'){
      const value=args[0] as any;
      const peerId = (input:unknown):number|undefined => {
        if(typeof input==='number' && Number.isSafeInteger(input) && input!==0) return input;
        if(typeof input==='string' && /^-?\d+$/.test(input)) {
          const n=Number(input); return Number.isSafeInteger(n)&&n!==0?n:undefined;
        }
        if(input && typeof input==='object') {
          const p=input as any;
          if(p._==='peerUser') return Number(p.user_id);
          if(p._==='peerChat') return -Number(p.chat_id);
          if(p._==='peerChannel') return -Number(p.channel_id);
          if(typeof p.peerId==='number') return p.peerId;
          if(typeof p.id==='number') return p.id;
        }
        return undefined;
      };
      const id=peerId(value);
      const chat=id===undefined?undefined:dialogsManager.getChat(id);
      if(methodName==='getPeer') {
        if(id===undefined) return undefined;
        return id>0 ? await usersManager.getUser(id) : chat;
      }
      if(methodName==='getPeerId'||methodName==='peerId') return id;
      if(methodName==='getPeerString') {
        if(id===undefined) return '';
        return id>0 ? usersManager.getUserString(id) : (id<=0?'c'+Math.abs(id):'');
      }
      if(methodName==='getPeerUsername') {
        if(id===undefined) return undefined;
        if(id>0) return (await usersManager.getUser(id))?.username;
        return (chat as any)?.username;
      }
      if(methodName==='getPeerActiveUsernames') {
        if(id===undefined) return [];
        const username=id>0 ? (await usersManager.getUser(id))?.username : (chat as any)?.username;
        return username ? [username] : [];
      }
      if(methodName==='getPeerSearchText') {
        if(id===undefined) return '';
        if(id>0) return usersManager.getUserSearchText(id);
        return String((chat as any)?.title||'');
      }
      if(methodName==='getPeerPhoto') return chat?.photo || (value as any)?.photo;
      if(methodName==='getPeerRestrictions') {
  const peer=id===undefined?undefined:id>0?await usersManager.getUser(id):chat;
  return normalizeHoviyatPeerRestrictions(peer);
}
      if(methodName==='isAnyGroup') return Boolean(chat?._==='chat'||(chat?._==='channel'&&(chat as any).pFlags?.megagroup));
      if(methodName==='isBot') return id!==undefined&&id>0 ? usersManager.isBot(id) : false;
      if(methodName==='isBroadcast') return id!==undefined&&id<0&&dialogsManager.isBroadcast(id);
      if(methodName==='isBroadcastGroup') return hasHoviyatPeerFlag(chat,'gigagroup');
      if(methodName==='isChannel') return id!==undefined&&id<0&&dialogsManager.isChannel(id);
      if(methodName==='isContact') return id!==undefined&&id>0 ? usersManager.isContact(id) : false;
      if(methodName==='isForum') return id!==undefined&&id<0&&dialogsManager.isForum(id);
      if(methodName==='isLikeGroup') return Boolean(chat?._==='chat'||chat?._==='channel');
      if(methodName==='isMegagroup') return id!==undefined&&id<0&&dialogsManager.isMegagroup(id);
      if(methodName==='isMonoforum') return hasHoviyatPeerFlag(chat,'monoforum');
      if(methodName==='isPeerRestricted') return id!==undefined&&id>0 ? usersManager.isBlocked(id) : false;
      if(methodName==='isSavedDialog') {
  if(id===undefined||!args[1]) return false;
  return isHoviyatSavedDialog(id,await getHoviyatSelfPeerId(),args[1]);
}
      if(methodName==='noForwards') return id!==undefined&&id<0 ? chatsManager.noForwards(id) : false;
      if(methodName==='getDialogType') {
  if(id===undefined) return 'unknown';
  return resolveHoviyatDialogKind(id,await getHoviyatSelfPeerId(),args[1],{
    isMonoforum:hasHoviyatPeerFlag(chat,'monoforum'),
    isMegagroup:id<0&&dialogsManager.isMegagroup(id),
    isChannel:id<0&&dialogsManager.isChannel(id)
  });
}
      if(methodName==='canManageDirectMessages') return id!==undefined&&id<0 ? chatsManager.canManageDirectMessages(id) : false;
      if(methodName==='canPinMessage') return id!==undefined&&id<0&&dialogsManager.hasRights(Math.abs(id),'pin_messages');
      if(methodName==='getPeerMigratedTo') return id;
    }
    if(managerName==='appNotificationsManager') {
      const method=(notificationsManager as any)[methodName];
      if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
      return await method.apply(notificationsManager,args);
    }
    if(managerName==='filtersStorage'){
      if(!['getDialogFiltersToStart','getDialogFilters','getFilter','getFilters','syncDialogFilters','getSuggestedDialogsFilters','testDialogForFilter','saveDialogFilter','createDialogFilter','updateDialogFilter','updateDialogFiltersOrder','getOutputDialogFilter','toggleDialogPin','toggleDialogsPin','reorderPinnedDialogs','isFilterIdAvailable'].includes(methodName)) {
        throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
      }
      const method=(filtersManager as any)[methodName];
      if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
      return await method.apply(filtersManager,args);
    }
  }
  throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
}

function annotateManagerFailure(managerName:string,methodName:string,error:unknown):unknown {
  if(error instanceof TypeError&&/failed to fetch|networkerror|load failed/i.test(error.message)) {
    const wrapped=new Error('HOVIYAT_MANAGER_NETWORK_UNAVAILABLE:'+managerName+'.'+methodName);
    (wrapped as any).cause=error;
    console.error('[HOVIYAT_MANAGER_BRIDGE] network request failed', {
      manager:managerName,method:methodName,message:error.message
    });
    if(typeof window!=='undefined') {
      window.dispatchEvent(new CustomEvent('hoviyat:manager-network-error',{
        detail:{manager:managerName,method:methodName,message:wrapped.message}
      }));
    }
    return wrapped;
  }
  return error;
}

export async function dispatchHoviyatManager(
  managerName:string,
  methodName:string,
  args:unknown[],
  options:{accountNumber?:number;acknowledged?:boolean}={}
):Promise<unknown>{
  const resultPromise=callHoviyatMethod(managerName,methodName,args).catch(error=>{
    throw annotateManagerFailure(managerName,methodName,error);
  });
  if(options.acknowledged){
    return {cached:false,result:resultPromise};
  }
  return await resultPromise;
}
