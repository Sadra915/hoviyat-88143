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
    if(rights===undefined && this.isSendRight(right) && this.isRestrictionLiftedByBoosts(chatId,right)) return true;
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
    if(!chat || Number(chat.boosts_unrestrict||0)<=0) return false;
    const restricted=Array.isArray(chat.hoviyat_restricted_actions)?chat.hoviyat_restricted_actions:[];
    if(action && (restricted.includes(action) || (action==='send_plain'&&restricted.includes('send_messages')))) return false;
    return true;
  }
  isRestrictionLiftedByBoosts(chatId:unknown,action?:string):boolean {
    if(!this.canBoostsLiftRestriction(chatId,action)) return false;
    const chat=this.getChat(chatId) as any;
    return Number(chat?.boosts_applied||0)>=Number(chat?.boosts_unrestrict||0);
  }
  saveApiChat(chat:any):void { this.dialogs.saveApiChat(chat); }
  saveApiChats(chats:any[]):void { this.dialogs.saveApiChats(chats); }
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
  async updateUsername(chatId:unknown,username:string):Promise<boolean> {
    await this.updateSettings(chatId,{username});
    return true;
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
      if(!this.hasRights(peerId,'change_info')) continue;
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
      linkedId=target.entityUuid;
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
  parseInviteToken(link:string):string {
    const match=String(link).match(/(?:join\/)([a-f0-9]{48})$/i);
    if(!match) throw new Error('HOVIYAT_INVALID_INVITE_LINK');
    return match[1];
  }
}
