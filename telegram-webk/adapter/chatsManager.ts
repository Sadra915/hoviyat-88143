import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatDialogsManager} from './dialogsManager';
import {HoviyatUsersManager} from './usersManager';

type ChatContext = {chatType:'group'|'channel';chatId:string;peerId:number};

function numericPeer(value:unknown):number {
  if(typeof value==='number' && Number.isSafeInteger(value) && value!==0) return value;
  if(typeof value==='string' && /^-?\d+$/.test(value)) {
    const n=Number(value);
    if(Number.isSafeInteger(n)&&n!==0) return n;
  }
  if(value && typeof value==='object') {
    const v=value as any;
    for(const candidate of [v.user_id,v.peerId,v.id,v.channel_id,v.chat_id]) {
      const n=Number(candidate);
      if(Number.isSafeInteger(n)&&n!==0) return n;
    }
  }
  throw new Error('HOVIYAT_INVALID_PEER_ID');
}

function participantPeer(value:unknown):number {
  if(value && typeof value==='object') {
    const v=value as any;
    const direct=v.user_id ?? v.userId ?? v.peerId;
    if(direct!==undefined) return Math.abs(numericPeer(direct));
    if(v.peer) return Math.abs(numericPeer(v.peer));
  }
  return Math.abs(numericPeer(value));
}

function rightsFlags(value:unknown):Record<string,boolean> {
  const v=value as any;
  const flags=v?.pFlags && typeof v.pFlags==='object' ? v.pFlags : v;
  if(!flags || typeof flags!=='object' || Array.isArray(flags)) return {};
  const output:Record<string,boolean>={};
  for(const [key,flag] of Object.entries(flags)) {
    if(typeof flag==='boolean') output[key]=flag;
  }
  return output;
}

function untilTimestamp(value:unknown):string|null {
  const seconds=Number(value||0);
  if(!Number.isFinite(seconds)||seconds<=Math.floor(Date.now()/1000)) return null;
  return new Date(seconds*1000).toISOString();
}

export class HoviyatChatsManager {
  constructor(
    private readonly supabase:SupabaseClient,
    private readonly dialogs:HoviyatDialogsManager,
    private readonly users:HoviyatUsersManager
  ) {}

  private context(chatId:unknown):ChatContext {
    const numeric=Math.abs(numericPeer(chatId));
    const info=this.dialogs.getConversationInfo(-numeric);
    if(!info || (info.kind!=='group' && info.kind!=='channel')) {
      throw new Error('HOVIYAT_CHAT_NOT_FOUND_OR_FORBIDDEN');
    }
    return {chatType:info.kind,chatId:info.entityUuid,peerId:-numeric};
  }

  private async refresh():Promise<void> {
    await this.dialogs.refreshFromSupabase();
  }

