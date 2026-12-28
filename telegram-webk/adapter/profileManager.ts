import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatDialogsManager} from './dialogsManager';
import {HoviyatUsersManager} from './usersManager';
import {HoviyatChatsManager} from './chatsManager';
import {HoviyatChatInvitesManager} from './chatInvitesManager';

type ChatContext = {chatType:'group'|'channel';chatId:string;peerId:number};
const seconds=(value:unknown)=>value?Math.floor(new Date(String(value)).getTime()/1000):0;

export class HoviyatProfileManager {
  private readonly fullChats=new Map<number,any>();
  private readonly fullProfiles=new Map<number,any>();
  constructor(
    private readonly supabase:SupabaseClient,
    private readonly dialogs:HoviyatDialogsManager,
    private readonly users:HoviyatUsersManager,
    private readonly chats:HoviyatChatsManager,
    private readonly invites:HoviyatChatInvitesManager
  ) {}

  private peerId(value:unknown):number|undefined {
    if(typeof value==='number'&&Number.isSafeInteger(value)&&value!==0) return value;
    if(typeof value==='string'&&/^-?\\d+$/.test(value)) {
      const parsed=Number(value);
      return Number.isSafeInteger(parsed)&&parsed!==0?parsed:undefined;
    }
    if(!value||typeof value!=='object') return undefined;
    const peer=value as any;
    if(typeof peer.toPeerId==='function') {
      try {
        const converted=peer.toPeerId(false);
        if(typeof converted==='number'&&Number.isSafeInteger(converted)&&converted!==0) return converted;
        if(converted&&typeof converted==='object'&&converted!==peer) return this.peerId(converted);
      } catch {}
    }
    if(peer._==='peerUser') return Number(peer.user_id)||undefined;
    if(peer._==='peerChat') return -Math.abs(Number(peer.chat_id)||0)||undefined;
    if(peer._==='peerChannel') return -Math.abs(Number(peer.channel_id)||0)||undefined;
    if(typeof peer.peerId==='number') return this.peerId(peer.peerId);
    if(typeof peer.user_id==='number') return this.peerId(peer.user_id);
    if(typeof peer.chat_id==='number') return -Math.abs(peer.chat_id);
    if(typeof peer.channel_id==='number') return -Math.abs(peer.channel_id);
    if(typeof peer.id==='number'||typeof peer.id==='string') return this.peerId(peer.id);
    return undefined;
  }

  async getProfileByPeerId(value:unknown,override=false):Promise<any> {
    const peerId=this.peerId(value);
    if(!peerId) throw new Error('HOVIYAT_INVALID_PROFILE_PEER');

    if(peerId<0) return await this.getChatFull(Math.abs(peerId),override);

    const self=await this.users.getSelf();
    let user=Number(self.id)===peerId
      ? self
      : await this.users.getUser(peerId);
    if(!user) user=(await this.users.getApiUsers([peerId]))[0];
    if(!user) throw new Error('HOVIYAT_USER_NOT_FOUND');

    const userUuid=await this.users.getHoviyatUserUuid(peerId);
    const profileResult=await this.supabase.from('profiles')
      .select('bio,photo_url,verified,display_name,username,created_at')
      .eq('id',userUuid).maybeSingle();
    if(profileResult.error) throw profileResult.error;

    let commonChatsCount=0;
    if(Number(self.id)!==peerId) {
      const selfUuid=await this.users.getHoviyatUserUuid(self.id);
      const members=[selfUuid,userUuid];
      const [groupsResult,channelsResult]=await Promise.all([
        this.supabase.from('groups').select('id',{count:'exact',head:true}).contains('members',members),
        this.supabase.from('channels').select('id',{count:'exact',head:true}).contains('subscribers',members)
      ]);
      if(groupsResult.error) throw groupsResult.error;
      if(channelsResult.error) throw channelsResult.error;
      commonChatsCount=Number(groupsResult.count||0)+Number(channelsResult.count||0);
    }

    const profile=profileResult.data||{};
    const full:any={
      _:'userFull',
      id:peerId,
      pFlags:{blocked:this.users.isBlocked(peerId)||undefined},
      about:String(profile.bio??(user as any).hoviyat_bio??''),
      settings:{_:'peerSettings',pFlags:{}},
      notify_settings:{_:'peerNotifySettings',pFlags:{}},
      common_chats_count:commonChatsCount,
      hoviyat_profile:{
        username:profile.username??user.username??undefined,
        display_name:profile.display_name??user.first_name??'',
        photo_url:profile.photo_url??(user as any).hoviyat_photo_url??undefined,
        verified:Boolean(profile.verified??user.pFlags?.verified),
        created_at:profile.created_at??undefined
      }
    };
    return full;
  }

