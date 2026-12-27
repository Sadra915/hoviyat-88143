import type {SupabaseClient} from '@supabase/supabase-js';
import type {Message,Peer,Reaction} from '@layer';
import Emoji from '@config/emoji';
import {encodeEmoji,emojiFromCodePoints} from '@vendor/emoji';
import type {HoviyatUsersManager} from './usersManager';
import type {HoviyatDialogsManager} from './dialogsManager';
import {readHoviyatSettings,dispatchHoviyatStateManager} from './stateStore';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import rootScope from '@lib/rootScope';

type ConversationInfo={kind:'user'|'group'|'channel'|'system';entityUuid:string};
type SystemMessageRow={message_id:number|string;event_id:string;title:string;body:string;created_at:string;read_at:string|null;event_type:string};
type PrivateChatRow={id:string;members:string[]};
type ChatMessageRow={
  id:string;chat_id:string;sender_id:string;type:string;body:string|null;
  media_url:string|null;duration:number|null;waveform:any;reactions:any;
  created_at:string;reply_to:string|null;edited_at?:string|null;deleted_at?:string|null;
};
type GroupMessageRow={
  id:string;group_id:string;sender_id:string;sender_name:string;type:string;body:string|null;
  media_url:string|null;duration:number|null;waveform:any;reactions:any;
  created_at:string;reply_to:string|null;edited_at?:string|null;deleted_at?:string|null;
};
type ChannelPostRow={
  id:string;channel_id:string;sender_id:string;type:string;body:string|null;
  media_url:string|null;duration:number|null;waveform:any;reactions:any;
  created_at:string;reply_to:string|null;edited_at?:string|null;deleted_at?:string|null;
};
type HoviyatMessageRow=ChatMessageRow|GroupMessageRow|ChannelPostRow;
type IdentityRow={message_id:number|string;message_uuid:string;message_type:string};
type PeerIdentityRow={entity_uuid:string;peer_id:number|string};

function unixDate(value:string):number {
  const ms=Date.parse(value);
  return Number.isFinite(ms)?Math.floor(ms/1000):Math.floor(Date.now()/1000);
}
const HOVIYAT_DEFAULT_REACTIONS=['👍','❤️','😂','😮','😢','🙏','🔥','👏','🎉','💯','🤔','🥰'];
const EMPTY_REACTION_DOCUMENT={_:'documentEmpty',id:0} as any;
function toSafeInt(value:unknown):number|undefined {
  const n=typeof value==='number'?value:typeof value==='string'&&/^\d+$/.test(value)?Number(value):NaN;
  return Number.isSafeInteger(n)&&n>0?n:undefined;
}

export class HoviyatMessagesManager {
  private messagesByPeer=new Map<number,Map<number,any>>();
  private uuidByPeerAndMid=new Map<number,Map<number,string>>();
  private loadedHistory=new Map<number,{count:number;isEnd:boolean}>();
  private selfUuid?:string;
  private selfPeerId?:number;
  private realtimeChannels=new Map<number,any>();
  private realtimeRefreshTimers=new Map<number,ReturnType<typeof setTimeout>>();
  private realtimeRefreshInFlight=new Set<number>();
  private realtimeRefreshPending=new Set<number>();
  private availableReactionsCache:any[]|undefined;
  private reactionByEmoji=new Map<string,any>();
  private recentReactionCache:string[]|undefined;
  private readMaxByPeer=new Map<number,number>();
  private readAtByPeer=new Map<number,string>();

  constructor(
    private readonly supabase:SupabaseClient,
    private readonly users:HoviyatUsersManager,
    private readonly dialogs:HoviyatDialogsManager
  ) {}

  private async getSelf():Promise<{uuid:string;peerId:number}> {
    const {data,error}=await this.supabase.auth.getUser();
    if(error) throw error;
    if(!data.user?.id) throw new Error('HOVIYAT_AUTH_REQUIRED');
    if(this.selfUuid&&this.selfPeerId) return {uuid:this.selfUuid,peerId:this.selfPeerId};
    const user=await this.users.getSelf();
    const peerId=toSafeInt(user.id);
    if(!peerId) throw new Error('HOVIYAT_SELF_PEER_ID_INVALID');
    this.selfUuid=data.user.id;
    this.selfPeerId=peerId;
    return {uuid:data.user.id,peerId};
  }

  private requireConversation(peerId:number):ConversationInfo {
    const info=this.dialogs.getConversationInfo(peerId);
    if(!info) throw new Error('HOVIYAT_CONVERSATION_NOT_FOUND');
    return info;
  }

  private async getPrivateChatId(otherUuid:string):Promise<string> {
    const {uuid}=await this.getSelf();
    const {data,error}=await this.supabase.from('chats')
      .select('id,members')
      .contains('members',[uuid,otherUuid])
      .limit(10);
    if(error) throw error;
    const chat=(data||[] as PrivateChatRow[]).find((row:any)=>
      Array.isArray(row.members)&&row.members.length===2&&row.members.includes(uuid)&&row.members.includes(otherUuid)
    );
    if(!chat?.id) throw new Error('HOVIYAT_PRIVATE_CHAT_NOT_FOUND');
    return chat.id;
  }

