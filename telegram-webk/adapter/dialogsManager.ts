import type {SupabaseClient} from '@supabase/supabase-js';
import rootScope from '@lib/rootScope';
import type {Chat, Dialog, PeerNotifySettings} from '@layer';
import {reconcilePeer} from '@stores/peers';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import type {HoviyatUsersManager} from './usersManager';
import {readHoviyatState} from './stateStore';

type IdentityRow = {entity_uuid:string; peer_id:string|number};
type ChatRow = {id:string; members:string[]; member_info:Record<string, any>; last_message:string; last_message_at:string; unread_counts:Record<string,number>; last_read:Record<string, any>};
type GroupRow = {id:string; name:string; description:string; photo_url:string; owner_id:string; last_message:string; last_message_at:string; is_forum:boolean; username:string|null; is_blocked:boolean; permissions?:Record<string,boolean>; content_protection?:boolean; boosts_to_unblock_restrictions?:number; slow_mode_seconds?:number; allowed_reactions?:any; reactions_limit?:number; participants_hidden?:boolean; join_approval?:boolean; pre_history_hidden?:boolean; join_to_send?:boolean; anti_spam_enabled?:boolean;}
type ChannelRow = {id:string; name:string; description:string; photo_url:string; owner_id:string; last_message:string; last_message_at:string; verified:boolean; username:string|null; is_public:boolean; content_protection?:boolean; boosts_to_unblock_restrictions?:number; slow_mode_seconds?:number; allowed_reactions?:any; reactions_limit?:number; participants_hidden?:boolean; join_approval?:boolean; pre_history_hidden?:boolean; join_to_send?:boolean; anti_spam_enabled?:boolean; signatures_enabled?:boolean; signatures_profiles_enabled?:boolean; paid_messages_enabled?:boolean; paid_messages_stars?:number;}

const EMPTY_NOTIFY: PeerNotifySettings = {_:'peerNotifySettings', mute_until:0, show_previews:true, silent:false};

function peerIdForUser(id:number): number { return id; }
function peerIdForGroup(id:number): number { return -id; }
function peerIdForChannel(id:number): number { return -id; }

function dateIndex(value:string|undefined):number {
  const ms = value ? Date.parse(value) : Date.now();
  return Number.isFinite(ms) ? ms : Date.now();
}