  private context(chatId:unknown):ChatContext {
    const n=Math.abs(Number(chatId));
    if(!Number.isSafeInteger(n)||n===0) throw new Error('HOVIYAT_INVALID_CHAT_ID');
    const info=this.dialogs.getConversationInfo(-n);
    if(!info||(info.kind!=='group'&&info.kind!=='channel')) throw new Error('HOVIYAT_CHAT_NOT_FOUND_OR_FORBIDDEN');
    return {chatType:info.kind,chatId:info.entityUuid,peerId:-n};
  }

  private async getRecord(ctx:ChatContext):Promise<any> {
    const table=ctx.chatType==='group'?'groups':'channels';
    const groupColumns='id,name,description,photo_url,owner_id,created_at,username,is_public,permissions,rules,max_members,is_forum,slow_mode_seconds,join_approval,content_protection,welcome_message,member_tags_enabled,admin_log_enabled,participants_hidden,pre_history_hidden,join_to_send,anti_spam_enabled,view_forum_as_messages,autotranslation_enabled,allowed_reactions,reactions_limit,paid_reactions_enabled,sticker_set,emoji_set,linked_channel_id,pinned_message_id,boosts_to_unblock_restrictions,is_blocked';
    const channelColumns='id,name,description,photo_url,owner_id,created_at,username,is_public,comments_enabled,signatures_enabled,content_protection,slow_mode_seconds,welcome_message,scheduled_posts_enabled,participants_hidden,pre_history_hidden,join_to_send,join_approval,anti_spam_enabled,view_forum_as_messages,autotranslation_enabled,signatures_profiles_enabled,allowed_reactions,reactions_limit,paid_reactions_enabled,paid_messages_stars,paid_messages_enabled,sticker_set,emoji_set,discussion_group_id,linked_channel_id,boosts_to_unblock_restrictions';
    const query=(this.supabase as any).from(table);
    const {data,error}=await query
      .select(ctx.chatType==='group'?groupColumns:channelColumns)
      .eq('id',ctx.chatId).maybeSingle();
    if(error) throw error;
    if(!data) throw new Error('HOVIYAT_CHAT_NOT_FOUND_OR_FORBIDDEN');
    return data;
  }