  private async getRows(peerId:number,limit:number,before?:string):Promise<{kind:'chat'|'group'|'channel';conversationKey:string;rows:HoviyatMessageRow[]}> {
    const info=this.requireConversation(peerId);
    if(info.kind==='user') {
      const chatId=await this.getPrivateChatId(info.entityUuid);
      const {data,error}=await this.supabase.rpc('get_hoviyat_messages',{
        p_peer_id:peerId,
        p_limit:limit,
        p_before:before||null
      });
      if(error) throw error;
      return {kind:'chat',conversationKey:chatId,rows:(data||[]) as ChatMessageRow[]};
    }
    const {data,error}=await this.supabase.rpc('get_hoviyat_messages',{
      p_peer_id:peerId,
      p_limit:limit,
      p_before:before||null
    });
    if(error) throw error;
    return info.kind==='channel'
      ? {kind:'channel',conversationKey:info.entityUuid,rows:(data||[]) as ChannelPostRow[]}
      : {kind:'group',conversationKey:info.entityUuid,rows:(data||[]) as GroupMessageRow[]};
  }

  private async readMarkerAt(
    kind:'chat'|'group'|'channel',
    conversationKey:string,
    selfUuid:string
  ):Promise<string|undefined> {
    if(kind==='channel') return undefined;
    const table=kind==='chat'?'chats':'groups';
    const {data,error}=await this.supabase.from(table)
      .select('last_read')
      .eq('id',conversationKey)
      .maybeSingle();
    if(error) throw error;
    const markers=(data as any)?.last_read;
    const value=markers&&typeof markers==='object'?markers[selfUuid]:undefined;
    if(typeof value!=='string') return undefined;
    const timestamp=Date.parse(value);
    return Number.isFinite(timestamp)?new Date(timestamp).toISOString():undefined;
  }

  private calculateReadMax(
    rows:HoviyatMessageRow[],
    messageIds:Map<string,number>,
    readAt?:string
  ):number {
    if(!readAt) return 0;
    const marker=Date.parse(readAt);
    if(!Number.isFinite(marker)) return 0;
    let max=0;
    for(const row of rows) {
      const created=Date.parse(row.created_at);
      const messageId=messageIds.get(row.id)||0;
      if(Number.isFinite(created)&&created<=marker&&messageId>max) max=messageId;
    }
    return max;
  }

  private async ensureRealtimeSubscription(peerId:number,kind:'chat'|'group'|'channel',conversationKey:string):Promise<void> {
    if(this.realtimeChannels.has(peerId)) return;
    const {uuid}=await this.getSelf();
    const table=kind==='chat'?'chat_messages':kind==='group'?'group_messages':'channel_posts';
    const column=kind==='chat'?'chat_id':kind==='group'?'group_id':'channel_id';
    const channel=this.supabase
      .channel('hoviyat-messages:'+uuid+':'+peerId)
      .on('postgres_changes',{
        event:'*',
        schema:'public',
        table,
        filter:column+'=eq.'+conversationKey
      },()=>this.scheduleRealtimeRefresh(peerId))
      .subscribe((status:string)=>{
        if(status==='CHANNEL_ERROR'||status==='TIMED_OUT') {
          console.warn('[HOVIYAT] Realtime subscription unavailable:',table,peerId,status);
        }
      });
    this.realtimeChannels.set(peerId,channel);
  }

  private scheduleRealtimeRefresh(peerId:number):void {
    const current=this.realtimeRefreshTimers.get(peerId);
    if(current) clearTimeout(current);
    const timer=setTimeout(()=>{
      this.realtimeRefreshTimers.delete(peerId);
      void this.refreshPeerFromRealtime(peerId);
    },100);
    this.realtimeRefreshTimers.set(peerId,timer);
  }

  private async refreshPeerFromRealtime(peerId:number):Promise<void> {
    if(this.realtimeRefreshInFlight.has(peerId)) {
      this.realtimeRefreshPending.add(peerId);
      return;
    }
    this.realtimeRefreshInFlight.add(peerId);
    try {
      await this.getHistory({peerId,limit:100});
      await this.dialogs.refreshFromSupabase();
      rootScope.dispatchEvent('history_reload',peerId as any);
      const dialog=this.dialogs.getDialogOnly(peerId);
      if(dialog) rootScope.dispatchEvent('dialogs_multiupdate',new Map([[peerId,{dialog}]]) as any);
    } catch(error) {
      console.warn('[HOVIYAT] Realtime message refresh failed:',peerId,error instanceof Error?error.message:String(error));
    } finally {
      this.realtimeRefreshInFlight.delete(peerId);
      if(this.realtimeRefreshPending.delete(peerId)) this.scheduleRealtimeRefresh(peerId);
    }
  }

  private async getBeforeTimestamp(peerId:number,messageId:number):Promise<string|undefined> {
    const knownUuid=this.uuidByPeerAndMid.get(peerId)?.get(messageId);
    let messageUuid=knownUuid;
    if(!messageUuid) {
      const {data,error}=await this.supabase.rpc('get_hoviyat_message_identity',{
        p_peer_id:peerId,
        p_message_ids:[messageId]
      });
      if(error) throw error;
      messageUuid=(data||[])[0]?.message_uuid;
    }
    if(!messageUuid) return undefined;
    const info=this.requireConversation(peerId);
    if(info.kind==='user') {
      const chatId=await this.getPrivateChatId(info.entityUuid);
      const {data,error}=await this.supabase.from('chat_messages').select('created_at').eq('id',messageUuid).eq('chat_id',chatId).maybeSingle();
      if(error) throw error;
      return data?.created_at;
    }
    const table=info.kind==='channel'?'channel_posts':'group_messages';
    const foreignKey=info.kind==='channel'?'channel_id':'group_id';
    const {data,error}=await this.supabase.from(table).select('created_at').eq('id',messageUuid).eq(foreignKey,info.entityUuid).maybeSingle();
    if(error) throw error;
    return data?.created_at;
  }