export class HoviyatDialogsManager {
  private dialogs = new Map<number, Dialog.dialog>();
  private chats = new Map<number, Chat.chat|Chat.channel>();
  private entityUuidByPeerId = new Map<number,string>();
  private currentUid?:string;
  private membersByChatId = new Map<number,Set<string>>();
  private adminsByChatId = new Map<number,Set<string>>();
  private ownersByChatId = new Map<number,string>();
  private permissionsByChatId = new Map<number,Record<string,boolean>>();
  private adminRightsByChatId = new Map<number,Record<string,boolean>>();
  private metadataRealtimeChannel:any;
  private metadataRealtimeUid?:string;
  private metadataRefreshTimer:any;
  private metadataRefreshInFlight=false;
  private loaded = false;
  private loading?: Promise<void>;

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly users: HoviyatUsersManager
  ) {}

  async fillConversations(): Promise<void> {
    if(this.loaded) return;
    if(this.loading) return this.loading;
    this.loading = this.loadFromSupabase().finally(() => { this.loading = undefined; });
    await this.loading;
  }

  private async resolveIds(kind:'group'|'channel'|'user', uuids:string[]):Promise<Map<string,number>> {
    const out = new Map<string,number>();
    const distinct = [...new Set(uuids.filter(Boolean))];
    for(let i=0;i<distinct.length;i+=100) {
      const chunk = distinct.slice(i,i+100);
      if(!chunk.length) continue;
      const {data,error} = await this.supabase.rpc('resolve_hoviyat_peer_ids', {
        p_entity_type:kind,
        p_entity_ids:chunk
      });
      if(error) throw error;
      for(const row of (data || []) as IdentityRow[]) {
        const numeric = Number(row.peer_id);
        if(Number.isSafeInteger(numeric) && numeric>0) {
          out.set(row.entity_uuid,numeric);
          this.entityUuidByPeerId.set(numeric,row.entity_uuid);
        }
      }
    }
    return out;
  }

  private async loadFromSupabase():Promise<void> {
    const {data:authData,error:authError} = await this.supabase.auth.getUser();
    if(authError) throw authError;
    const uid = authData.user?.id;
    if(!uid) throw new Error('HOVIYAT_AUTH_REQUIRED');
    this.currentUid=uid;

    const [chatResult,myGroupMemberships,myChannelMemberships,adminRightsResult] = await Promise.all([
      this.supabase.from('chats')
        .select('id,members,member_info,last_message,last_message_at,unread_counts,last_read')
        .contains('members',[uid])
        .order('last_message_at',{ascending:false})
        .limit(300),
      this.supabase.from('hoviyat_chat_memberships')
        .select('chat_id').eq('chat_type','group').eq('user_id',uid).is('left_at',null).limit(300),
      this.supabase.from('hoviyat_chat_memberships')
        .select('chat_id').eq('chat_type','channel').eq('user_id',uid).is('left_at',null).limit(300),
      this.supabase.from('hoviyat_chat_admin_rights')
        .select('chat_type,chat_id,rights')
        .eq('user_id',uid)
    ]);
    if(chatResult.error) throw chatResult.error;
    if(myGroupMemberships.error) console.warn('[HOVIYAT] group memberships unavailable; continuing without group dialogs',myGroupMemberships.error);
    if(myChannelMemberships.error) console.warn('[HOVIYAT] channel memberships unavailable; continuing without channel dialogs',myChannelMemberships.error);
    if(adminRightsResult.error) console.warn('[HOVIYAT] granular chat admin rights unavailable; using fail-closed defaults',adminRightsResult.error);

    const groupEntityIds=[...new Set((myGroupMemberships.data||[]).map((row:any)=>String(row.chat_id)))];
    const channelEntityIds=[...new Set((myChannelMemberships.data||[]).map((row:any)=>String(row.chat_id)))];
    const [groupResult,channelResult]=await Promise.all([
      this.supabase.from('groups')
        .select('id,name,description,photo_url,owner_id,last_message,last_message_at,is_forum,username,is_blocked,permissions,participants_hidden,linked_channel_id,content_protection,boosts_to_unblock_restrictions,slow_mode_seconds,allowed_reactions,reactions_limit,join_approval,pre_history_hidden,join_to_send,anti_spam_enabled')
        .in('id',groupEntityIds).eq('is_blocked',false)
        .order('last_message_at',{ascending:false}).limit(300),
      this.supabase.from('channels')
        .select('id,name,description,photo_url,owner_id,last_message,last_message_at,verified,username,is_public,participants_hidden,discussion_group_id,linked_channel_id,boosts_to_unblock_restrictions,slow_mode_seconds,allowed_reactions,join_approval,content_protection,pre_history_hidden,join_to_send,anti_spam_enabled,signatures_enabled,signatures_profiles_enabled,paid_messages_enabled,paid_messages_stars')
        .in('id',channelEntityIds)
        .order('last_message_at',{ascending:false}).limit(300)
    ]);
    if(groupResult.error) console.warn('[HOVIYAT] group list unavailable; continuing with other conversations',groupResult.error);
    if(channelResult.error) console.warn('[HOVIYAT] channel list unavailable; continuing with other conversations',channelResult.error);

    const chats=(chatResult.data||[]) as ChatRow[];
    const groups=(groupResult.data||[]) as GroupRow[];
    const channels=(channelResult.data||[]) as ChannelRow[];
    const [userIds,groupIds,channelIds,directoryGroupResult,directoryChannelResult,groupUnreadResult]=await Promise.all([
      this.resolveIds('user',[uid,...chats.flatMap(row=>row.members.filter(member=>member!==uid))]),
      this.resolveIds('group',groups.map(row=>row.id)),
      this.resolveIds('channel',channels.map(row=>row.id)),
      groupEntityIds.length
        ? this.supabase.rpc('hoviyat_get_chat_member_directory',{p_chat_type:'group',p_chat_ids:groupEntityIds})
        : Promise.resolve({data:[],error:null}),
      channelEntityIds.length
        ? this.supabase.rpc('hoviyat_get_chat_member_directory',{p_chat_type:'channel',p_chat_ids:channelEntityIds})
        : Promise.resolve({data:[],error:null}),
      groups.length
        ? this.supabase.rpc('hoviyat_get_my_group_unread_counts',{p_chat_ids:groups.map(row=>row.id)})
        : Promise.resolve({data:[],error:null})
    ]);
    if(groupUnreadResult.error) console.warn('[HOVIYAT] group unread counts unavailable; continuing with zero',groupUnreadResult.error);
    const groupUnreadById=new Map((groupUnreadResult.data||[]).map((row:any)=>[String(row.chat_id),Number(row.unread_count||0)]));
    if(directoryGroupResult.error) console.warn('[HOVIYAT] group member directory unavailable; participant details will be omitted',directoryGroupResult.error);
    if(directoryChannelResult.error) console.warn('[HOVIYAT] channel member directory unavailable; participant details will be omitted',directoryChannelResult.error);
    const directoryByChat=new Map<string,any[]>();
    for(const row of [...(directoryGroupResult.data||[]),...(directoryChannelResult.data||[])]) {
      const key=String((row as any).chat_id);
      const values=directoryByChat.get(key)||[];
      values.push(row);
      directoryByChat.set(key,values);
    }
    const directoryUserUuids=[...directoryByChat.values()].flat().map(row=>row.user_id?String(row.user_id):'').filter(Boolean);
    const directoryUserIds=await this.resolveIds('user',directoryUserUuids);
    for(const [uuid,id] of directoryUserIds) userIds.set(uuid,id);
    for(const row of adminRightsResult.data||[]) {
      const item=row as any;
      const numeric=item.chat_type==='group'?groupIds.get(String(item.chat_id)):channelIds.get(String(item.chat_id));
      if(numeric) this.adminRightsByChatId.set(numeric,item.rights||{});
    }
    const userPeerIds=[...new Set([...userIds.values()])];
    if(userPeerIds.length) await this.users.getApiUsers(userPeerIds);

    const now=Math.floor(Date.now()/1000);
    for(const row of chats) {
      const otherUuid=row.members.find(member=>member!==uid);
      const numeric=otherUuid ? userIds.get(otherUuid) : undefined;
      if(!numeric) continue;
      const peerId=peerIdForUser(numeric);
      const dialog:Dialog.dialog={
        _:'dialog',
        pFlags:{},
        peer:{_:'peerUser',user_id:numeric},
        peerId:peerId as any,
        top_message:0,
        topMessage:undefined,
        read_inbox_max_id:0,
        read_outbox_max_id:0,
        unread_count:Number(row.unread_counts?.[uid]||0),
        unread_mentions_count:0,
        unread_reactions_count:0,
        unread_poll_votes_count:0,
        notify_settings:EMPTY_NOTIFY,
        folder_id:0,
        index_0:dateIndex(row.last_message_at)
      };
      this.dialogs.set(peerId,dialog);
    }

    for(const row of groups) {
      const numeric=groupIds.get(row.id);
      if(!numeric) continue;
      const peerId=peerIdForGroup(numeric);
      const directory=directoryByChat.get(row.id)||[];
      this.membersByChatId.set(numeric,new Set(directory.filter(item=>item.user_id).map(item=>String(item.user_id))));
      this.adminsByChatId.set(numeric,new Set(directory.filter(item=>item.is_admin).map(item=>String(item.user_id))));
      if(row.owner_id) this.adminsByChatId.get(numeric)!.add(row.owner_id);
      this.ownersByChatId.set(numeric,row.owner_id);
      this.permissionsByChatId.set(numeric,row.permissions||{});
      const chat={
        _:'chat',
        id:numeric,
        title:row.name||'گروه',
        pFlags:{forum:row.is_forum||undefined,noforwards:row.content_protection||undefined},
        content_protection:Boolean(row.content_protection),
        boosts_unrestrict:Number(row.boosts_to_unblock_restrictions||0),
        boosts_applied:0,
        hoviyat_restricted_actions:[],
        slowmode_seconds:Number(row.slow_mode_seconds||0),
        participants_hidden:Boolean(row.participants_hidden),
        join_approval:Boolean(row.join_approval),
        pre_history_hidden:Boolean(row.pre_history_hidden),
        join_to_send:Boolean(row.join_to_send),
        anti_spam_enabled:Boolean(row.anti_spam_enabled),
        allowed_reactions:row.allowed_reactions||undefined,
        reactions_limit:Number(row.reactions_limit||0),
        photo:{_:'chatPhotoEmpty'},
        participants_count:Number(directory[0]?.total_count||0),
        date:Math.floor(Date.parse(row.last_message_at||'')/1000)||now,
        version:1
      } as Chat.chat;
      this.chats.set(numeric,chat);
      reconcilePeer(peerId as any,chat as any);
      const dialog:Dialog.dialog={
        _:'dialog', pFlags:{}, peer:{_:'peerChat',chat_id:numeric}, peerId:peerId as any,
        top_message:0, read_inbox_max_id:0, read_outbox_max_id:0,
        unread_count:Number(groupUnreadById.get(row.id)||0), unread_mentions_count:0,
        unread_reactions_count:0, unread_poll_votes_count:0, notify_settings:EMPTY_NOTIFY,
        folder_id:0, index_0:dateIndex(row.last_message_at)
      };
      this.dialogs.set(peerId,dialog);
    }

    for(const row of channels) {
      const numeric=channelIds.get(row.id);
      if(!numeric) continue;
      const peerId=peerIdForChannel(numeric);
      const directory=directoryByChat.get(row.id)||[];
      this.membersByChatId.set(numeric,new Set(directory.map(item=>String(item.user_id))));
      this.adminsByChatId.set(numeric,new Set(directory.filter(item=>item.is_admin).map(item=>String(item.user_id))));
      if(row.owner_id) this.adminsByChatId.get(numeric)!.add(row.owner_id);
      this.ownersByChatId.set(numeric,row.owner_id);
      this.permissionsByChatId.set(numeric,{});
      const chat={
        _:'channel',
        id:numeric,
        title:row.name||'کانال',
        username:row.username||undefined,
        pFlags:{broadcast:true,verified:row.verified||undefined,noforwards:row.content_protection||undefined},
        content_protection:Boolean(row.content_protection),
        boosts_unrestrict:Number(row.boosts_to_unblock_restrictions||0),
        boosts_applied:0,
        hoviyat_restricted_actions:[],
        slowmode_seconds:Number(row.slow_mode_seconds||0),
        participants_hidden:Boolean(row.participants_hidden),
        join_approval:Boolean(row.join_approval),
        pre_history_hidden:Boolean(row.pre_history_hidden),
        join_to_send:Boolean(row.join_to_send),
        anti_spam_enabled:Boolean(row.anti_spam_enabled),
        allowed_reactions:row.allowed_reactions||undefined,
        signatures_enabled:Boolean(row.signatures_enabled),
        signatures_profiles_enabled:Boolean(row.signatures_profiles_enabled),
        paid_messages_enabled:Boolean(row.paid_messages_enabled),
        paid_messages_stars:Number(row.paid_messages_stars||0),
        photo:{_:'chatPhotoEmpty'},
        date:Math.floor(Date.parse(row.last_message_at||'')/1000)||now,
        participants_count:Number(directory[0]?.total_count||0)
      } as Chat.channel;
      this.chats.set(numeric,chat);
      reconcilePeer(peerId as any,chat as any);
      const dialog:Dialog.dialog={
        _:'dialog', pFlags:{}, peer:{_:'peerChannel',channel_id:numeric}, peerId:peerId as any,
        top_message:0, read_inbox_max_id:0, read_outbox_max_id:0,
        unread_count:0, unread_mentions_count:0, unread_reactions_count:0,
        unread_poll_votes_count:0, notify_settings:EMPTY_NOTIFY, folder_id:0,
        index_0:dateIndex(row.last_message_at)
      };
      this.dialogs.set(peerId,dialog);
    }

    const {data:systemUnread,error:systemUnreadError}=await this.supabase.rpc('get_hoviyat_system_unread_count');
    if(systemUnreadError) console.warn('[HOVIYAT] system unread count unavailable; continuing with zero',systemUnreadError);
    let serviceUser:any;
    try { serviceUser=await this.users.getUser(SERVICE_PEER_ID); }
    catch(error) { console.warn('[HOVIYAT] system service peer unavailable; continuing without system dialog',error); }
    if(serviceUser) {
      reconcilePeer(SERVICE_PEER_ID as any,serviceUser as any);
      const systemDialog:Dialog.dialog={
        _:'dialog',
        pFlags:{},
        peer:{_:'peerUser',user_id:SERVICE_PEER_ID},
        peerId:SERVICE_PEER_ID as any,
        top_message:0,
        read_inbox_max_id:0,
        read_outbox_max_id:0,
        unread_count:Number(systemUnread||0),
        unread_mentions_count:0,
        unread_reactions_count:0,
        unread_poll_votes_count:0,
        notify_settings:EMPTY_NOTIFY,
        folder_id:0,
        index_0:Date.now()+1000
      };
      this.dialogs.set(SERVICE_PEER_ID,systemDialog);
    }

    this.ensureMetadataRealtime(uid);
    this.loaded=true;
  }

  private ensureMetadataRealtime(uid:string):void {
    if(this.metadataRealtimeUid===uid&&this.metadataRealtimeChannel) return;
    if(this.metadataRefreshTimer) clearTimeout(this.metadataRefreshTimer);
    if(this.metadataRealtimeChannel) void this.supabase.removeChannel(this.metadataRealtimeChannel);
    this.metadataRealtimeUid=uid;
    const scheduleRefresh=()=>{
      if(this.metadataRefreshTimer) clearTimeout(this.metadataRefreshTimer);
      this.metadataRefreshTimer=setTimeout(async()=>{
        if(this.metadataRefreshInFlight) return;
        this.metadataRefreshInFlight=true;
        try {
          await this.refreshFromSupabase();
          (rootScope as any).dispatchEvent?.('dialogs_multiupdate',[]);
        } catch(error) {
          console.warn('[HOVIYAT] chat metadata realtime refresh failed',error);
        } finally {
          this.metadataRefreshInFlight=false;
          this.metadataRefreshTimer=undefined;
        }
      },180);
    };
    const channel=this.supabase.channel('hoviyat-chat-metadata:'+uid);
    for(const table of [
      'hoviyat_chat_metadata_events','hoviyat_chat_admin_rights',
      'hoviyat_chat_member_restrictions','hoviyat_chat_member_tags',
      'hoviyat_chat_join_requests','hoviyat_chat_invite_links','hoviyat_chat_memberships'
    ]) {
      channel.on('postgres_changes',{event:'*',schema:'public',table},scheduleRefresh);
    }
    this.metadataRealtimeChannel=channel;
    channel.subscribe((status:string)=>{
      if(status==='CHANNEL_ERROR'||status==='TIMED_OUT') {
        console.warn('[HOVIYAT] chat metadata realtime status',status);
      }
    });
  }

  async refreshFromSupabase():Promise<void> {
    if(this.loading) await this.loading;
    this.loaded=false;
    this.dialogs.clear();
    this.chats.clear();
    this.entityUuidByPeerId.clear();
    this.membersByChatId.clear();
    this.adminsByChatId.clear();
    this.ownersByChatId.clear();
    this.permissionsByChatId.clear();
    this.adminRightsByChatId.clear();
    await this.fillConversations();
  }

  getDialogOnly(peerId:number):Dialog.dialog|undefined { return this.dialogs.get(peerId); }
  getConversationInfo(peerId:number):{kind:'user'|'group'|'channel'|'system';entityUuid:string}|undefined {
    if(peerId===SERVICE_PEER_ID) return {kind:'system',entityUuid:'hoviyat-system'};
    const absolute=Math.abs(peerId);
    const entityUuid=this.entityUuidByPeerId.get(absolute);
    if(!entityUuid) return undefined;
    if(peerId>0) return {kind:'user',entityUuid};
    const chat=this.chats.get(absolute);
    if(chat?._==='channel') return {kind:'channel',entityUuid};
    if(chat?._==='chat') return {kind:'group',entityUuid};
    return undefined;
  }
  saveApiChat(chat:any):void {
    const numeric=Math.abs(Number(chat?.id));
    const entityUuid=String(chat?.hoviyat_entity_uuid||'');
    if(!Number.isSafeInteger(numeric)||numeric<=0||!entityUuid) {
      throw new Error('HOVIYAT_CHAT_IDENTITY_REQUIRED');
    }
    const normalized=chat._==='channel'||chat._==='channelForbidden'
      ? chat as Chat.channel
      : chat as Chat.chat;
    this.chats.set(numeric,normalized);
    this.entityUuidByPeerId.set(numeric,entityUuid);
    if(!this.membersByChatId.has(numeric)) this.membersByChatId.set(numeric,new Set());
    if(!this.adminsByChatId.has(numeric)) this.adminsByChatId.set(numeric,new Set());
    if(!this.permissionsByChatId.has(numeric)) this.permissionsByChatId.set(numeric,{});
    const peerId=normalized._==='channel'?peerIdForChannel(numeric):peerIdForGroup(numeric);
    reconcilePeer(peerId as any,normalized as any);
  }

  saveApiChats(chats:any[]):void {
    for(const chat of chats||[]) this.saveApiChat(chat);
  }

  getChat(chatId:number):Chat.chat|Chat.channel|undefined {
    return this.chats.get(Math.abs(chatId));
  }
  getPeerUuid(peerId:number):string|undefined {
    return this.entityUuidByPeerId.get(Math.abs(peerId));
  }
  isChannel(chatId:number):boolean { return this.chats.get(Math.abs(chatId))?._==='channel'; }
  isBroadcast(chatId:number):boolean { return Boolean((this.chats.get(Math.abs(chatId)) as any)?.pFlags?.broadcast); }
  noForwards(chatId:number):boolean {
    const chat=this.chats.get(Math.abs(chatId)) as any;
    return Boolean(chat?.content_protection||chat?.pFlags?.noforwards);
  }
  canViewParticipants(chatId:number):boolean {
    const id=Math.abs(chatId);
    const self=this.currentUid;
    if(!self) return false;
    if(this.ownersByChatId.get(id)===self) return true;
    if(!this.adminsByChatId.get(id)?.has(self)) return false;
    const rights=this.adminRightsByChatId.get(id);
    return rights?Boolean(rights.view_participants):true;
  }
  isForum(chatId:number):boolean { return Boolean((this.chats.get(Math.abs(chatId)) as any)?.pFlags?.forum); }
  isMegagroup(chatId:number):boolean { return Boolean((this.chats.get(Math.abs(chatId)) as any)?.pFlags?.megagroup); }
  isInChat(chatId:number,userPeerId?:number):boolean {
    const memberUuid=userPeerId===undefined
      ? undefined
      : this.entityUuidByPeerId.get(Math.abs(Number(userPeerId)));
    const members=this.membersByChatId.get(Math.abs(chatId));
    if(!members) return false;
    if(userPeerId===undefined) return members.size>0;
    return Boolean(memberUuid&&members.has(memberUuid));
  }
  hasRights(chatId:number,right:string):boolean {
    const id=Math.abs(chatId);
    const owner=this.ownersByChatId.get(id);
    const admins=this.adminsByChatId.get(id);
    const members=this.membersByChatId.get(id);
    const selfUuid=this.currentUid;
    if(!members||!selfUuid) return false;
    if(owner===selfUuid) return true;
    if(admins?.has(selfUuid)) {
      const granular=this.adminRightsByChatId.get(id);
      // Legacy admins without a granular rights row retain their previous administrator scope.
      return granular?Boolean(granular[right]):true;
    }
    const permissions=this.permissionsByChatId.get(id)||{};
    const aliases:Record<string,string>={send_plain:'send_messages',send_media:'media',edit_messages:'edit_messages',delete_messages:'delete_messages',pin_messages:'pin_messages'};
    return Boolean(permissions[aliases[right]||right]);
  }
  isDialogMember(peerId:number):boolean {
    const info=this.getConversationInfo(peerId);
    if(!info) return false;
    if(info.kind==='user') return true;
    const numeric=Math.abs(peerId);
    const selfUuid=this.currentUid;
    return Boolean(selfUuid&&this.membersByChatId.get(numeric)?.has(selfUuid));
  }
  getAllDialogs():Dialog.dialog[] {
    return [...this.dialogs.values()].sort((a,b)=>(b.index_0||0)-(a.index_0||0));
  }
  async getDialogs(options:{offsetIndex?:number;limit?:number;filterId?:number;skipMigrated?:boolean}):Promise<{dialogs:Dialog.dialog[];count:number;isTopEnd:boolean;isEnd:boolean}>{
    await this.fillConversations();
    const limit=Math.max(1,Math.min(100,options.limit||20));
    const all=this.getFolderDialogs(options.filterId??0);
    const offsetIndex=options.offsetIndex||0;
    const offset=offsetIndex>0?Math.max(0,all.findIndex(item=>(item.index_0||0)<offsetIndex)) : 0;
    const dialogs=all.slice(offset,offset+limit);
    return {dialogs,count:all.length,isTopEnd:offset===0,isEnd:offset+dialogs.length>=all.length};
  }
  private matchesStoredFolder(dialog:Dialog.dialog,filter:any):boolean {
    const peerId=Number(dialog.peerId);
    const flags=filter?.pFlags||{};
    const excluded=Array.isArray(filter?.excludePeerIds)?filter.excludePeerIds:[];
    const included=Array.isArray(filter?.includePeerIds)?filter.includePeerIds:[];
    const pinned=Array.isArray(filter?.pinnedPeerIds)?filter.pinnedPeerIds:[];
    if(excluded.includes(peerId)) return false;
    if(included.includes(peerId)||pinned.includes(peerId)) return true;
    if(flags.exclude_archived&&Number(dialog.folder_id||0)===1) return false;
    if(flags.exclude_read&&Number(dialog.unread_count||0)<=0) return false;
    if(peerId<0) {
      if(this.isBroadcast(peerId)) return Boolean(flags.broadcasts);
      return Boolean(flags.groups);
    }
    if(this.users.isBot(Math.abs(peerId))) return Boolean(flags.bots);
    const contact=this.users.isContact(Math.abs(peerId));
    if(contact&&flags.contacts) return true;
    if(!contact&&flags.non_contacts) return true;
    return false;
  }
  getPinnedOrderForFilter(filterId:number):number[] {
    const state=readHoviyatState() as any;
    const filter=(state.filtersArr||[]).find((item:any)=>Number(item.id)===filterId);
    const order=filter?.pinnedPeerIds??state.pinnedOrders?.[filterId]??[];
    return Array.isArray(order)?order.map(Number):[];
  }
  getFolderDialogs(filterId=0):Dialog.dialog[] {
    const all=this.getAllDialogs();
    let dialogs:Dialog.dialog[];
    if(filterId===1) dialogs=[];
    else if(filterId===0) dialogs=all.filter(dialog=>Number(dialog.folder_id||0)!==1);
    else {
      const state=readHoviyatState() as any;
      const filter=(state.filtersArr||[]).find((item:any)=>Number(item.id)===filterId);
      dialogs=filter?all.filter(dialog=>this.matchesStoredFolder(dialog,filter)):[];
    }
    const pinned=this.getPinnedOrderForFilter(filterId);
    if(pinned.length) {
      const position=new Map(pinned.map((peerId,index)=>[peerId,index]));
      dialogs.sort((a,b)=>{
        const ai=position.get(Number(a.peerId)),bi=position.get(Number(b.peerId));
        if(ai!==undefined||bi!==undefined) {
          if(ai===undefined) return 1;
          if(bi===undefined) return -1;
          return ai-bi;
        }
        return (b.index_0||0)-(a.index_0||0);
      });
    }
    return dialogs;
  }
  getFolder(filterId=0) {
    const dialogs=this.getFolderDialogs(filterId);
    const unreadPeerIds=new Set(dialogs.filter(d=>d.unread_count>0).map(d=>d.peerId as number));
    const unreadMessagesCount=dialogs.reduce((n,d)=>n+Number(d.unread_count||0),0);
    return {dialogs,id:filterId,count:dialogs.length,unreadMessagesCount,unreadPeerIds,unreadUnmutedPeerIds:new Set(unreadPeerIds),unreadMentionsPeerIds:new Set<number>()};
  }
  getFolderUnreadCount(filterId=0) {
    const folder=this.getFolder(filterId);
    return {unreadUnmutedCount:folder.unreadUnmutedPeerIds.size,unreadCount:folder.unreadPeerIds.size,unreadMentionsCount:0};
  }
  isDialogsLoaded():boolean { return this.loaded; }
  isDialogPinned(peerId:number,filterId:number):boolean {
    return this.getPinnedOrderForFilter(filterId).includes(Number(peerId));
  }
  getDialogIndex(dialog:Dialog.dialog):number { return dialog.index_0||0; }
}