  private async loadBoostState(ctx:ChatContext):Promise<any> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_my_chat_boost_state',{
      p_target_type:ctx.chatType,p_target_id:ctx.chatId
    });
    if(error) throw error;
    const state=data||{};
    const chat=this.dialogs.getChat(Math.abs(ctx.peerId)) as any;
    if(chat) {
      chat.boosts_unrestrict=Number(state.boosts_unrestrict||0);
      chat.boosts_applied=Number(state.boosts_applied||0);
      chat.hoviyat_restricted_actions=Array.isArray(state.restricted_actions)?state.restricted_actions:[];
      chat.hoviyat_permanent_ban=Boolean(state.permanent_ban);
    }
    return state;
  }

  private async peerUsers(entityUuids:string[]):Promise<{peerByUuid:Map<string,number>;users:any[]}> {
    const ids=[...new Set(entityUuids.filter(Boolean))];
    if(!ids.length) return {peerByUuid:new Map(),users:[]};
    const {data,error}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',p_entity_ids:ids
    });
    if(error) throw error;
    const peerByUuid=new Map<string,number>();
    for(const row of data||[]) {
      const id=Number((row as any).peer_id);
      if(Number.isSafeInteger(id)&&id>0) peerByUuid.set(String((row as any).entity_uuid),id);
    }
    const users=await this.users.getApiUsers([...peerByUuid.values()]);
    return {peerByUuid,users};
  }

  private async metadata(ctx:ChatContext) {
    const [adminsResult,tagsResult]=await Promise.all([
      this.supabase.rpc('hoviyat_get_chat_admins',{p_chat_type:ctx.chatType,p_chat_id:ctx.chatId}),
      this.supabase.rpc('hoviyat_list_chat_member_tags',{p_chat_type:ctx.chatType,p_chat_id:ctx.chatId})
    ]);
    if(adminsResult.error) throw adminsResult.error;
    if(tagsResult.error) throw tagsResult.error;
    const admins=new Map<string,any>();
    for(const row of adminsResult.data||[]) admins.set(String((row as any).user_id),row);
    const tags=new Map<string,string>();
    for(const row of tagsResult.data||[]) tags.set(String((row as any).user_id),String((row as any).rank||''));
    return {admins,tags};
  }

  private makeParticipant(ctx:ChatContext,userId:string,peerId:number,meta:any,tag:string,date:number) {
    if(meta?.is_owner) {
      return ctx.chatType==='channel'
        ? {_:'channelParticipantCreator',user_id:peerId,rank:tag||meta.rank||'',pFlags:{self:false}}
        : {_:'chatParticipantCreator',user_id:peerId,rank:tag||meta.rank||'',pFlags:{self:false}};
    }
    if(meta) {
      const rights=meta.rights||{};
      return ctx.chatType==='channel'
        ? {_:'channelParticipantAdmin',user_id:peerId,inviter_id:peerId,promoted_by:peerId,date,
            admin_rights:{_:'chatAdminRights',pFlags:rights},rank:tag||meta.rank||''}
        : {_:'chatParticipantAdmin',user_id:peerId,inviter_id:peerId,date,
            admin_rights:{_:'chatAdminRights',pFlags:rights},rank:tag||meta.rank||''};
    }
    return ctx.chatType==='channel'
      ? {_:'channelParticipant',user_id:peerId,date}
      : {_:'chatParticipant',user_id:peerId,inviter_id:peerId,date};
  }

  private async loadParticipants(ctx:ChatContext,record:any,filter?:any,offset=0,limit=100) {
    const [directoryResult,metadata]=await Promise.all([
      this.supabase.rpc('hoviyat_get_chat_member_directory',{
        p_chat_type:ctx.chatType,p_chat_ids:[ctx.chatId]
      }),
      this.metadata(ctx)
    ]);
    if(directoryResult.error) throw directoryResult.error;
    const directoryRows=(directoryResult.data||[]) as any[];
    const memberUuids:string[]=directoryRows.filter(row=>row.user_id).map(row=>String(row.user_id));
    const totalCount=Number(directoryRows[0]?.total_count||0);
    const {admins,tags}=metadata;
    const isAdminFilter=String(filter?._||'').includes('Admins');
    const isBannedFilter=String(filter?._||'').includes('Banned')||String(filter?._||'').includes('Kicked');
    const isRequestsFilter=String(filter?._||'').includes('Requests');
    let uuids=memberUuids;
    let restrictions:any[]=[];
    if(isBannedFilter) {
      const {data,error}=await this.supabase.from('hoviyat_chat_member_restrictions')
        .select('user_id,rights,until_at,updated_at')
        .eq('chat_type',ctx.chatType).eq('chat_id',ctx.chatId);
      if(error) throw error;
      restrictions=(data||[]).filter((row:any)=>!row.until_at||new Date(row.until_at).getTime()>Date.now());
      uuids=restrictions.filter(row=>Boolean(row.rights?.view_messages)).map(row=>String(row.user_id));
    } else if(isRequestsFilter) {
      const {data,error}=await this.supabase.rpc('hoviyat_list_chat_join_requests',{p_chat_type:ctx.chatType,p_chat_id:ctx.chatId});
      if(error) throw error;
      const rows=(Array.isArray(data)?data:[]).filter((row:any)=>row.status==='pending');
      uuids=rows.map((row:any)=>String(row.user_id));
    } else if(isAdminFilter) {
      uuids=[...admins.keys()];
    }

    const {peerByUuid,users}=await this.peerUsers(uuids);
    const usersByPeer=new Map<number,any>();
    for(const user of users) usersByPeer.set(Number((user as any).id),user);
    const q=String(filter?.q||'').trim().toLowerCase();
    let participantUuids=uuids.filter(uuid=>{
      const peer=peerByUuid.get(uuid);
      const user=peer?usersByPeer.get(peer):undefined;
      if(!user) return false;
      if(String(filter?._||'').includes('Contacts') && !(user as any).pFlags?.contact) return false;
      if(String(filter?._||'').includes('Bots') && !(user as any).pFlags?.bot) return false;
      if(q) {
        const label=[(user as any).first_name,(user as any).last_name,(user as any).username].filter(Boolean).join(' ').toLowerCase();
        if(!label.includes(q)) return false;
      }
      return true;
    });

    const date=seconds(record.created_at);
    const participants=participantUuids.map(uuid=>{
      const peer=peerByUuid.get(uuid)!;
      const meta=admins.get(uuid);
      return this.makeParticipant(ctx,uuid,peer,meta,tags.get(uuid)||'',date);
    });
    const sliced=participants.slice(Math.max(0,offset),Math.max(0,offset)+Math.max(1,Math.min(limit,200)));
    const participantUsers=sliced.map((participant:any)=>usersByPeer.get(Number(participant.user_id))).filter(Boolean);
    return {participants:sliced,users:participantUsers,count:participants.length,totalCount,admins,peerByUuid,usersByPeer,restrictions};
  }

  private normalizePeerId(value:unknown):number {
    if(typeof value==='number' || typeof value==='string') {
      const id=Number(value);
      if(Number.isSafeInteger(id)&&id!==0) return id;
    }
    if(value&&typeof value==='object') {
      const peer=value as any;
      if(typeof peer.toPeerId==='function') {
        const id=Number(peer.toPeerId());
        if(Number.isSafeInteger(id)&&id!==0) return id;
      }
      if(peer._==='peerUser' || peer._==='inputPeerUser' || peer._==='inputUser') {
        const id=Number(peer.user_id??peer.id);
        if(Number.isSafeInteger(id)&&id>0) return id;
      }
      if(peer._==='peerChat' || peer._==='peerChannel' || peer._==='inputPeerChat' || peer._==='inputPeerChannel') {
        const raw=Number(peer.chat_id??peer.channel_id??peer.id);
        if(Number.isSafeInteger(raw)&&raw>0) return -raw;
      }
    }
    throw new Error('HOVIYAT_INVALID_PROFILE_PEER');
  }

  getCachedProfileByPeerId(peerId:unknown):any {
    let id:number;
    try { id=this.normalizePeerId(peerId); } catch { return undefined; }
    if(id<0) return this.fullChats.get(Math.abs(id));
    return this.fullProfiles.get(id);
  }

  async getProfileByPeerId(peerId:unknown,override=false):Promise<any> {
    const id=this.normalizePeerId(peerId);
    if(id<0) {
      // Chat and channel full profiles retain their existing membership/permission checks.
      return await this.getChatFull(Math.abs(id),override);
    }

    const cached=this.fullProfiles.get(id);
    if(cached&&!override) return cached;

    const userUuid=await this.users.getHoviyatUserUuid(id);
    const self=await this.users.getSelf();
    const selfUuid=await this.users.getHoviyatUserUuid(self.id);

    // Query only fields permitted by the profiles RLS policy. No email, phone,
    // secret public key or administrative fields are exposed through this API.
    const {data:profile,error:profileError}=await this.supabase
      .from('profiles')
      .select('bio,photo_url,verified,display_name,username,created_at')
      .eq('id',userUuid)
      .maybeSingle();
    if(profileError) throw profileError;
    if(!profile) throw new Error('HOVIYAT_PROFILE_NOT_AVAILABLE');

    let commonChatsCount=0;
    if(userUuid!==selfUuid) {
      const [groupsResult,channelsResult]=await Promise.all([
        this.supabase.from('groups')
          .select('id',{count:'exact',head:true})
          .contains('members',[selfUuid,userUuid]),
        this.supabase.from('channels')
          .select('id',{count:'exact',head:true})
          .contains('subscribers',[selfUuid,userUuid])
      ]);
      if(groupsResult.error) throw groupsResult.error;
      if(channelsResult.error) throw channelsResult.error;
      commonChatsCount=Number(groupsResult.count||0)+Number(channelsResult.count||0);
    }

    const result:any={
      _:'userFull',
      id,
      pFlags:{blocked:undefined},
      about:String(profile.bio||''),
      settings:{_:'peerSettings',pFlags:{}},
      notify_settings:{_:'peerNotifySettings',pFlags:{}},
      common_chats_count:commonChatsCount,
      hoviyat_profile:{
        username:profile.username||'',
        display_name:profile.display_name||'',
        photo_url:profile.photo_url||'',
        verified:Boolean(profile.verified),
        created_at:profile.created_at
      }
    };
    this.fullProfiles.set(id,result);
    return result;
  }

  async getChatFull(chatId:unknown,override=false):Promise<any> {
    const ctx=this.context(chatId);
    const numeric=Math.abs(Number(chatId));
    // The full-chat cache is a presentation cache only. Always re-read the canonical
    // Supabase row so settings changed by another admin/session are visible immediately.
    const record=await this.getRecord(ctx);
    if(ctx.chatType==='channel') return this.getChannelFull(chatId,override);
    const [full,boostState]=await Promise.all([
      this.loadParticipants(ctx,record),
      this.loadBoostState(ctx)
    ]);
    const result:any={
      _:'chatFull',id:numeric,about:String(record.description||''),participants:{
        _:'chatParticipants',participants:full.participants,version:Math.floor(Date.now()/1000)
      },can_set_username:this.chats.hasRights(ctx.peerId,'change_info'),can_set_stickers:this.chats.hasRights(ctx.peerId,'change_info'),
      pinned_msg_id:record.pinned_message_id?undefined:undefined,
      boosts_unrestrict:Number(boostState.boosts_unrestrict||0),
      boosts_applied:Number(boostState.boosts_applied||0),
      stickerset:record.sticker_set||undefined,
      emojiset:record.emoji_set||undefined,
      available_reactions:record.allowed_reactions||{_:'chatReactionsAll',pFlags:{}},
      hidden_prehistory:Boolean(record.pre_history_hidden),
      notify_settings:{_:'peerNotifySettings',pFlags:{}}
    };
    this.fullChats.set(numeric,result);
    return result;
  }

  async getChannelFull(chatId:unknown,override=false):Promise<any> {
    const ctx=this.context(chatId);
    const numeric=Math.abs(Number(chatId));
    // Never use the cached peer snapshot as the source of truth for permissions,
    // stickers, links, reactions or Boost thresholds.
    const record=await this.getRecord(ctx);
    const [full,boostState]=await Promise.all([
      this.loadParticipants(ctx,record),
      this.loadBoostState(ctx)
    ]);
    const self=await this.users.getSelf();
    const selfUuid=await this.users.getHoviyatUserUuid(self.id);
    const selfAdmin=full.admins.get(selfUuid);
    const visible=!record.participants_hidden||Boolean(selfAdmin);
    const result:any={
      _:'channelFull',id:numeric,about:String(record.description||''),
      participants_count:full.totalCount,admins_count:full.admins.size,
      kicked_count:full.restrictions.length,banned_count:full.restrictions.length,
      online_count:0,read_inbox_max_id:0,read_outbox_max_id:0,unread_count:0,
      slowmode_seconds:Number(record.slow_mode_seconds||0),
      boosts_unrestrict:Number(boostState.boosts_unrestrict||record.boosts_to_unblock_restrictions||0),
      boosts_applied:Number(boostState.boosts_applied||0),
      available_reactions:record.allowed_reactions||{_:'chatReactionsAll',pFlags:{}},
      stickerset:record.sticker_set||undefined,emojiset:record.emoji_set||undefined,
      linked_chat_id:undefined,
      pFlags:{
        can_view_participants:visible,
        can_set_username:this.chats.hasRights(ctx.peerId,'change_info'),
        can_set_stickers:this.chats.hasRights(ctx.peerId,'change_info'),
        hidden_prehistory:Boolean(record.pre_history_hidden),
        signatures:Boolean(record.signatures_enabled),
        signatures_profiles:Boolean(record.signatures_profiles_enabled),
        antispam:Boolean(record.anti_spam_enabled),
        join_request:Boolean(record.join_approval),
        can_view_stats:false
      }
    };
    const linkedUuid=record.linked_channel_id||record.discussion_group_id;
    if(linkedUuid) {
      let linkedType:'group'|'channel'='channel';
      if(record.discussion_group_id) {
        const {data:group,error:groupError}=await this.supabase.from('groups').select('id').eq('id',linkedUuid).maybeSingle();
        if(groupError) throw groupError;
        if(group) linkedType='group';
      }
      const {data,error}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
        p_entity_type:linkedType,p_entity_ids:[String(linkedUuid)]
      });
      if(error) throw error;
      if(data?.[0]?.peer_id) result.linked_chat_id=Math.abs(Number(data[0].peer_id));
    }
    this.fullChats.set(numeric,result);
    return result;
  }

  getCachedFullChat(chatId:unknown):any { return this.fullChats.get(Math.abs(Number(chatId))); }
  getCachedFullChats():Record<number,any> { return Object.fromEntries(this.fullChats.entries()); }

  async getParticipant(chatId:unknown,peerId:unknown):Promise<any> {
    const ctx=this.context(chatId);
    const userPeer=Math.abs(Number(peerId));
    const userUuid=await this.users.getHoviyatUserUuid(userPeer);
    const record=await this.getRecord(ctx);
    const {data:directory,error:directoryError}=await this.supabase.rpc('hoviyat_get_chat_member_directory',{
      p_chat_type:ctx.chatType,p_chat_ids:[ctx.chatId]
    });
    if(directoryError) throw directoryError;
    if(!(directory||[]).some((row:any)=>String(row.user_id)===userUuid)) {
      throw Object.assign(new Error('USER_NOT_PARTICIPANT'),{type:'USER_NOT_PARTICIPANT'});
    }
    const {admins,tags}=await this.metadata(ctx);
    const meta=admins.get(userUuid);
    return this.makeParticipant(ctx,userUuid,userPeer,meta,tags.get(userUuid)||'',seconds(record.created_at));
  }

  async getParticipantOrMissing(chatId:unknown,peerId:unknown):Promise<{participant:any;missing:boolean}> {
    try { return {participant:await this.getParticipant(chatId,peerId),missing:false}; }
    catch(error) {
      if((error as any)?.type!=='USER_NOT_PARTICIPANT') throw error;
      const id=Math.abs(Number(peerId));
      const ctx=this.context(chatId);
      const date=Math.floor(Date.now()/1000);
      return {participant:ctx.chatType==='channel'
        ? {_:'channelParticipant',user_id:id,date}
        : {_:'chatParticipant',user_id:id,inviter_id:id,date},missing:true};
    }
  }

  async getChannelParticipants(options:any):Promise<any> {
    const {id,filter,offset=0,limit=50}=options||{};
    const ctx=this.context(id);
    if(!this.chats.hasRights(id,'view_participants')) throw new Error('CHAT_ADMIN_REQUIRED');
    const record=await this.getRecord(ctx);
    const self=await this.users.getSelf();
    const selfUuid=await this.users.getHoviyatUserUuid(self.id);
    const metadata=await this.metadata(ctx);
    const canSeeMembers=!record.participants_hidden
      || String(record.owner_id)===selfUuid
      || metadata.admins.has(selfUuid);
    if(!canSeeMembers) throw new Error('CHAT_ADMIN_REQUIRED');
    const page=await this.loadParticipants(ctx,record,filter,Number(offset)||0,Number(limit)||50);
    return {_:'channels.channelParticipants',count:page.count,participants:page.participants,users:page.users,chats:[]};
  }

  async getParticipants(options:any):Promise<any> {
    return (await this.getChatFull(options?.id,true)).participants;
  }

  async getChatInviteLink(chatId:unknown,force=false):Promise<string> {
    const ctx=this.context(chatId);
    if(!force) {
      const {data,error}=await this.supabase.rpc('hoviyat_list_chat_invite_links',{p_chat_type:ctx.chatType,p_chat_id:ctx.chatId});
      if(!error) {
        const active=(data||[]).find((row:any)=>!row.revoked_at&&(!row.expires_at||new Date(row.expires_at).getTime()>Date.now()));
        if(active?.link) return String(active.link);
      }
    }
    const invite=await this.invites.exportChatInvite({chatId:ctx.peerId});
    this.modifyCachedFullChat(chatId,(full:any)=>{full.exported_invite=invite;});
    return String(invite.link);
  }

  setCachedChatInvite(chatId:unknown,invite:any,replacing?:string):void {
    this.modifyCachedFullChat(chatId,(full:any)=>{
      if(replacing&&full.exported_invite?.link!==replacing) return false;
      full.exported_invite=invite;
    });
  }

  modifyCachedFullChat(chatId:unknown,modify:(full:any)=>boolean|void):void {
    const id=Math.abs(Number(chatId));
    const cached=this.fullChats.get(id);
    if(cached&&modify(cached)!==false) this.fullChats.set(id,cached);
  }

  async toggleNoForwards(peerId:unknown,enabled:boolean):Promise<void> {
    await this.chats.toggleNoForwards(peerId,enabled);
    const id=Math.abs(Number(peerId));
    const full=this.fullChats.get(id);
    if(full) full.pFlags={...(full.pFlags||{}),noforwards:enabled};
  }

  canViewStatistics(peerId:unknown):boolean {
    const cached=this.fullChats.get(Math.abs(Number(peerId)));
    return Boolean(cached?.pFlags?.can_view_stats);
  }

  async applyParticipantRank(chatId:unknown,userId:unknown,rank:string):Promise<void> {
    await this.chats.editParticipantRank(chatId,userId,rank);
    this.fullChats.delete(Math.abs(Number(chatId)));
  }
}
