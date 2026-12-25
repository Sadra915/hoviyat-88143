import {hoviyatSupabase} from './supabaseClient';
import {HoviyatUsersManager} from './usersManager';
import {HoviyatDialogsManager} from './dialogsManager';
import {HoviyatMessagesManager} from './messagesManager';
import {dispatchHoviyatStateManager} from './stateStore';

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
  'getContactsPeerIds','getUserString','getUserId'
] as const;

export const HOVIYAT_DIALOG_MANAGER_METHODS={
  dialogsStorage:['getDialogs','getFolderDialogs','getFolder','getFolderUnreadCount','getPinnedOrderForFilter','isDialogsLoaded','isDialogPinned','getDialogIndex'],
  appMessagesManager:[
    'fillConversations','getDialogOnly','getHistory','getMessageByPeer','getMessageById',
    'getConversationPreviews','loadConversationPreviews','sendText','editMessage','deleteMessages',
    'readHistory','readMessages','getInboxReadMaxId','getReadMaxIdIfUnread',
    'isDialogUnread','getDialogUnreadCount','canEditMessage','canDeleteMessage'
  ],
  appChatsManager:['getChat'],
  appPeersManager:['getPeer','isUser','isChat','isChannel','isAnyChat','isBroadcast','isForum','getPeerID'],
  appNotificationsManager:['getNotifyPeerTypeSettings'],
  filtersStorage:['getDialogFiltersToStart','syncDialogFilters']
} as const;

const usersManager=new HoviyatUsersManager(hoviyatSupabase);
const dialogsManager=new HoviyatDialogsManager(hoviyatSupabase,usersManager);
const messagesManager=new HoviyatMessagesManager(hoviyatSupabase,usersManager,dialogsManager);
const messagesManager=new HoviyatMessagesManager(hoviyatSupabase,usersManager,dialogsManager);
const methodSets=new Map<string,Set<string>>(
  Object.entries(HOVIYAT_DIALOG_MANAGER_METHODS).map(([name,methods])=>[name,new Set<string>(methods)])
);
const userMethodSet=new Set<string>(HOVIYAT_USER_MANAGER_METHODS);

async function callHoviyatMethod(managerName:string,methodName:string,args:unknown[]):Promise<unknown>{
  if(managerName==='appStateManager') return await dispatchHoviyatStateManager(methodName,args);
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
      const method=(messagesManager as any)[methodName];
      if(typeof method!=='function') throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
      return await method.apply(messagesManager,args);
    }
    if(managerName==='appChatsManager'){
      if(methodName==='getChat') return dialogsManager.getChat(Number(args[0]));
    }
    if(managerName==='appPeersManager'){
      const id=Number(args[0]);
      if(methodName==='getPeer') return id>0 ? await usersManager.getUser(id) : dialogsManager.getChat(id);
      if(methodName==='isUser') return id>0;
      if(methodName==='isChat') return (dialogsManager.getChat(id) as any)?._==='chat';
      if(methodName==='isChannel') return (dialogsManager.getChat(id) as any)?._==='channel';
      if(methodName==='isAnyChat') return id<0;
      if(methodName==='isBroadcast') return Boolean((dialogsManager.getChat(id) as any)?.pFlags?.broadcast);
      if(methodName==='isForum') return Boolean((dialogsManager.getChat(id) as any)?.pFlags?.forum);
      if(methodName==='getPeerID'){
        const peer=args[0] as any;
        if(peer?._==='peerUser') return Number(peer.user_id);
        if(peer?._==='peerChat') return -Number(peer.chat_id);
        if(peer?._==='peerChannel') return -Number(peer.channel_id);
        return undefined;
      }
    }
    if(managerName==='appNotificationsManager' && methodName==='getNotifyPeerTypeSettings') return {};
    if(managerName==='filtersStorage'){
      if(methodName==='getDialogFiltersToStart') return [];
      if(methodName==='syncDialogFilters') return undefined;
    }
  }
  throw new HoviyatUnsupportedManagerMethodError(managerName,methodName);
}

export async function dispatchHoviyatManager(
  managerName:string,
  methodName:string,
  args:unknown[],
  options:{accountNumber?:number;acknowledged?:boolean}={}
):Promise<unknown>{
  const resultPromise=callHoviyatMethod(managerName,methodName,args);
  if(options.acknowledged){
    return {cached:false,result:resultPromise};
  }
  return await resultPromise;
}