  private async resolveMessageIds(peerId:number,rows:HoviyatMessageRow[]):Promise<Map<string,number>> {
    const uuids=[...new Set(rows.flatMap(row=>[row.id,('reply_to' in row ? row.reply_to : null)].filter((v):v is string=>Boolean(v))))];
    if(!uuids.length) return new Map();
    const {data,error}=await this.supabase.rpc('resolve_hoviyat_message_ids',{
      p_peer_id:peerId,
      p_message_ids:uuids
    });
    if(error) throw error;
    return new Map((data||[]).map((row:IdentityRow)=>[row.message_uuid,Number(row.message_id)]));
  }

  private async resolveSenderPeerIds(rows:HoviyatMessageRow[]):Promise<Map<string,number>> {
    const senderUuids=[...new Set(rows.map(row=>row.sender_id).filter(Boolean))];
    if(!senderUuids.length) return new Map();
    const {data,error}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',
      p_entity_ids:senderUuids
    });
    if(error) throw error;
    return new Map((data||[]).map((row:PeerIdentityRow)=>[row.entity_uuid,Number(row.peer_id)]));
  }

  private cache(peerId:number,message:Message.message,messageUuid:string) {
    let byId=this.messagesByPeer.get(peerId);
    if(!byId) this.messagesByPeer.set(peerId,byId=new Map());
    byId.set(message.mid!,message);
    let uuidMap=this.uuidByPeerAndMid.get(peerId);
    if(!uuidMap) this.uuidByPeerAndMid.set(peerId,uuidMap=new Map());
    uuidMap.set(message.mid!,messageUuid);
  }

  private toReactionModel(raw:unknown,selfUuid:string):any {
    const values=raw&&typeof raw==='object'?raw as Record<string,unknown>:{};
    const counts=new Map<string,{count:number;chosen:boolean}>();
    for(const [userId,value] of Object.entries(values)) {
      if(typeof value!=='string'||!value.trim()) continue;
      const item=counts.get(value)||{count:0,chosen:false};
      item.count++;
      if(userId===selfUuid) item.chosen=true;
      counts.set(value,item);
    }
    return {
      _:'messageReactions',
      pFlags:{},
      results:[...counts.entries()].map(([emoticon,item])=>({
        _:'reactionCount',
        count:item.count,
        reaction:{_:'reactionEmoji',emoticon},
        chosen_order:item.chosen?0:undefined
      }))
    };
  }

  private applyReactionModel(message:any,raw:Record<string,string>,selfUuid:string) {
    const reactions=this.toReactionModel(raw,selfUuid);
    message.hoviyat_reactions_raw={...raw};
    message.reactions=reactions;
    return reactions;
  }

  private buildAvailableReaction(emoticon:string,codePoints:string):any {
    const hoviyatEmojiUrl='assets/img/emoji/'+codePoints+'.png';
    const staticIcon={
      ...EMPTY_REACTION_DOCUMENT,
      stickerEmojiRaw:emoticon,
      hoviyatEmojiUrl
    };
    return {
      _:'availableReaction',
      pFlags:{},
      reaction:emoticon,
      title:emoticon,
      static_icon:staticIcon,
      appear_animation:EMPTY_REACTION_DOCUMENT,
      select_animation:EMPTY_REACTION_DOCUMENT,
      activate_animation:EMPTY_REACTION_DOCUMENT,
      effect_animation:EMPTY_REACTION_DOCUMENT,
      around_animation:undefined,
      center_icon:undefined,
      hoviyatEmojiUrl
    };
  }

  private ensureAvailableReactions():any[] {
    if(this.availableReactionsCache) return this.availableReactionsCache;
    const values=Object.keys(Emoji).map(codePoints=>({
      codePoints,
      emoticon:emojiFromCodePoints(codePoints)
    })).filter(item=>!!item.emoticon);
    this.availableReactionsCache=values.map(item=>this.buildAvailableReaction(item.emoticon,item.codePoints));
    this.reactionByEmoji.clear();
    for(const reaction of this.availableReactionsCache) {
      this.reactionByEmoji.set(encodeEmoji(reaction.reaction),reaction);
      this.reactionByEmoji.set(reaction.reaction,reaction);
    }
    return this.availableReactionsCache;
  }

  getAvailableReactions():any[] {
    return this.ensureAvailableReactions();
  }

  getActiveAvailableReactions():any[] { return this.ensureAvailableReactions(); }
  getTopReactions():any[] {
    return HOVIYAT_DEFAULT_REACTIONS.slice(0,8).map(emoticon=>({_:'reactionEmoji',emoticon}));
  }
  async getRecentReactions():Promise<any[]> {
    if(!this.recentReactionCache) {
      const {data,error}=await this.supabase
        .from('hoviyat_webk_state')
        .select('value')
        .eq('state_key','recentReactions')
        .maybeSingle();
      if(error) throw error;
      const raw=Array.isArray((data as any)?.value)?(data as any).value:[];
      this.recentReactionCache=raw.filter((value:unknown):value is string=>
        typeof value==='string' && !!this.getReactionCached(value)
      ).slice(0,20);
    }
    return this.recentReactionCache.map(emoticon=>({_:'reactionEmoji',emoticon}));
  }
  getTagReactions():any[] {
    throw new Error('HOVIYAT_REACTION_TAGS_NOT_CONFIGURED');
  }
  getQuickReactionOptions():any[] {
    return HOVIYAT_DEFAULT_REACTIONS.map(emoticon=>this.getReactionCached(emoticon)).filter(Boolean);
  }
  getQuickReaction():any {
    const stored=(readHoviyatSettings() as any)?.reactions_default;
    const emoticon=stored?._==='reactionEmoji'?String(stored.emoticon||''):'';
    return this.getReactionCached(emoticon)||this.getReactionCached('👍');
  }
  async setDefaultReaction(reaction:any):Promise<boolean> {
    const emoticon=reaction?._==='availableReaction'?String(reaction.reaction||'')
      :reaction?._==='reactionEmoji'?String(reaction.emoticon||''):'';
    if(!emoticon||!this.getReactionCached(emoticon)) throw new Error('HOVIYAT_REACTION_NOT_SUPPORTED');
    const value:Reaction={_:'reactionEmoji',emoticon};
    await dispatchHoviyatStateManager('setByKey',['settings.reactions_default',value]);
    rootScope.dispatchEvent('quick_reaction',value);
    return true;
  }
  getReactionCached(reaction:string):any {
    const key=String(reaction||'');
    const cached=this.reactionByEmoji.get(key)||this.reactionByEmoji.get(encodeEmoji(key));
    if(cached) return cached;
    const codePoints=encodeEmoji(key);
    if(!Object.prototype.hasOwnProperty.call(Emoji,codePoints)) return undefined;
    const emoticon=emojiFromCodePoints(codePoints);
    const model=this.buildAvailableReaction(emoticon,codePoints);
    this.reactionByEmoji.set(key,model);
    this.reactionByEmoji.set(codePoints,model);
    this.reactionByEmoji.set(emoticon,model);
    return model;
  }
  async getReaction(reaction:string):Promise<any> { return this.getReactionCached(reaction); }

  private async persistRecentReaction(reaction:string,userId:string):Promise<void> {
    const current=this.recentReactionCache || (await this.getRecentReactions()).map((item:any)=>item.emoticon);
    const next=[reaction,...current.filter(item=>item!==reaction)].slice(0,20);
    const {error}=await this.supabase.from('hoviyat_webk_state').upsert({
      uid:userId,state_key:'recentReactions',value:next
    },{onConflict:'uid,state_key'});
    if(error) throw error;
    this.recentReactionCache=next;
  }
  getAvailableReactionsForPeer(_peerId:number,_unshiftQuickReaction=false):any {
    return {type:'chatReactionsAll',reactions:this.getTopReactions()};
  }
  getAvailableReactionsByMessage(message?:Message.message,_unshiftQuickReaction=false):any {
    return this.getAvailableReactionsForPeer(Number(message?.peerId),_unshiftQuickReaction);
  }
  isPaidReactionAvailable(_peerId:number):boolean { return false; }
  async getMessagesReactions(_peerId:number,_messageIds:number[]):Promise<void> {
    // Message history already includes the privacy-filtered reaction state from Supabase.
  }

  async sendReaction(options:any):Promise<any> {
    const message=options?.message as any;
    if(!message) throw new Error('HOVIYAT_REACTION_MESSAGE_REQUIRED');
    const peerId=Number(message.peerId);
    const info=this.requireConversation(peerId);
    if(info.kind==='system') throw new Error('HOVIYAT_SYSTEM_CHAT_READ_ONLY');
    const reaction=options.reaction;
    const emoji=reaction?._==='reactionEmoji'?reaction.emoticon
      :reaction?._==='availableReaction'?reaction.reaction
      :undefined;
    if(!emoji||!this.getReactionCached(String(emoji))) {
      if(reaction?._==='reactionPaid') throw new Error('HOVIYAT_PAID_REACTIONS_NOT_ENABLED');
      throw new Error('HOVIYAT_REACTION_NOT_SUPPORTED');
    }
    const messageId=Number(message.mid||message.id);
    const messageUuid=String(message.hoviyat_uuid||this.uuidByPeerAndMid.get(peerId)?.get(messageId)||'');
    if(!Number.isSafeInteger(messageId)||messageId<=0||!messageUuid) {
      throw new Error('HOVIYAT_MESSAGE_IDENTITY_MISSING');
    }
    const {uuid:selfUuid}=await this.getSelf();
    const previous={...(message.hoviyat_reactions_raw||{})} as Record<string,string>;
    const proposed={...previous};
    if(proposed[selfUuid]===emoji) delete proposed[selfUuid];
    else proposed[selfUuid]=emoji;

    if(options.onlyReturn) return this.toReactionModel(proposed,selfUuid);
    if(options.onlyLocalWithUpdate) return this.applyReactionModel(message,proposed,selfUuid);

    let rpcName:string;
    let rpcArgs:Record<string,unknown>;
    if(info.kind==='user') {
      const chatId=await this.getPrivateChatId(info.entityUuid);
      rpcName='toggle_chat_reaction';
      rpcArgs={p_chat_id:chatId,p_message_id:messageUuid,p_emoji:emoji};
    } else if(info.kind==='group') {
      rpcName='toggle_group_reaction';
      rpcArgs={p_group_id:info.entityUuid,p_message_id:messageUuid,p_emoji:emoji};
    } else {
      rpcName='toggle_channel_reaction';
      rpcArgs={p_channel_id:info.entityUuid,p_post_id:messageUuid,p_emoji:emoji};
    }
    const {data,error}=await this.supabase.rpc(rpcName,rpcArgs);
    if(error) throw error;
    const row=(Array.isArray(data)?data[0]:data) as any;
    const raw=(row?.reactions&&typeof row.reactions==='object'?row.reactions:proposed) as Record<string,string>;
    const target=this.messagesByPeer.get(peerId)?.get(messageId)||message;
    await this.persistRecentReaction(String(emoji),selfUuid);
    return this.applyReactionModel(target,raw,selfUuid);
  }

  private toMessage(
    peerId:number,
    messageId:number,
    messageUuid:string,
    row:HoviyatMessageRow,
    senderPeerId:number,
    selfUuid:string,
    replyToId?:number
  ):any {
    const conversation=this.dialogs.getConversationInfo(peerId);
    const peer:Peer=conversation?.kind==='group'
      ? {_:'peerChat',chat_id:Math.abs(peerId)}
      : conversation?.kind==='channel'
        ? {_:'peerChannel',channel_id:Math.abs(peerId)}
        : {_:'peerUser',user_id:peerId};
    const from:Peer={_:'peerUser',user_id:senderPeerId};
    const isOutgoing=row.sender_id===selfUuid;
    const pFlags:any={
      out:isOutgoing||undefined,
      is_outgoing:isOutgoing||undefined,
      unread:undefined
    };

    if(row.type==='service') {
      let payload:any;
      try {
        payload=JSON.parse(String(row.body||''));
      } catch {
        throw new Error('HOVIYAT_SERVICE_MESSAGE_PAYLOAD_INVALID');
      }
      if(!payload?.action||typeof payload.action._!=='string') {
        throw new Error('HOVIYAT_SERVICE_MESSAGE_ACTION_MISSING');
      }
      return {
        _:'messageService',
        id:messageId,
        mid:messageId,
        peer_id:peer,
        from_id:from,
        peerId:peerId as any,
        fromId:senderPeerId as any,
        date:unixDate(row.created_at),
        pFlags,
        action:payload.action,
        hoviyat_uuid:messageUuid,
        hoviyat_type:'service',
        hoviyat_sender_uuid:row.sender_id
      };
    }

    const supportedText=row.type==='text' || (row.type==='sticker'&&!row.media_url);
    const mediaUrl=row.media_url||undefined;
    const media=mediaUrl?{_:'messageMediaUnsupported',hoviyat_media_url:mediaUrl,hoviyat_media_type:row.type}:supportedText?undefined:{_:'messageMediaUnsupported'};
    return {
      _:'message',
      id:messageId,
      mid:messageId,
      peer_id:peer,
      from_id:from,
      peerId:peerId as any,
      fromId:senderPeerId as any,
      date:unixDate(row.created_at),
      message:row.body||'',
      pFlags,
      media,
      reactions:this.toReactionModel(row.reactions,selfUuid),
      hoviyat_reactions_raw:(row.reactions&&typeof row.reactions==='object'?row.reactions:{}),
      reply_to_mid:replyToId,
      grouped_id:undefined,
      hoviyat_uuid:messageUuid,
      hoviyat_type:row.type,
      hoviyat_media_url:mediaUrl,
      hoviyat_sender_uuid:row.sender_id,
      edit_date:row.edited_at?unixDate(row.edited_at):undefined
    } as Message.message & {
      hoviyat_uuid:string;
      hoviyat_type:string;
      hoviyat_media_url?:string;
      hoviyat_sender_uuid:string;
    };
  }

  async fillConversations():Promise<void> {
    await this.dialogs.fillConversations();
  }

  private async getSystemHistory(options:any):Promise<any> {
    const limit=Math.max(1,Math.min(200,Number(options?.limit)||50));
    const offsetId=Number(options?.offsetId)||0;
    const cached=offsetId?this.messagesByPeer.get(SERVICE_PEER_ID)?.get(offsetId):undefined;
    const before=cached?.date?new Date(cached.date*1000).toISOString():undefined;
    const {data,error}=await this.supabase.rpc('get_hoviyat_system_messages',{
      p_limit:limit,p_before:before||null
    });
    if(error) throw error;
    const rows=(data||[]) as SystemMessageRow[];
    const history:number[]=[];
    for(const row of rows) {
      const messageId=Number(row.message_id);
      if(!Number.isSafeInteger(messageId)||messageId<=0) continue;
      const peer:Peer={_:'peerUser',user_id:SERVICE_PEER_ID};
      const message={
        _:'message',
        id:messageId,
        mid:messageId,
        peer_id:peer,
        from_id:peer,
        peerId:SERVICE_PEER_ID as any,
        fromId:SERVICE_PEER_ID as any,
        date:unixDate(row.created_at),
        message:row.body,
        pFlags:{unread:!row.read_at},
        entities:[],
        hoviyat_uuid:row.event_id,
        hoviyat_title:row.title,
        hoviyat_type:'security'
      } as Message.message & {hoviyat_uuid:string;hoviyat_title:string;hoviyat_type:string};
      this.cache(SERVICE_PEER_ID,message,row.event_id);
      history.push(messageId);
    }
    const olderPage=Boolean(before);
    return {
      count:rows.length,
      history,
      isEnd:{top:rows.length<limit,bottom:!olderPage,both:rows.length<limit},
      offsetIdOffset:0
    };
  }

  async getHistory(options:any):Promise<any> {
    const peerId=Number(options?.peerId);
    if(!Number.isSafeInteger(peerId)||peerId===0) throw new Error('HOVIYAT_INVALID_PEER_ID');
    if(peerId===SERVICE_PEER_ID) return this.getSystemHistory(options);
    const limit=Math.max(1,Math.min(200,Number(options?.limit)||50));
    const {uuid:selfUuid}=await this.getSelf();
    const before=Number(options?.offsetId)>0 && Number(options?.addOffset)<=0
      ? await this.getBeforeTimestamp(peerId,Number(options.offsetId))
      : undefined;
    const {kind,conversationKey,rows}=await this.getRows(peerId,limit,before);
    await this.ensureRealtimeSubscription(peerId,kind,conversationKey);
    const [messageIds,senderIds,readAt,signedMedia]=await Promise.all([
      this.resolveMessageIds(peerId,rows),
      this.resolveSenderPeerIds(rows),
      this.readMarkerAt(kind,conversationKey,selfUuid),
      this.resolveSignedMediaUrls(rows,kind,conversationKey)
    ]);
    if(readAt) this.readAtByPeer.set(peerId,readAt);
    this.readMaxByPeer.set(peerId,this.calculateReadMax(rows,messageIds,readAt));
    const result:number[]=[];
    for(const row of rows) {
      const messageId=messageIds.get(row.id);
      const senderPeerId=senderIds.get(row.sender_id);
      if(!messageId||!senderPeerId) continue;
      const replyToId=row.reply_to?messageIds.get(row.reply_to):undefined;
      const mediaPath=String(row.media_url||'');
      let renderedRow=row;
      if(mediaPath.startsWith('storage://')) {
        const bucket=this.getMediaBucket(kind);
        const object=mediaPath.slice('storage://'.length);
        const path=object.slice(object.indexOf('/')+1);
        const signedUrl=signedMedia.get(path);
        if(!signedUrl) throw new Error('HOVIYAT_MEDIA_SIGNING_INCOMPLETE');
        renderedRow={...row,media_url:signedUrl} as HoviyatMessageRow;
      }
      const message=this.toMessage(peerId,messageId,row.id,renderedRow,senderPeerId,selfUuid,replyToId);
      (message as any).hoviyat_media_storage_path=mediaPath.startsWith('storage://')?mediaPath:undefined;
      this.cache(peerId,message,row.id);
      result.push(messageId);
    }
    const isOlderPage=Boolean(before);
    const history=result;
    const isEnd={
      top:rows.length<limit,
      bottom:!isOlderPage,
      both:rows.length<limit
    };
    this.loadedHistory.set(peerId,{count:rows.length,isEnd:isEnd.bottom});
    return {
      count:rows.length,
      history,
      isEnd,
      offsetIdOffset:0
    };
  }

  getMessageByPeer(peerId:number,messageId:number):any|undefined {
    return this.messagesByPeer.get(peerId)?.get(messageId);
  }
  getMessageById(messageId:number):any|undefined {
    for(const messages of this.messagesByPeer.values()) {
      const found=messages.get(messageId);
      if(found) return found;
    }
    return undefined;
  }
  getDialogOnly(peerId:number) { return this.dialogs.getDialogOnly(peerId); }
  getConversationPreviews(peerIds:number[]) {
    return [...new Set(peerIds)].map(peerId=>({
      peerId,
      dialog:this.dialogs.getDialogOnly(peerId),
      lastMessage:[...(this.messagesByPeer.get(peerId)?.values()||[])].sort((a,b)=>b.date-a.date)[0]
    }));
  }
  async loadConversationPreviews(peerIds:number[]) {
    return Promise.all([...new Set(peerIds)].map(async peerId=>{
      if(!this.messagesByPeer.get(peerId)?.size) {
        await this.getHistory({peerId,limit:1});
      }
      return this.getConversationPreviews([peerId])[0];
    }));
  }

  async sendText(options:any):Promise<void> {
    const peerId=Number(options?.peerId);
    const text=String(options?.text||'');
    if(!text.trim()) return;
    const {uuid:selfUuid,peerId:selfPeerId}=await this.getSelf();
    const info=this.requireConversation(peerId);
    if(info.kind==='system') throw new Error('HOVIYAT_SYSTEM_CHAT_READ_ONLY');
    let replyUuid:string|undefined;
    const replyToMid=Number(options?.replyToMsgId||options?.replyTo?.reply_to_msg_id||0);
    if(replyToMid) replyUuid=this.uuidByPeerAndMid.get(peerId)?.get(replyToMid);

    let result:any;
    if(info.kind==='user') {
      const chatId=await this.getPrivateChatId(info.entityUuid);
      const {data,error}=await this.supabase.rpc('send_chat_message',{
        p_chat_id:chatId,p_type:'text',p_body:text,p_media_url:null,p_duration:null,p_waveform:[],p_reply_to:replyUuid||null
      });
      if(error) throw error;
      result=data;
    } else if(info.kind==='channel') {
      const {data,error}=await this.supabase.rpc('post_channel_message',{
        p_channel_id:info.entityUuid,p_type:'text',p_body:text,p_media_url:null
      });
      if(error) throw error;
      result=data;
    } else {
      const {data,error}=await this.supabase.rpc('send_group_message',{
        p_group_id:info.entityUuid,p_type:'text',p_body:text,p_media_url:null,p_duration:null,p_waveform:[],p_reply_to:replyUuid||null
      });
      if(error) throw error;
      result=data;
    }
    const row=result as HoviyatMessageRow;
    const [messageIds,senderIds]=await Promise.all([
      this.resolveMessageIds(peerId,[row]),
      this.resolveSenderPeerIds([row])
    ]);
    const mid=messageIds.get(row.id);
    const senderId=senderIds.get(row.sender_id)||selfPeerId;
    if(mid) this.cache(peerId,this.toMessage(peerId,mid,row.id,row,senderId,selfUuid),row.id);
  }

  private getMediaBucket(kind:'chat'|'group'|'channel') {
    return kind==='chat'?'chat-media':kind==='group'?'group-media':'channel-media';
  }

  private async resolveSignedMediaUrls(
    rows:HoviyatMessageRow[],
    kind:'chat'|'group'|'channel',
    conversationKey:string
  ):Promise<Map<string,string>> {
    const bucket=this.getMediaBucket(kind);
    const paths=[...new Set(rows.flatMap(row=>{
      const value=String(row.media_url||'');
      if(!value) return [];
      if(!value.startsWith('storage://')) return [];
      const object=value.slice('storage://'.length);
      const slash=object.indexOf('/');
      if(slash<1) throw new Error('HOVIYAT_MEDIA_PATH_INVALID');
      const actualBucket=object.slice(0,slash);
      const path=object.slice(slash+1);
      const folderEnd=path.indexOf('/');
      if(actualBucket!==bucket||folderEnd<1||folderEnd===path.length-1) {
        throw new Error('HOVIYAT_MEDIA_PATH_SCOPE_INVALID');
      }
      const firstFolder=path.slice(0,folderEnd);
      const currentLayout=firstFolder===conversationKey;
      const legacyOwner=firstFolder.startsWith(conversationKey+'_')
        ? firstFolder.slice(conversationKey.length+1)
        : '';
      const legacyLayout=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(legacyOwner);
      if(!currentLayout&&!legacyLayout) throw new Error('HOVIYAT_MEDIA_PATH_SCOPE_INVALID');
      return [path];
    }))];
    if(!paths.length) return new Map();

    const {data,error}=await this.supabase.storage.from(bucket).createSignedUrls(paths,3600);
    if(error) throw error;
    const signed=new Map<string,string>();
    for(const entry of data||[]) {
      const path=String((entry as any).path||'');
      const url=String((entry as any).signedUrl||(entry as any).signedURL||'');
      if(!path||!url||(entry as any).error) throw new Error('HOVIYAT_MEDIA_SIGNING_FAILED');
      signed.set(path,url);
    }
    for(const path of paths) {
      if(!signed.has(path)) throw new Error('HOVIYAT_MEDIA_SIGNING_INCOMPLETE');
    }
    return signed;
  }

  private async uploadConversationMedia(
    file:Blob,
    info:ConversationInfo,
    options:any
  ):Promise<void> {
    if(!(file instanceof Blob)||file.size<=0) throw new Error('HOVIYAT_MEDIA_BYTES_REQUIRED');
    if(file.size>50*1024*1024) throw new Error('HOVIYAT_MEDIA_TOO_LARGE');

    const mime=String(file.type||'application/octet-stream').toLowerCase();
    const explicit=String(options?.hoviyat_type||options?.mediaType||'');
    let type:string;
    if(['image','video','voice','document','sticker'].includes(explicit)) type=explicit;
    else if(options?.isVoiceMessage) type='voice';
    else if(mime.startsWith('image/')) type=options?.isSticker?'sticker':'image';
    else if(mime.startsWith('video/')) type='video';
    else type='document';

    if(info.kind==='system') throw new Error('HOVIYAT_SYSTEM_CHAT_READ_ONLY');
    if(info.kind==='channel'&&type==='voice') throw new Error('HOVIYAT_CHANNEL_VOICE_NOT_SUPPORTED');
    if(info.kind==='channel'&&type==='sticker') throw new Error('HOVIYAT_CHANNEL_STICKER_NOT_SUPPORTED');

    const {uuid:selfUuid}=await this.getSelf();
    const storageKind=info.kind==='user'?'chat':info.kind;
    const conversationKey=info.kind==='user'?await this.getPrivateChatId(info.entityUuid):info.entityUuid;
    const bucket=this.getMediaBucket(storageKind as 'chat'|'group'|'channel');
    const originalName=(file as File).name||'media';
    const safeName=originalName.replace(/[^a-zA-Z0-9._-]/g,'_').slice(-80)||'media';
    const objectPath=conversationKey+'/'+selfUuid+'/'+crypto.randomUUID()+'-'+safeName;
    const contentType=mime||'application/octet-stream';
    const storage=this.supabase.storage.from(bucket);
    const {error:uploadError}=await storage.upload(objectPath,file,{
      contentType,
      cacheControl:'3600',
      upsert:false
    });
    if(uploadError) throw uploadError;

    const mediaUrl='storage://'+bucket+'/'+objectPath;
    let replyUuid:string|undefined;
    const replyToMid=Number(options?.replyToMsgId||options?.replyTo?.reply_to_msg_id||0);
    if(replyToMid) replyUuid=this.uuidByPeerAndMid.get(Number(options.peerId))?.get(replyToMid);

    try {
      const caption=String(options?.caption||'');
      let rpcName:string;
      let rpcArgs:Record<string,unknown>;
      if(info.kind==='user') {
        rpcName='send_chat_message';
        rpcArgs={
          p_chat_id:conversationKey,p_type:type,p_body:caption||null,p_media_url:mediaUrl,
          p_duration:Number(options?.duration)||null,
          p_waveform:options?.waveform?Array.from(options.waveform as ArrayLike<number>):[],
          p_reply_to:replyUuid||null
        };
      } else if(info.kind==='group') {
        rpcName='send_group_message';
        rpcArgs={
          p_group_id:info.entityUuid,p_type:type,p_body:caption||null,p_media_url:mediaUrl,
          p_duration:Number(options?.duration)||null,
          p_waveform:Array.isArray(options?.waveform)?options.waveform:[],
          p_reply_to:replyUuid||null
        };
      } else {
        if(!['image','video','document'].includes(type)) {
          throw new Error('HOVIYAT_CHANNEL_MEDIA_TYPE_NOT_SUPPORTED');
        }
        rpcName='post_channel_message';
        rpcArgs={p_channel_id:info.entityUuid,p_type:type,p_body:caption||null,p_media_url:mediaUrl};
      }
      const {error}=await this.supabase.rpc(rpcName,rpcArgs);
      if(error) throw error;
    } catch(error) {
      const {error:cleanupError}=await storage.remove([objectPath]);
      if(cleanupError) console.warn('[HOVIYAT] uploaded object cleanup failed:',cleanupError.message);
      throw error;
    }

    await this.getHistory({peerId:Number(options?.peerId),limit:100});
    rootScope.dispatchEvent('history_reload',Number(options?.peerId) as any);
  }

  async sendFile(options:any):Promise<void> {
    const peerId=Number(options?.peerId);
    if(!Number.isSafeInteger(peerId)||peerId===0) throw new Error('HOVIYAT_INVALID_PEER_ID');
    const info=this.requireConversation(peerId);
    const file=options?.file;
    if(!(file instanceof Blob)) {
      throw new Error('HOVIYAT_MEDIA_BYTES_REQUIRED');
    }
    await this.uploadConversationMedia(file,info,options);
  }

  async editMessage(message:Message.message,text:string):Promise<void> {
    const peerId=Number(message.peerId);
    const uuid=(message as any).hoviyat_uuid||this.uuidByPeerAndMid.get(peerId)?.get(message.mid);
    if(!uuid) throw new Error('HOVIYAT_MESSAGE_IDENTITY_MISSING');
    const info=this.requireConversation(peerId);
    if(info.kind==='system') throw new Error('HOVIYAT_SYSTEM_CHAT_READ_ONLY');
    const rpcName=info.kind==='user'?'edit_chat_message':info.kind==='channel'?'edit_channel_post':'edit_group_message';
    const rpcArgs=info.kind==='channel'?{p_post_id:uuid,p_body:text}:{p_message_id:uuid,p_body:text};
    const {error}=await this.supabase.rpc(rpcName,rpcArgs);
    if(error) throw error;
    const cached=this.messagesByPeer.get(peerId)?.get(message.mid);
    if(cached) {
      cached.message=text;
      cached.edit_date=Math.floor(Date.now()/1000);
    }
  }

  async deleteMessages(peerId:number,messageIds:number[]):Promise<void> {
    const info=this.requireConversation(peerId);
    if(info.kind==='system') throw new Error('HOVIYAT_SYSTEM_CHAT_READ_ONLY');
    const uuids=(messageIds||[]).map(id=>this.uuidByPeerAndMid.get(peerId)?.get(id)).filter(Boolean) as string[];
    if(!uuids.length) return;
    const table=info.kind==='user'?'chat_messages':info.kind==='channel'?'channel_posts':'group_messages';
    const foreignKey=info.kind==='user'?'chat_id':info.kind==='channel'?'channel_id':'group_id';
    const conversationKey=info.kind==='user'?await this.getPrivateChatId(info.entityUuid):info.entityUuid;
    const query=this.supabase.from(table).delete().in('id',uuids).eq(foreignKey,conversationKey);
    const {error}=await query;
    if(error) throw error;
    for(const id of messageIds) {
      this.messagesByPeer.get(peerId)?.delete(id);
      this.uuidByPeerAndMid.get(peerId)?.delete(id);
    }
  }

  async readHistory(options:any):Promise<void> {
    const peerId=Number(options?.peerId);
    const info=this.requireConversation(peerId);
    if(info.kind==='system') {
      const {error}=await this.supabase.rpc('mark_hoviyat_system_messages_read');
      if(error) throw error;
      const dialog=this.dialogs.getDialogOnly(SERVICE_PEER_ID);
      if(dialog) dialog.unread_count=0;
      for(const message of this.messagesByPeer.get(SERVICE_PEER_ID)?.values()||[]) delete message.pFlags.unread;
      return;
    }
    if(info.kind==='channel') return;
    if(info.kind==='user') {
      const chatId=await this.getPrivateChatId(info.entityUuid);
      const {error}=await this.supabase.rpc('mark_chat_read',{p_chat_id:chatId});
      if(error) throw error;
    } else {
      const {error}=await this.supabase.rpc('mark_group_read',{p_group_id:info.entityUuid});
      if(error) throw error;
    }
    const readAt=new Date().toISOString();
    this.readAtByPeer.set(peerId,readAt);
    const cached=this.messagesByPeer.get(peerId);
    let readMax=0;
    for(const [messageId,message] of cached||[]) {
      if(Number(message?.date||0)<=unixDate(readAt)) readMax=Math.max(readMax,messageId);
    }
    this.readMaxByPeer.set(peerId,readMax);
  }
  async readMessages(peerId:number,_messageIds:number[]):Promise<void> {
    await this.readHistory({peerId});
  }
  getInboxReadMaxId(peerId:number):number { return this.readMaxByPeer.get(Number(peerId))||0; }
  getReadMaxIdIfUnread(peerId:number):number { return this.getInboxReadMaxId(peerId); }
  isDialogUnread(dialog:any):boolean { return Number(dialog?.unread_count||0)>0; }
  getDialogUnreadCount(dialog:any):number { return Number(dialog?.unread_count||0); }
  canEditMessage(message:Message.message):boolean {
    const peerId=Number(message?.peerId);
    const info=this.dialogs.getConversationInfo(peerId);
    if(info?.kind==='channel') return this.dialogs.hasRights(Math.abs(peerId),'edit_messages') && (message as any).hoviyat_type==='text';
    return Boolean(info?.kind!=='system'&&message?.pFlags?.out&&(message as any).hoviyat_type==='text'&&unixDate(new Date().toISOString())-message.date<=48*60*60);
  }
  canDeleteMessage(message:Message.message):boolean {
    const peerId=Number(message?.peerId);
    const info=this.dialogs.getConversationInfo(peerId);
    if(info?.kind==='channel') return this.dialogs.hasRights(Math.abs(peerId),'delete_messages');
    if(info?.kind==='system') return false;
    return Boolean(message?.pFlags?.out);
  }
}