  async updateSettings(chatId:unknown,settings:Record<string,unknown>):Promise<unknown> {
    const ctx=this.context(chatId);
    const {data,error}=await this.supabase.rpc('hoviyat_update_chat_settings',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_settings:settings
    });
    if(error) throw error;
    await this.refresh();
    return data;
  }

  getChat(chatId:unknown) {
    const n=numericPeer(chatId);
    return this.dialogs.getChat(n);
  }
  isChannel(chatId:unknown):boolean { return this.dialogs.isChannel(-Math.abs(numericPeer(chatId))); }
  isBroadcast(chatId:unknown):boolean { return this.dialogs.isBroadcast(-Math.abs(numericPeer(chatId))); }
  isForum(chatId:unknown):boolean { return this.dialogs.isForum(-Math.abs(numericPeer(chatId))); }
  isMegagroup(chatId:unknown):boolean { return this.dialogs.isMegagroup(-Math.abs(numericPeer(chatId))); }
  isInChat(chatId:unknown,userId?:unknown):boolean {
    return this.dialogs.isInChat(-Math.abs(numericPeer(chatId)),userId===undefined?undefined:Math.abs(numericPeer(userId)));
  }
  hasRights(chatId:unknown,right:string,rights?:unknown,_isThread?:boolean):boolean {
    const chat=this.getChat(chatId) as any;
    if(right==='view_participants'&&chat?.participants_hidden) {
      return this.dialogs.canViewParticipants(-Math.abs(numericPeer(chatId)));
    }
    const restricted=Array.isArray(chat?.hoviyat_restricted_actions)?chat.hoviyat_restricted_actions:[];
    const actionAlias:Record<string,string>={send_plain:'send_messages',send_files:'send_media',send_photos:'send_media',send_videos:'send_media',send_documents:'send_media',send_voice:'send_media',send_stickers:'send_media',send_gifs:'send_media'};
    const personalAction=actionAlias[right]||right;
    if(rights===undefined&&restricted.includes(personalAction)) {
      return this.isRestrictionLiftedByBoosts(chatId,personalAction);
    }
    return this.dialogs.hasRights(-Math.abs(numericPeer(chatId)),right);
  }
  private isSendRight(right:string):boolean {
    return new Set([
      'send_messages','send_plain','send_media','send_photos','send_videos',
      'send_documents','send_files','send_voice','send_stickers','send_gifs',
      'send_polls','send_games','embed_links'
    ]).has(right);
  }
  canBoostsLiftRestriction(chatId:unknown,action?:string):boolean {
    const chat=this.getChat(chatId) as any;
    if(!chat || chat.hoviyat_permanent_ban) return false;
    const restricted=Array.isArray(chat.hoviyat_restricted_actions)?chat.hoviyat_restricted_actions:[];
    if(action) {
      const aliases:Record<string,string>={send_plain:'send_messages',send_files:'send_media',send_photos:'send_media',send_videos:'send_media',send_documents:'send_media',send_voice:'send_media',send_stickers:'send_media',send_gifs:'send_media'};
      const canonical=aliases[action]||action;
      if(!this.isSendRight(canonical)) return false;
      // The chat's per-member restriction list is authoritative; when it is empty,
      // default send rights remain eligible for lifting through the required boost threshold.
      return !restricted.includes(canonical);
    }
    return true;
  }
  isRestrictionLiftedByBoosts(chatId:unknown,action?:string):boolean {
    if(!this.canBoostsLiftRestriction(chatId,action)) return false;
    const chat=this.getChat(chatId) as any;
    const threshold=Number(chat?.boosts_unrestrict||0);
    return threshold>0&&Number(chat?.boosts_applied||0)>=threshold;
  }
  saveApiChat(chat:any):void { this.dialogs.saveApiChat(chat); }
  saveApiChats(chats:any[]):void { this.dialogs.saveApiChats(chats); }

  getChats():Record<number,any> {
    const result:Record<number,any>={};
    for(const dialog of this.dialogs.getAllDialogs()) {
      const peerId=Number((dialog as any).peerId);
      if(!Number.isSafeInteger(peerId)||peerId>=0) continue;
      const chat=this.dialogs.getChat(peerId);
      if(chat) result[Math.abs(peerId)]=chat;
    }
    return result;
  }
  hasChat(chatId:unknown,allowMin=false):boolean {
    const chat=this.getChat(chatId) as any;
    if(!chat) return false;
    return Boolean(allowMin||!chat.pFlags?.min);
  }
  getChatInputPeer(chatId:unknown):any {
    return {_:'inputPeerChat',chat_id:Math.abs(numericPeer(chatId))};
  }
  getChannelInput(chatId:unknown):any {
    const id=Math.abs(numericPeer(chatId));
    const chat=this.getChat(id) as any;
    if(!chat||chat._!=='channel') return {_:'inputChannelEmpty'};
    return {_:'inputChannel',channel_id:id,access_hash:'0'};
  }
  getChannelInputPeer(chatId:unknown):any {
    const channel=this.getChannelInput(chatId);
    if(channel._==='inputChannelEmpty') throw new Error('HOVIYAT_CHANNEL_NOT_FOUND');
    return {_:'inputPeerChannel',channel_id:Math.abs(numericPeer(chatId)),access_hash:'0'};
  }
  getInputPeer(chatId:unknown):any {
    return this.isChannel(chatId)?this.getChannelInputPeer(chatId):this.getChatInputPeer(chatId);
  }
  isBroadcastGroup(_chatId:unknown):boolean { return false; }
  isCommunity(_chatId:unknown):boolean { return false; }
  isLikeGroup(chatId:unknown):boolean {
    const chat=this.getChat(chatId) as any;
    return Boolean(chat?._==='chat'||(chat?._==='channel'&&chat.pFlags?.megagroup));
  }
  async getAdminedPublicChannels(_params?:any):Promise<any[]> {
    const {data:admined,error:adminError}=await this.supabase.rpc('hoviyat_get_my_admined_chat_ids',{
      p_chat_type:'channel'
    });
    if(adminError) throw adminError;
    const entityIds=[...new Set((admined||[]).map((row:any)=>String(row.chat_id)))];
    if(!entityIds.length) return [];
    const {data:rows,error}=await this.supabase.from('channels')
      .select('id,name,description,photo_url,owner_id,is_public,verified,username,last_message_at')
      .in('id',entityIds).eq('is_public',true);
    if(error) throw error;
    const unique=(rows||[]) as any[];
    if(!unique.length) return [];
    const [mapped,directory]=await Promise.all([
      this.supabase.rpc('resolve_hoviyat_peer_ids',{
        p_entity_type:'channel',p_entity_ids:unique.map(row=>String(row.id))
      }),
      this.supabase.rpc('hoviyat_get_chat_member_directory',{
        p_chat_type:'channel',p_chat_ids:unique.map(row=>String(row.id))
      })
    ]);
    if(mapped.error) throw mapped.error;
    if(directory.error) throw directory.error;
    const ids=new Map((mapped.data||[]).map((row:any)=>[String(row.entity_uuid),Number(row.peer_id)]));
    const counts=new Map<string,number>();
    for(const row of directory.data||[]) counts.set(String((row as any).chat_id),Number((row as any).total_count||0));
    const chats=unique.map(row=>{
      const id=ids.get(String(row.id));
      if(!id) return undefined;
      return {
        _:'channel',id,title:String(row.name||''),about:String(row.description||''),
        username:row.username||undefined,participants_count:counts.get(String(row.id))||0,
        pFlags:{broadcast:true,verified:Boolean(row.verified)},
        hoviyat_entity_uuid:String(row.id)
      };
    }).filter(Boolean);
    this.saveApiChats(chats as any[]);
    return chats;
  }

  private async resolveChatPeerId(chatType:'group'|'channel',entityUuid:string):Promise<number> {
    const {data,error}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:chatType,p_entity_ids:[entityUuid]
    });
    if(error) throw error;
    const peerId=Number((data||[]).find((row:any)=>String(row.entity_uuid)===entityUuid)?.peer_id);
    if(!Number.isSafeInteger(peerId)||peerId<=0) throw new Error('HOVIYAT_CHAT_PEER_ID_UNAVAILABLE');
    return peerId;
  }

  async createChat(title:string,userIds:unknown[]=[]):Promise<{chatId:number;missingInvitees:any[]}> {
    const members:string[]=[];
    for(const id of userIds||[]) {
      const uuid=await this.users.getHoviyatUserUuid(id);
      members.push(uuid);
    }
    const {data,error}=await this.supabase.rpc('create_group',{
      p_name:String(title||'').trim(),p_member_ids:[...new Set(members)]
    });
    if(error) throw error;
    const entityUuid=String((data as any)?.id||'');
    if(!entityUuid) throw new Error('HOVIYAT_GROUP_CREATE_FAILED');
    const peerId=await this.resolveChatPeerId('group',entityUuid);
    await this.refresh();
    return {chatId:peerId,missingInvitees:[]};
  }

  async createChannel(options:any):Promise<number> {
    const title=String(options?.title||'').trim();
    const about=String(options?.about||'');
    if(!title) throw new Error('HOVIYAT_CHANNEL_TITLE_REQUIRED');
    if(options?.megagroup||options?.broadcast===false) {
      const created=await this.createChat(title,[]);
      if(options?.forum) await this.toggleForum(-created.chatId,true);
      if(about) await this.editAbout(-created.chatId,about);
      return created.chatId;
    }
    const {data:auth,error:authError}=await this.supabase.auth.getUser();
    if(authError) throw authError;
    const uid=auth.user?.id;
    if(!uid) throw new Error('HOVIYAT_AUTH_REQUIRED');
    const {data,error}=await this.supabase.from('channels').insert({
      name:title,description:about,owner_id:uid,admins:[uid],subscribers:[uid],
      is_public:Boolean(options?.is_public||options?.public),
      username:options?.username||null
    }).select('id').single();
    if(error) throw error;
    const entityUuid=String((data as any)?.id||'');
    if(!entityUuid) throw new Error('HOVIYAT_CHANNEL_CREATE_FAILED');
    const peerId=await this.resolveChatPeerId('channel',entityUuid);
    await this.refresh();
    return peerId;
  }

  private async addMembers(chatId:unknown,userIds:unknown[]):Promise<any[]> {
    const ctx=this.context(chatId);
    const uuids:string[]=[];
    for(const id of userIds||[]) uuids.push(await this.users.getHoviyatUserUuid(id));
    const {data,error}=await this.supabase.rpc('hoviyat_add_chat_members',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_user_ids:[...new Set(uuids)]
    });
    if(error) throw error;
    const addedUuids=Array.isArray((data as any)?.added_user_ids)
      ? (data as any).added_user_ids.map((id:any)=>String(id)).filter(Boolean)
      : [];
    await this.refresh();
    if(!addedUuids.length) return [];
    const {data:resolved,error:resolveError}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',p_entity_ids:addedUuids
    });
    if(resolveError) throw resolveError;
    const peerIds=(resolved||[]).map((row:any)=>Number(row.peer_id))
      .filter((id:number)=>Number.isSafeInteger(id)&&id>0);
    return peerIds.length?this.users.getApiUsers(peerIds):[];
  }
  async inviteToChannel(chatId:unknown,userIds:unknown[]):Promise<any[]> {
    const ctx=this.context(chatId);
    if(ctx.chatType!=='channel') throw new Error('HOVIYAT_EXPECTED_CHANNEL');
    return this.addMembers(chatId,userIds);
  }
  async addChatUser(chatId:unknown,userId:unknown):Promise<any[]> {
    return this.addMembers(chatId,Array.isArray(userId)?userId:[userId]);
  }
  async addToChat(chatId:unknown,userIds:unknown[]):Promise<any[]> {
    return this.addMembers(chatId,Array.isArray(userIds)?userIds:[userIds]);
  }
  async joinChannel(chatId:unknown):Promise<unknown> {
    const ctx=this.context(chatId);
    const {data,error}=await this.supabase.rpc('hoviyat_join_public_chat',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId
    });
    if(error) throw error;
    if((data as any)?.status==='joined'||(data as any)?.status==='already_member') await this.refresh();
    return data;
  }
  async joinChat(chatId:unknown):Promise<unknown> {
    return this.joinChannel(chatId);
  }
  async leaveChannel(chatId:unknown):Promise<void> {
    const ctx=this.context(chatId);
    if(ctx.chatType!=='channel') throw new Error('HOVIYAT_EXPECTED_CHANNEL');
    const {error}=await this.supabase.rpc('unsubscribe_channel',{p_channel_id:ctx.chatId});
    if(error) throw error;
    await this.refresh();
  }
  async leaveChat(chatId:unknown):Promise<void> {
    const ctx=this.context(chatId);
    if(ctx.chatType!=='group') throw new Error('HOVIYAT_EXPECTED_GROUP');
    const self=await this.users.getSelf();
    const uid=await this.users.getHoviyatUserUuid(self.id);
    const {error}=await this.supabase.rpc('remove_group_member',{p_group_id:ctx.chatId,p_uid:uid});
    if(error) throw error;
    await this.refresh();
  }
  async leave(chatId:unknown):Promise<void> {
    const ctx=this.context(chatId);
    return ctx.chatType==='group'?this.leaveChat(chatId):this.leaveChannel(chatId);
  }
  async deleteChat(chatId:unknown):Promise<boolean> {
    const ctx=this.context(chatId);
    const {data,error}=await this.supabase.from('groups').delete().eq('id',ctx.chatId).select('id').maybeSingle();
    if(error) throw error;
    if(!data) throw new Error('HOVIYAT_GROUP_DELETE_DENIED_OR_NOT_FOUND');
    await this.refresh();
    return true;
  }
  async deleteChannel(chatId:unknown):Promise<boolean> {
    const ctx=this.context(chatId);
    if(ctx.chatType!=='channel') throw new Error('HOVIYAT_EXPECTED_CHANNEL');
    const {data,error}=await this.supabase.from('channels').delete().eq('id',ctx.chatId).select('id').maybeSingle();
    if(error) throw error;
    if(!data) throw new Error('HOVIYAT_CHANNEL_DELETE_DENIED_OR_NOT_FOUND');
    await this.refresh();
    return true;
  }
  async delete(chatId:unknown):Promise<boolean> {
    return this.context(chatId).chatType==='group'?this.deleteChat(chatId):this.deleteChannel(chatId);
  }
  processChatInviteJoinResult(result:any):any {
    return result?.updates||result;
  }
  async migrateChat(chatId:unknown):Promise<number> {
    // HOVIYAT groups are native full-featured group entities; no Telegram-style
    // basic-group to supergroup migration or duplicate channel is required.
    const id=Math.abs(numericPeer(chatId));
    const ctx=this.context(-id);
    if(ctx.chatType!=='group') throw new Error('HOVIYAT_EXPECTED_GROUP');
    return id;
  }
  async convertToGigagroup(_chatId:unknown):Promise<never> {
    throw new Error('HOVIYAT_CHANNEL_CONVERSION_NOT_AVAILABLE');
  }
  canManageDirectMessages(chatId:unknown):boolean {
    const chat=this.getChat(chatId) as any;
    return Boolean(chat?.paid_messages_enabled && this.hasRights(chatId,'change_info'));
  }

  async editTitle(chatId:unknown,title:string):Promise<number> {
    await this.updateSettings(chatId,{title});
    return Math.abs(numericPeer(chatId));
  }
  async editAbout(chatId:unknown,about:string):Promise<void> {
    await this.updateSettings(chatId,{description:about});
  }
  private async setStoredChatPhoto(chatId:unknown,storagePath:string|null):Promise<void> {
    const ctx=this.context(chatId);
    const publicUrl=storagePath
      ? this.supabase.storage.from('hoviyat-chat-photos').getPublicUrl(storagePath).data.publicUrl
      : null;
    const {error}=await this.supabase.rpc('hoviyat_set_chat_photo',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,
      p_storage_path:storagePath,p_public_url:publicUrl
    });
    if(error) throw error;
    await this.refresh();
  }
  async editPhoto(chatId:unknown,photo:unknown):Promise<void> {
    if(photo===null||photo===undefined) {
      await this.setStoredChatPhoto(chatId,null);
      return;
    }
    const candidate:any=photo;
    const file:any=(typeof Blob!=='undefined'&&candidate instanceof Blob)
      ? candidate
      : candidate?.file instanceof Blob ? candidate.file
      : candidate?.blob instanceof Blob ? candidate.blob
      : candidate?.data instanceof Blob ? candidate.data
      : null;
    if(!file) throw new Error('HOVIYAT_CHAT_PHOTO_FILE_REQUIRED');
    const mime=String(file.type||candidate?.mimeType||'');
    const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/avif':'avif'};
    const extension=extensions[mime];
    if(!extension) throw new Error('HOVIYAT_CHAT_PHOTO_MIME_NOT_ALLOWED');
    if(Number(file.size||0)>5*1024*1024) throw new Error('HOVIYAT_CHAT_PHOTO_TOO_LARGE');
    const {data:authData,error:authError}=await this.supabase.auth.getUser();
    if(authError) throw authError;
    const uid=authData.user?.id;
    if(!uid) throw new Error('HOVIYAT_AUTH_REQUIRED');
    const ctx=this.context(chatId);
    const objectPath=uid+'/'+ctx.chatType+'/'+ctx.chatId+'/'+crypto.randomUUID()+'.'+extension;
    const {error:uploadError}=await this.supabase.storage.from('hoviyat-chat-photos').upload(objectPath,file,{
      contentType:mime,upsert:false,cacheControl:'31536000'
    });
    if(uploadError) throw uploadError;
    try {
      await this.setStoredChatPhoto(chatId,objectPath);
    } catch(error) {
      // Remove the just-uploaded object if the authorized database update fails.
      await this.supabase.storage.from('hoviyat-chat-photos').remove([objectPath]).catch((): void => undefined);
      throw error;
    }
  }
  async setExistingPhoto(chatId:unknown,photo:unknown):Promise<void> {
    const value=photo as any;
    const path=typeof value==='string'?value:String(value?.hoviyat_storage_path||value?.storage_path||'');
    if(!path) {
      if(value?.file||value?.blob||(typeof Blob!=='undefined'&&value instanceof Blob)) return this.editPhoto(chatId,value);
      throw new Error('HOVIYAT_EXISTING_CHAT_PHOTO_NOT_FOUND');
    }
    await this.setStoredChatPhoto(chatId,path);
  }
  async deletePhoto(chatId:unknown):Promise<void> {
    await this.setStoredChatPhoto(chatId,null);
  }
  async updateUsername(chatId:unknown,username:string):Promise<boolean> {
    const normalized=String(username||'').trim().replace(/^@/,'').toLowerCase();
    await this.updateSettings(chatId,{username:normalized});
    return true;
  }
  async checkUsername(chatId:unknown,username:string):Promise<boolean> {
    const ctx=this.context(chatId);
    const normalized=String(username||'').trim().replace(/^@/,'').toLowerCase();
    const {data,error}=await this.supabase.rpc('hoviyat_check_chat_username',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_username:normalized
    });
    if(error) throw error;
    return Boolean(data);
  }
  async deactivateAllUsernames(chatId:unknown):Promise<void> {
    await this.updateUsername(chatId,'');
  }
  getChatString(chatId:unknown):string {
    return 'c'+Math.abs(numericPeer(chatId));
  }
  getChatSearchText(chatId:unknown):string {
    const chat=this.getChat(chatId) as any;
    return [chat?.title,chat?.username,chat?.about,chat?.description].filter(Boolean).join(' ').toLowerCase();
  }
  getStarsAmount(chatId:unknown):number {
    const chat=this.getChat(chatId) as any;
    return Math.max(0,Number(chat?.paid_messages_stars||0));
  }
  getChannels(ids:unknown[]):Record<number,any> {
    const result:Record<number,any>={};
    for(const value of ids||[]) {
      const id=Math.abs(numericPeer(value));
      const chat=this.dialogs.getChat(-id);
      if(chat?._==='channel') result[id]=chat;
    }
    return result;
  }
  async resolveChannel(value:unknown):Promise<any> {
    if((typeof value==='number'&&Number.isSafeInteger(value))||(typeof value==='string'&&value.trim()!==''&&Number.isSafeInteger(Number(value)))) {
      const chat=this.getChat(value);
      if(chat?._==='channel') return chat;
      throw new Error('HOVIYAT_CHANNEL_NOT_FOUND');
    }
    const username=String(value||'').trim().replace(/^@/,'').toLowerCase();
    if(!username) throw new Error('HOVIYAT_INVALID_CHANNEL_USERNAME');
    const {data,error}=await this.supabase.from('channels').select('id').eq('username',username).maybeSingle();
    if(error) throw error;
    if(!data?.id) throw new Error('HOVIYAT_CHANNEL_NOT_FOUND');
    const {data:mapped,error:mapError}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:'channel',p_entity_ids:[String(data.id)]
    });
    if(mapError) throw mapError;
    const peerId=Number(mapped?.[0]?.peer_id);
    if(!Number.isSafeInteger(peerId)||peerId<=0) throw new Error('HOVIYAT_CHANNEL_PEER_ID_UNAVAILABLE');
    await this.dialogs.refreshFromSupabase();
    const chat=this.getChat(-peerId);
    if(!chat) throw new Error('HOVIYAT_CHANNEL_NOT_FOUND');
    return chat;
  }
  async makeChannelPrivate(chatId:unknown):Promise<boolean> {
    await this.updateSettings(chatId,{is_public:false,username:''});
    return true;
  }
  async editChatDefaultBannedRights(chatId:unknown,bannedRights:any):Promise<void> {
    const flags=rightsFlags(bannedRights);
    const permissions:Record<string,boolean>={};
    for(const [key,value] of Object.entries(flags)) permissions[key]=!value;
    await this.updateSettings(chatId,{permissions});
  }
  async editAdmin(chatId:unknown,participant:unknown,rights:unknown,rank=''):Promise<number> {
    const ctx=this.context(chatId);
    const peer=participantPeer(participant);
    const userId=await this.users.getHoviyatUserUuid(peer);
    const {error}=await this.supabase.rpc('hoviyat_set_chat_admin',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_user_id:userId,
      p_rights:rightsFlags(rights),p_rank:rank
    });
    if(error) throw error;
    await this.refresh();
    return Math.abs(numericPeer(chatId));
  }
  async editBanned(chatId:unknown,participant:unknown,bannedRights:any):Promise<void> {
    const ctx=this.context(chatId);
    const peer=participantPeer(participant);
    const userId=await this.users.getHoviyatUserUuid(peer);
    const {error}=await this.supabase.rpc('hoviyat_set_chat_member_restriction',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_user_id:userId,
      p_rights:rightsFlags(bannedRights),
      p_until_at:untilTimestamp(bannedRights?.until_date),
      p_reason:String(bannedRights?.reason||'')
    });
    if(error) throw error;
    await this.refresh();
  }
  async clearChannelParticipantBannedRights(chatId:unknown,participant:unknown):Promise<void> {
    await this.editBanned(chatId,participant,{pFlags:{}});
  }
  async kickFromChannel(chatId:unknown,participant:unknown):Promise<void> {
    await this.editBanned(chatId,participant,{until_date:0,pFlags:{view_messages:true}});
  }
  async kickFromChat(chatId:unknown,participant:unknown):Promise<void> {
    const ctx=this.context(chatId);
    const peer=participantPeer(participant);
    const userId=await this.users.getHoviyatUserUuid(peer);
    const {error}=await this.supabase.rpc('hoviyat_remove_chat_member',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_user_id:userId
    });
    if(error) throw error;
    await this.refresh();
  }
  async deleteChatUser(chatId:unknown,participant:unknown):Promise<void> {
    await this.kickFromChat(chatId,participant);
  }
  async editParticipantRank(chatId:unknown,participant:unknown,rank:string):Promise<void> {
    const ctx=this.context(chatId);
    const peer=participantPeer(participant);
    const userId=await this.users.getHoviyatUserUuid(peer);
    const {error}=await this.supabase.rpc('hoviyat_set_chat_member_rank',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_user_id:userId,p_rank:String(rank||'').slice(0,32)
    });
    if(error) throw error;
    await this.refresh();
  }

  async setChatAvailableReactions(chatId:unknown,reactions:unknown,options:{reactionsLimit?:number;paidEnabled?:boolean}={}):Promise<void> {
    const settings:Record<string,unknown>={allowed_reactions:reactions};
    if(options.reactionsLimit!==undefined) settings.reactions_limit=options.reactionsLimit;
    if(options.paidEnabled!==undefined) settings.paid_reactions_enabled=options.paidEnabled;
    await this.updateSettings(chatId,settings);
  }
  async updateChannelPaidMessagesPrice(chatId:unknown,stars:number,directMessagesEnabled?:boolean):Promise<void> {
    await this.updateSettings(chatId,{
      paid_messages_stars:Math.max(0,Math.floor(stars)),
      paid_messages_enabled:directMessagesEnabled===undefined?stars>0:Boolean(directMessagesEnabled)
    });
  }
  async toggleParticipantsHidden(chatId:unknown,enabled:boolean):Promise<void> {
    await this.updateSettings(chatId,{participants_hidden:enabled});
  }
  async togglePreHistoryHidden(chatId:unknown,enabled:boolean):Promise<void> {
    await this.updateSettings(chatId,{pre_history_hidden:enabled});
  }
  async toggleSignatures(chatId:unknown,enabled:boolean,profiles=false):Promise<void> {
    await this.updateSettings(chatId,{signatures_enabled:enabled,signatures_profiles_enabled:Boolean(profiles)});
  }
  async toggleJoinToSend(chatId:unknown,enabled:boolean):Promise<void> {
    await this.updateSettings(chatId,{join_to_send:enabled});
  }
  async toggleJoinRequest(chatId:unknown,enabled:boolean,options?:{guardBotId?:number;clearGuardBot?:boolean}):Promise<void> {
    if(options?.guardBotId || options?.clearGuardBot) throw new Error('HOVIYAT_GUARD_BOT_AUTOMATION_NOT_AVAILABLE');
    await this.updateSettings(chatId,{join_approval:enabled});
  }
  async toggleForum(chatId:unknown,enabled:boolean):Promise<void> {
    await this.updateSettings(chatId,{is_forum:enabled});
  }
  async toggleAntiSpam(chatId:unknown,enabled:boolean):Promise<void> {
    await this.updateSettings(chatId,{anti_spam_enabled:enabled});
  }
  async toggleViewForumAsMessages(chatId:unknown,enabled:boolean):Promise<void> {
    await this.updateSettings(chatId,{view_forum_as_messages:enabled});
  }
  async toggleAutotranslation(chatId:unknown,enabled:boolean):Promise<void> {
    await this.updateSettings(chatId,{autotranslation_enabled:enabled});
  }
  async setGroupStickerSet(chatId:unknown,stickerSet?:unknown,isEmoji?:boolean):Promise<void> {
    await this.updateSettings(chatId,{[isEmoji?'emoji_set':'sticker_set']:stickerSet||null});
  }
  async toggleSlowMode(chatId:unknown,seconds:number):Promise<void> {
    await this.updateSettings(chatId,{slow_mode_seconds:seconds});
  }
  async toggleNoForwards(chatId:unknown,enabled:boolean):Promise<void> {
    await this.updateSettings(chatId,{content_protection:enabled});
  }
  isPublic(chatId:unknown):boolean {
    const chat=this.getChat(chatId) as any;
    return Boolean(String(chat?.username||'').trim());
  }
  noForwards(chatId:unknown):boolean {
    return this.dialogs.noForwards(-Math.abs(numericPeer(chatId)));
  }

  getGroupsForDiscussion():any[] {
    const dialogs=this.dialogs.getAllDialogs();
    const seen=new Set<number>();
    const candidates:any[]=[];
    for(const dialog of dialogs) {
      const peerId=Number((dialog as any).peerId);
      if(!Number.isSafeInteger(peerId)||peerId>=0||seen.has(Math.abs(peerId))) continue;
      const chat=this.dialogs.getChat(peerId) as any;
      if(!chat) continue;
      const isDiscussionGroup=chat._==='chat'||(chat._==='channel'&&Boolean(chat.pFlags?.megagroup));
      if(!isDiscussionGroup||!this.dialogs.isDialogMember(peerId)) continue;
      if(!this.dialogs.hasRights(Math.abs(peerId),'change_info')) continue;
      seen.add(Math.abs(peerId));
      candidates.push(chat);
    }
    return candidates;
  }

  async setBoostsToUnblockRestrictions(chatId:unknown,boosts?:number):Promise<void> {
    const ctx=this.context(chatId);
    const count=Math.max(0,Math.min(100000,Math.floor(Number(boosts||0))));
    const {error}=await this.supabase.rpc('hoviyat_set_chat_boost_restriction_threshold',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_boosts:count
    });
    if(error) throw error;
    await this.refresh();
  }

  async setDiscussionGroup(chatId:unknown,groupPeerId:unknown):Promise<void> {
    const source=this.context(chatId);
    const linkedNumeric=groupPeerId===undefined||groupPeerId===null||Number(groupPeerId)===0
      ? 0
      : Math.abs(numericPeer(groupPeerId));
    let linkedId:string|null=null;
    if(linkedNumeric) {
      const target=this.context(-linkedNumeric);
      if(target.chatType!=='group'&&target.chatType!=='channel') throw new Error('HOVIYAT_DISCUSSION_CHAT_INVALID');
      linkedId=target.chatId;
    }
    const {data,error}=await this.supabase.rpc('hoviyat_set_discussion_group',{
      p_chat_type:source.chatType,p_chat_id:source.chatId,p_linked_id:linkedId
    });
    if(error) throw error;
    await this.refresh();
    return data;
  }
  async hideChatJoinRequest(chatId:unknown,userId:unknown,approved:boolean):Promise<void> {
    const ctx=this.context(chatId);
    const uid=await this.users.getHoviyatUserUuid(Math.abs(numericPeer(userId)));
    const {error}=await this.supabase.rpc('hoviyat_review_chat_join_request_by_user',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_user_id:uid,p_approved:approved
    });
    if(error) throw error;
    await this.refresh();
  }
  async hideAllChatJoinRequests(chatId:unknown,approved:boolean,link?:string):Promise<void> {
    const ctx=this.context(chatId);
    const token=link?this.parseInviteToken(link):null;
    const {error}=await this.supabase.rpc('hoviyat_review_all_chat_join_requests',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_approved:approved,p_token:token
    });
    if(error) throw error;
    await this.refresh();
  }
  async fetchAdminLogs(options:any):Promise<any[]> {
    const ctx=this.context(options?.channelId??options?.chatId);
    const adminIds:string[]=[];
    for(const peer of (options?.admins||[])) {
      adminIds.push(await this.users.getHoviyatUserUuid(Math.abs(numericPeer(peer))));
    }
    const offsetId=options?.offsetId===undefined||options?.offsetId===null
      ? null : String(options.offsetId);
    const {data,error}=await this.supabase.rpc('hoviyat_get_chat_admin_logs',{
      p_chat_type:ctx.chatType,
      p_chat_id:ctx.chatId,
      p_offset_id:offsetId,
      p_limit:Math.max(1,Math.min(100,Number(options?.limit||50))),
      p_search:String(options?.search||''),
      p_flags:options?.flags||{},
      p_admin_ids:options?.admins===undefined?null:adminIds
    });
    if(error) throw error;
    const rows=Array.isArray((data as any)?.items)?(data as any).items:[];
    const userUuids=[...new Set(rows.flatMap((row:any)=>[row.actor_id,row.target_user_id]).filter(Boolean).map(String))];
    const {data:resolved,error:resolveError}=userUuids.length
      ? await this.supabase.rpc('resolve_hoviyat_peer_ids',{p_entity_type:'user',p_entity_ids:userUuids})
      : {data:[],error:null};
    if(resolveError) throw resolveError;
    const peerByUuid=new Map<string,number>();
    for(const row of resolved||[]) peerByUuid.set(String((row as any).entity_uuid),Number((row as any).peer_id));
    const peers=[...new Set([...peerByUuid.values()])];
    if(peers.length) await this.users.getApiUsers(peers);

    const flags=(rights:any)=> {
      const out:Record<string,boolean>={};
      if(rights&&typeof rights==='object') for(const [key,value] of Object.entries(rights)) if(typeof value==='boolean') out[key]=value;
      return out;
    };
    return rows.map((row:any)=>{
      const actorPeer=peerByUuid.get(String(row.actor_id))||0;
      const targetPeer=peerByUuid.get(String(row.target_user_id))||0;
      const details=row.details||{};
      const previous=details.previous;
      const next=details.new;
      const date=Math.floor(Date.parse(row.created_at||'')/1000)||Number(row.date)||Math.floor(Date.now()/1000);
      const participant={_:'channelParticipant',date,user_id:targetPeer,pFlags:{}};
      let action:any={_:'channelAdminLogEventActionToggleNoForwards',new_value:false};
      const name=String(row.action||'');
      if(name==='member_joined'||name==='member_rejoined'||name==='join_request_approved') {
        action={_:'channelAdminLogEventActionParticipantJoin'};
      } else if(name==='member_left'||name==='group_remove') {
        action={_:'channelAdminLogEventActionParticipantLeave'};
      } else if(name==='group_ban'||name==='member_restrictions_changed') {
        const before=flags(details.previous_rights);
        const after=flags(details.new_rights);
        const isBanned=Boolean(after.view_messages);
        const bannedRights={_:'chatBannedRights',until_date:details.new_until?Math.floor(Date.parse(details.new_until)/1000):0,pFlags:after};
        const newParticipant=isBanned
          ? {_:'channelParticipantBanned',date,peer:{_:'peerUser',user_id:targetPeer},kicked_by:actorPeer,banned_rights:bannedRights,pFlags:{left:true}}
          : {...participant};
        const prevParticipant=before.view_messages
          ? {_:'channelParticipantBanned',date,peer:{_:'peerUser',user_id:targetPeer},kicked_by:actorPeer,banned_rights:{_:'chatBannedRights',pFlags:before},pFlags:{left:true}}
          : participant;
        action={_:'channelAdminLogEventActionParticipantToggleBan',prev_participant:prevParticipant,new_participant:newParticipant};
      } else if(name==='admin_rights_changed') {
        const before=flags(details.previous_rights);
        const after=flags(details.new_rights);
        action={
          _:'channelAdminLogEventActionParticipantToggleAdmin',
          prev_participant:{...participant,admin_rights:{_:'chatAdminRights',pFlags:before}},
          new_participant:{...participant,admin_rights:{_:'chatAdminRights',pFlags:after}}
        };
      } else if(name==='member_rank_changed') {
        action={_:'channelAdminLogEventActionParticipantEditRank',prev_rank:String(details.previous_rank||''),new_rank:String(details.new_rank||'')};
      } else if(name.startsWith('setting_')) {
        const key=name.slice('setting_'.length);
        const newValue=next;
        const oldValue=previous;
        const map:Record<string,string>={
          name:'channelAdminLogEventActionChangeTitle',
          description:'channelAdminLogEventActionChangeAbout',
          rules:'channelAdminLogEventActionChangeAbout',
          username:'channelAdminLogEventActionChangeUsername',
          content_protection:'channelAdminLogEventActionToggleNoForwards',
          slow_mode_seconds:'channelAdminLogEventActionToggleSlowMode',
          anti_spam_enabled:'channelAdminLogEventActionToggleAntiSpam',
          is_forum:'channelAdminLogEventActionToggleForum',
          pre_history_hidden:'channelAdminLogEventActionTogglePreHistoryHidden',
          join_approval:'channelAdminLogEventActionToggleInvites',
          signatures_enabled:'channelAdminLogEventActionToggleSignatures',
          signatures_profiles_enabled:'channelAdminLogEventActionToggleSignatureProfiles',
          autotranslation_enabled:'channelAdminLogEventActionToggleAutotranslation',
          allowed_reactions:'channelAdminLogEventActionChangeAvailableReactions',
          discussion_group_id:'channelAdminLogEventActionChangeLinkedChat'
        };
        action={_:(map[key]||'channelAdminLogEventActionToggleNoForwards'),new_value:newValue,prev_value:oldValue};
      } else if(name.startsWith('invite_link_')) {
        action={_:'channelAdminLogEventActionToggleInvites',new_value:name!=='invite_link_deleted'&&name!=='invite_link_revoked'};
      } else if(name.startsWith('join_request_')) {
        action={_:'channelAdminLogEventActionParticipantJoin'};
      }
      return {
        _:'channelAdminLogEvent',
        id:Number(row.id),
        date,
        user_id:actorPeer,
        action,
        pFlags:{}
      };
    });
  }

  async getAdminLogs(options:any):Promise<{items:any[]}> {
    return {items:await this.fetchAdminLogs(options)};
  }

  parseInviteToken(link:string):string {
    const match=String(link).match(/(?:join\/)([a-f0-9]{48})$/i);
    if(!match) throw new Error('HOVIYAT_INVALID_INVITE_LINK');
    return match[1];
  }
}
