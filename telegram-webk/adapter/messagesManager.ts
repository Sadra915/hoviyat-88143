import type {SupabaseClient} from '@supabase/supabase-js';
import type {Message,Peer} from '@layer';
import type {HoviyatUsersManager} from './usersManager';
import type {HoviyatDialogsManager} from './dialogsManager';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import rootScope from '@lib/rootScope';

type ConversationInfo={kind:'user'|'group'|'channel'|'system';entityUuid:string};
type SystemMessageRow={message_id:number|string;event_id:string;title:string;body:string;created_at:string;read_at:string|null;event_type:string};
type PrivateChatRow={id:string;members:string[]};
type ChatMessageRow={
  id:string;chat_id:string;sender_id:string;type:string;body:string|null;
  media_url:string|null;duration:number|null;waveform:any;reactions:any;
  created_at:string;reply_to:string|null;edited_at?:string|null;deleted_at?:string|null;
  forwarded_from_peer_id?:number|null;forwarded_from_message_id?:string|null;forwarded_from_sender_id?:string|null;forwarded_from_sender_name?:string|null;forwarded_at?:string|null;
};
type GroupMessageRow={
  id:string;group_id:string;sender_id:string;sender_name:string;type:string;body:string|null;
  media_url:string|null;duration:number|null;waveform:any;reactions:any;
  created_at:string;reply_to:string|null;edited_at?:string|null;deleted_at?:string|null;
  forwarded_from_peer_id?:number|null;forwarded_from_message_id?:string|null;forwarded_from_sender_id?:string|null;forwarded_from_sender_name?:string|null;forwarded_at?:string|null;
};
type ChannelPostRow={
  id:string;channel_id:string;sender_id:string;type:string;body:string|null;
  media_url:string|null;duration:number|null;waveform:any;reactions:any;
  created_at:string;reply_to:string|null;edited_at?:string|null;deleted_at?:string|null;
  forwarded_from_peer_id?:number|null;forwarded_from_message_id?:string|null;forwarded_from_sender_id?:string|null;forwarded_from_sender_name?:string|null;forwarded_at?:string|null;
};
type HoviyatMessageRow=ChatMessageRow|GroupMessageRow|ChannelPostRow;
type IdentityRow={message_id:number|string;message_uuid:string;message_type:string};
type PeerIdentityRow={entity_uuid:string;peer_id:number|string};
type ReadMarkers={readInboxMaxId:number;readOutboxMaxId:number};

function unixDate(value:string):number {
  const ms=Date.parse(value);
  return Number.isFinite(ms)?Math.floor(ms/1000):Math.floor(Date.now()/1000);
}
const HOVIYAT_REACTION_EMOJI=['👍','❤️','😂','😮','😢','🙏','🔥','👏','🎉','💯','🤔','🥰'];
const EMPTY_REACTION_DOCUMENT={_:'documentEmpty',id:0} as any;
function toSafeInt(value:unknown):number|undefined {
  const n=typeof value==='number'?value:typeof value==='string'&&/^\d+$/.test(value)?Number(value):NaN;
  return Number.isSafeInteger(n)&&n>0?n:undefined;
}
const HOVIYAT_MEDIA_MAX_BYTES=6*1024*1024;
const HOVIYAT_MEDIA_MIME_TYPES=new Set([
  'application/msword','application/pdf','application/vnd.ms-excel','application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip','audio/mpeg','audio/ogg','audio/webm',
  'image/gif','image/jpeg','image/png','image/webp','text/csv','text/plain','video/mp4','video/webm'
]);
function hoviyatRandomToken():string {
  const bytes=new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
}
function hoviyatSafeFileName(value:string):string {
  const safe=String(value||'attachment').normalize('NFKC')
    .replace(/[\\/\u0000-\u001f\u007f]/g,'_')
    .replace(/[^\p{L}\p{N}._ -]/gu,'_')
    .replace(/\s+/g,'_')
    .replace(/^[. _-]+|[. _-]+$/g,'')
    .slice(0,100);
  return safe||'attachment';
}
function hoviyatMediaNameFromUri(value:string|null|undefined):string|undefined {
  const uri=String(value||'');
  if(!uri.startsWith('storage://')) return undefined;
  const segment=uri.split('/').pop()||'';
  return segment.replace(/^[a-f0-9]{32}-/i,'')||'attachment';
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
  private readMarkersByPeer=new Map<number,ReadMarkers>();
  private availableReactionsCache:any[]|undefined;
  private recentReactionsCache:any[]|undefined;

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
      const {data,error}=await this.supabase.rpc('get_hoviyat_messages_v2',{
        p_peer_id:peerId,
        p_limit:limit,
        p_before:before||null
      });
      if(error) throw error;
      return {kind:'chat',conversationKey:chatId,rows:(data||[]) as ChatMessageRow[]};
    }
    const {data,error}=await this.supabase.rpc('get_hoviyat_messages_v2',{
      p_peer_id:peerId,
      p_limit:limit,
      p_before:before||null
    });
    if(error) throw error;
    return info.kind==='channel'
      ? {kind:'channel',conversationKey:info.entityUuid,rows:(data||[]) as ChannelPostRow[]}
      : {kind:'group',conversationKey:info.entityUuid,rows:(data||[]) as GroupMessageRow[]};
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
      .on('postgres_changes',{
        event:'*',
        schema:'public',
        table:'hoviyat_read_marker_events',
        filter:'chat_id=eq.'+conversationKey
      },()=>{
        if(kind==='channel') return;
        void this.refreshReadMarkers(peerId)
          .catch(error=>console.warn('[HOVIYAT] read marker realtime refresh failed:',peerId,error));
      })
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

  private async refreshReadMarkers(peerId:number):Promise<ReadMarkers> {
    const info=this.requireConversation(peerId);
    if(info.kind==='system'||info.kind==='channel') {
      const empty={readInboxMaxId:0,readOutboxMaxId:0};
      this.readMarkersByPeer.set(peerId,empty);
      return empty;
    }
    const {data,error}=await this.supabase.rpc('hoviyat_get_chat_read_markers',{p_peer_id:peerId});
    if(error) throw error;
    const row=(Array.isArray(data)?data[0]:data) as any;
    const markers:ReadMarkers={
      readInboxMaxId:Math.max(0,Number(row?.read_inbox_max_id||0)),
      readOutboxMaxId:Math.max(0,Number(row?.read_outbox_max_id||0))
    };
    this.readMarkersByPeer.set(peerId,markers);
    let historyChanged=false;
    for(const [id,message] of this.messagesByPeer.get(peerId)||[]) {
      if(message?.pFlags?.out) continue;
      const unread=id>markers.readInboxMaxId;
      if(unread&&!message.pFlags?.unread) {
        message.pFlags={...(message.pFlags||{}),unread:true};
        historyChanged=true;
      } else if(!unread&&message?.pFlags?.unread) {
        delete message.pFlags.unread;
        historyChanged=true;
      }
    }
    const dialog=this.dialogs.getDialogOnly(peerId);
    if(dialog) {
      dialog.read_inbox_max_id=markers.readInboxMaxId;
      dialog.read_outbox_max_id=markers.readOutboxMaxId;
      rootScope.dispatchEvent('dialogs_multiupdate',new Map([[peerId,{dialog}]]) as any);
    }
    if(historyChanged) rootScope.dispatchEvent('history_reload',peerId as any);
    return markers;
  }

  private async resolveSenderPeerIds(rows:HoviyatMessageRow[]):Promise<Map<string,number>> {
    const senderUuids=[...new Set(rows.flatMap(row=>[
      row.sender_id,(row as any).forwarded_from_sender_id
    ]).filter(Boolean).map(String))];
    if(!senderUuids.length) return new Map();
    const {data,error}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',
      p_entity_ids:senderUuids
    });
    if(!error) return new Map((data||[]).map((row:PeerIdentityRow)=>[row.entity_uuid,Number(row.peer_id)]));
    // A forwarded author may no longer be discoverable as a peer in this conversation.
    // Keep the actual message authors resolvable so one historical forward cannot break the entire page.
    const actualSenderUuids=[...new Set(rows.map(row=>String(row.sender_id)).filter(Boolean))];
    if(actualSenderUuids.length===senderUuids.length) throw error;
    const fallback=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',p_entity_ids:actualSenderUuids
    });
    if(fallback.error) throw fallback.error;
    return new Map((fallback.data||[]).map((row:PeerIdentityRow)=>[row.entity_uuid,Number(row.peer_id)]));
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

  getAvailableReactions():any[] {
    if(this.availableReactionsCache) return this.availableReactionsCache;
    this.availableReactionsCache=HOVIYAT_REACTION_EMOJI.map(emoticon=>({
      _:'availableReaction',
      pFlags:{},
      reaction:emoticon,
      title:emoticon,
      static_icon:EMPTY_REACTION_DOCUMENT,
      appear_animation:EMPTY_REACTION_DOCUMENT,
      select_animation:EMPTY_REACTION_DOCUMENT,
      activate_animation:EMPTY_REACTION_DOCUMENT,
      effect_animation:EMPTY_REACTION_DOCUMENT,
      around_animation:EMPTY_REACTION_DOCUMENT,
      center_icon:EMPTY_REACTION_DOCUMENT
    }));
    return this.availableReactionsCache;
  }

  resetAvailableReactions():any[] {
    this.availableReactionsCache=undefined;
    return this.getAvailableReactions();
  }

  getActiveAvailableReactions():any[] { return this.getAvailableReactions(); }
  getTopReactions():any[] {
    return HOVIYAT_REACTION_EMOJI.slice(0,8).map(emoticon=>({_:'reactionEmoji',emoticon}));
  }

  async getRecentReactions():Promise<any[]> {
    if(this.recentReactionsCache) return this.recentReactionsCache;
    const {data,error}=await this.supabase.rpc('hoviyat_get_recent_reactions');
    if(error) throw error;
    const recent=(data||[])
      .map((row:any)=>String(row.reaction||''))
      .filter((emoji:string)=>HOVIYAT_REACTION_EMOJI.includes(emoji));
    this.recentReactionsCache=recent.map((emoticon:string)=>({_:'reactionEmoji',emoticon}));
    return this.recentReactionsCache;
  }

  async clearRecentReactions():Promise<void> {
    const {error}=await this.supabase.rpc('hoviyat_clear_recent_reactions');
    if(error) throw error;
    this.recentReactionsCache=[];
  }
  async getSavedReactionTags(_peerId?:number):Promise<any[]> {
    // HOVIYAT currently has no per-peer custom reaction-tag catalogue. Returning
    // the real empty set keeps the native picker consistent with the server model.
    return [];
  }
  getTagReactions():any[] {\n    // The pinned Web K picker uses this default catalogue alongside saved tags.\n    // HOVIYAT has no persisted per-user custom tags yet, but it does have a real emoji catalogue.\n    return this.getTopReactions();\n  }
  getQuickReaction():any { return {_:'reactionEmoji',emoticon:'👍'}; }
  getReactionCached(reaction:string):any {
    return this.getAvailableReactions().find(item=>item.reaction===reaction);
  }
  async getReaction(reaction:string):Promise<any> { return this.getReactionCached(reaction); }
  getAvailableReactionsForPeer(peerId:number,unshiftQuickReaction=false):any {
    const chat=peerId<0?(this.dialogs as any).getChat?.(Math.abs(peerId)) as any:undefined;
    const configured=chat?.allowed_reactions;
    const reactionsLimit=Number(chat?.reactions_limit||0)||undefined;
    let type:'chatReactionsAll'|'chatReactionsSome'|'chatReactionsNone'='chatReactionsAll';
    let reactions:any[]=this.getTopReactions();

    if(configured?._==='chatReactionsNone') {
      type='chatReactionsNone';
      reactions=[];
    } else if(configured?._==='chatReactionsSome') {
      type='chatReactionsSome';
      const allowed=new Set<string>((Array.isArray(configured.reactions)?configured.reactions:[])
        .map((item:any)=>item?._==='reactionEmoji'?String(item.emoticon||'')
          :item?._==='availableReaction'?String(item.reaction||''):'')
        .filter((emoji:string)=>HOVIYAT_REACTION_EMOJI.includes(emoji)));
      reactions=[...allowed].map(emoticon=>({_:'reactionEmoji',emoticon}));
    }

    if(unshiftQuickReaction&&type!=='chatReactionsNone') {
      const quick=this.getQuickReaction();
      const quickEmoji=quick?._==='reactionEmoji'?String(quick.emoticon||'')
        :quick?._==='availableReaction'?String(quick.reaction||''):'';
      if(quickEmoji&&HOVIYAT_REACTION_EMOJI.includes(quickEmoji)
        &&(type==='chatReactionsAll'||reactions.some(item=>item.emoticon===quickEmoji))) {
        reactions=[{_:'reactionEmoji',emoticon:quickEmoji},...reactions.filter(item=>item.emoticon!==quickEmoji)];
      }
    }

    return {type,reactions,reactionsLimit};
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
    if(!emoji||!HOVIYAT_REACTION_EMOJI.includes(String(emoji))) {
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
    const removesExisting=proposed[selfUuid]===emoji;
    if(removesExisting) delete proposed[selfUuid];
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
    const updated=this.applyReactionModel(target,raw,selfUuid);
    if(!removesExisting) {
      try {
        const {error:recentError}=await this.supabase.rpc('hoviyat_record_recent_reaction',{p_reaction:String(emoji)});
        if(recentError) throw recentError;
        this.recentReactionsCache=undefined;
      } catch(recentError) {
        // The message reaction has already succeeded. Recent-picker history is secondary
        // and must never turn a successful reaction into a user-visible send failure.
        console.warn('[HOVIYAT] recent reaction history could not be updated:',recentError);
      }
    }
    return updated;
  }

  private toMessage(
    peerId:number,
    messageId:number,
    messageUuid:string,
    row:HoviyatMessageRow,
    senderPeerId:number,
    selfUuid:string,
    replyToId?:number,
    forwardedSenderPeerId?:number
  ):any {
    const conversation=this.dialogs.getConversationInfo(peerId);
    const peer:Peer=conversation?.kind==='group'
      ? {_:'peerChat',chat_id:Math.abs(peerId)}
      : conversation?.kind==='channel'
        ? {_:'peerChannel',channel_id:Math.abs(peerId)}
        : {_:'peerUser',user_id:peerId};
    const from:Peer={_:'peerUser',user_id:senderPeerId};
    const isOutgoing=row.sender_id===selfUuid;
    const hasInboxReadCursor=conversation?.kind==='user'||conversation?.kind==='group';
    const forwardedSourcePeerId=Number(row.forwarded_from_peer_id||0);
    const forwardedSourceInfo=forwardedSourcePeerId
      ? this.dialogs.getConversationInfo(forwardedSourcePeerId)
      : undefined;
    const privateForwardPeerId=forwardedSourceInfo?.kind==='user'
      ? (row.forwarded_from_sender_id===selfUuid?this.selfPeerId:Math.abs(forwardedSourcePeerId))
      : undefined;
    const effectiveForwardSenderPeerId=forwardedSenderPeerId||privateForwardPeerId;
    const forwardedFromPeer:Peer|undefined=forwardedSourceInfo?.kind==='channel'
      ? {_:'peerChannel',channel_id:Math.abs(forwardedSourcePeerId)}
      : effectiveForwardSenderPeerId?{_:'peerUser',user_id:effectiveForwardSenderPeerId}:undefined;
    const forwardedChannelTitle=forwardedSourceInfo?.kind==='channel'
      ? String((this.dialogs.getChat(Math.abs(forwardedSourcePeerId)) as any)?.title||'')
      : '';
    const forwardedFrom=row.forwarded_from_message_id?{
      _:'messageFwdHeader',
      from_id:forwardedFromPeer,
      from_name:forwardedChannelTitle||row.forwarded_from_sender_name||undefined,
      date:unixDate(row.forwarded_at||row.created_at)
    }:undefined;
    const pFlags:any={
      out:isOutgoing||undefined,
      is_outgoing:isOutgoing||undefined,
      unread:hasInboxReadCursor&&!isOutgoing&&messageId>(this.readMarkersByPeer.get(peerId)?.readInboxMaxId||0)?true:undefined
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

    const supportedText=row.type==='text'||row.type==='sticker';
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
      media:supportedText?undefined:{_:'messageMediaUnsupported'},
      reactions:this.toReactionModel(row.reactions,selfUuid),
      fwd_from:forwardedFrom,
      hoviyat_reactions_raw:(row.reactions&&typeof row.reactions==='object'?row.reactions:{}),
      reply_to_mid:replyToId,
      grouped_id:undefined,
      hoviyat_uuid:messageUuid,
      hoviyat_type:row.type,
      hoviyat_media_url:row.media_url||undefined,
      hoviyat_media_type:row.media_url?row.type:undefined,
      hoviyat_media_name:hoviyatMediaNameFromUri(row.media_url),
      hoviyat_sender_uuid:row.sender_id,
      edit_date:row.edited_at?unixDate(row.edited_at):undefined
    } as unknown as Message.message & {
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
    const [messageIds,senderIds]=await Promise.all([
      this.resolveMessageIds(peerId,rows),
      this.resolveSenderPeerIds(rows)
    ]);
    await this.refreshReadMarkers(peerId);
    const result:number[]=[];
    for(const row of rows) {
      const messageId=messageIds.get(row.id);
      const senderPeerId=senderIds.get(row.sender_id);
      if(!messageId||!senderPeerId) continue;
      const replyToId=row.reply_to?messageIds.get(row.reply_to):undefined;
      const forwardedSenderPeerId=(row as any).forwarded_from_sender_id?senderIds.get(String((row as any).forwarded_from_sender_id)):undefined;
      const message=this.toMessage(peerId,messageId,row.id,row,senderPeerId,selfUuid,replyToId,forwardedSenderPeerId);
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


  private scheduledIdsByPeer=new Map<number,Map<number,string>>();

  private scheduleDateToIso(value:any):string {
    const raw=value instanceof Date?value.getTime():Number(value);
    if(!Number.isFinite(raw)) throw new Error('HOVIYAT_INVALID_SCHEDULE_TIME');
    const seconds=raw>1_000_000_000_000?Math.floor(raw/1000):Math.floor(raw);
    return new Date(seconds*1000).toISOString();
  }

  private async getScheduledPeerIds(peerId:number):Promise<Map<number,string>> {
    const {data,error}=await this.supabase.rpc('hoviyat_list_scheduled_messages',{
      p_peer_id:peerId,p_limit:100
    });
    if(error) throw error;
    const rows=Array.isArray((data as any)?.items)?(data as any).items:[];
    const byNativeId=new Map<number,string>();
    const {uuid:selfUuid,peerId:selfPeerId}=await this.getSelf();
    const info=this.requireConversation(peerId);
    const peer:Peer=info.kind==='group'
      ? {_:'peerChat',chat_id:Math.abs(peerId)}
      : info.kind==='channel'
        ? {_:'peerChannel',channel_id:Math.abs(peerId)}
        : {_:'peerUser',user_id:peerId};
    for(const row of rows) {
      const mid=Number(row.native_id);
      const queueId=String(row.id||'');
      if(!Number.isSafeInteger(mid)||mid<=0||!queueId) continue;
      byNativeId.set(mid,queueId);
      const message:any={
        _:'message',id:mid,mid,peer_id:peer,peerId:peerId as any,
        from_id:{_:'peerUser',user_id:selfPeerId},fromId:selfPeerId as any,
        date:unixDate(row.scheduled_for||row.scheduled_at||row.created_at),
        message:String(row.body||''),pFlags:{out:true,is_scheduled:true},
        media:{_:'messageMediaEmpty'},entities:[],
        hoviyat_uuid:queueId,hoviyat_scheduled_id:queueId,
        hoviyat_scheduled_status:String(row.status||'queued'),
        hoviyat_scheduled_error:row.error?String(row.error):undefined,
        hoviyat_sender_uuid:selfUuid
      };
      const scheduledMediaType=String(row.message_type||'text');
      if(['image','video','document'].includes(scheduledMediaType)&&typeof row.media_url==='string') {
        message.hoviyat_media_url=row.media_url;
        message.hoviyat_media_type=scheduledMediaType;
        message.hoviyat_media_name=hoviyatMediaNameFromUri(row.media_url);
      }
      this.cache(peerId,message,queueId);
    }
    this.scheduledIdsByPeer.set(peerId,byNativeId);
    return byNativeId;
  }

  async getScheduledMessages(peerId:number):Promise<number[]> {
    const ids=await this.getScheduledPeerIds(Number(peerId));
    return [...ids.keys()];
  }

  async getScheduledHistory(peerId:number):Promise<number[]> {
    return this.getScheduledMessages(peerId);
  }

  getScheduledMessageByPeer(peerId:number,messageId:number):any|undefined {
    return this.getMessageByPeer(Number(peerId),Number(messageId));
  }

  private async mutateScheduledMessages(
    method:'hoviyat_cancel_scheduled_messages'|'hoviyat_send_scheduled_messages_now',
    peerId:number,messageIds:number[]
  ):Promise<any> {
    const idsMap=await this.getScheduledPeerIds(Number(peerId));
    const ids=(messageIds||[]).map(id=>idsMap.get(Number(id))).filter(Boolean) as string[];
    if(!ids.length) throw new Error('HOVIYAT_SCHEDULED_MESSAGE_NOT_FOUND');
    const {data,error}=await this.supabase.rpc(method,{p_ids:ids});
    if(error) throw error;
    if(method==='hoviyat_send_scheduled_messages_now'&&(data as any)?.ok===false) {
      const failure=(data as any)?.failed?.[0];
      await this.getScheduledPeerIds(Number(peerId));
      rootScope.dispatchEvent('history_reload',peerId as any);
      throw new Error(String(failure?.error||'HOVIYAT_SCHEDULED_DELIVERY_FAILED'));
    }
    if(method==='hoviyat_cancel_scheduled_messages') {
      for(const mid of messageIds||[]) {
        this.messagesByPeer.get(peerId)?.delete(Number(mid));
        this.uuidByPeerAndMid.get(peerId)?.delete(Number(mid));
      }
    }
    await this.getScheduledPeerIds(Number(peerId));
    rootScope.dispatchEvent('history_reload',peerId as any);
    return data;
  }

  async deleteScheduledMessages(peerId:number,messageIds:number[]):Promise<void> {
    await this.mutateScheduledMessages('hoviyat_cancel_scheduled_messages',peerId,messageIds);
  }

  async sendScheduledMessages(peerId:number,messageIds:number[]):Promise<void> {
    await this.mutateScheduledMessages('hoviyat_send_scheduled_messages_now',peerId,messageIds);
  }

  async sendMedia(options:any):Promise<void> {
    const scheduleDate=options?.scheduleDate??options?.schedule_date;
    const isScheduledMedia=scheduleDate!==undefined&&scheduleDate!==null&&Number(scheduleDate)!==0;
    if(options?.stars||options?.confirmedPaymentResult) throw new Error('HOVIYAT_PAID_MEDIA_NOT_SUPPORTED_YET');
    if(options?.isVoiceMessage||options?.isRoundMessage||options?.isRoundVideo) throw new Error('HOVIYAT_VOICE_MEDIA_NOT_SUPPORTED_YET');

    const grouped=options?.sendFileDetails;
    if(Array.isArray(grouped)&&grouped.length>1) throw new Error('HOVIYAT_MEDIA_ALBUMS_NOT_SUPPORTED_YET');
    const detail=Array.isArray(grouped)?grouped[0]:grouped;
    const candidate=options?.file||detail?.file||options?.media?.file||options?.attachment?.file;
    if(typeof Blob==='undefined'||!(candidate instanceof Blob)) throw new Error('HOVIYAT_MEDIA_FILE_REQUIRED');
    const file=candidate as Blob & {name?:string};
    if(file.size<=0) throw new Error('HOVIYAT_MEDIA_EMPTY_FILE');
    if(file.size>HOVIYAT_MEDIA_MAX_BYTES) throw new Error('HOVIYAT_MEDIA_FILE_TOO_LARGE: limit is 6 MB for standard uploads');
    const mimeType=String(file.type||'').toLowerCase();
    if(!HOVIYAT_MEDIA_MIME_TYPES.has(mimeType)) throw new Error('HOVIYAT_MEDIA_MIME_NOT_ALLOWED');

    const peerId=Number(options?.peerId);
    if(!Number.isSafeInteger(peerId)||peerId===0) throw new Error('HOVIYAT_INVALID_MEDIA_PEER');
    const info=this.requireConversation(peerId);
    if(info.kind==='system') throw new Error('HOVIYAT_SYSTEM_CHAT_READ_ONLY');
    const {uuid:selfUuid,peerId:selfPeerId}=await this.getSelf();
    const fileName=hoviyatSafeFileName(String(file.name||options?.fileName||options?.file_name||'attachment'));
    const mediaType=options?.forceFile||options?.asFile||options?.isMedia===false
      ? 'document'
      : mimeType.startsWith('image/')?'image':mimeType.startsWith('video/')?'video':'document';
    const caption=String(options?.caption??options?.text??'').trim();
    if(caption.length>4000) throw new Error('HOVIYAT_MEDIA_CAPTION_TOO_LONG');
    const replyToMid=Number(options?.replyToMsgId||options?.replyTo?.reply_to_msg_id||0);
    if(info.kind==='channel'&&replyToMid) throw new Error('HOVIYAT_CHANNEL_MEDIA_REPLY_NOT_SUPPORTED');
    let replyUuid:string|null=null;
    if(replyToMid) {
      replyUuid=this.uuidByPeerAndMid.get(peerId)?.get(replyToMid)||null;
      if(!replyUuid) throw new Error('HOVIYAT_REPLY_MESSAGE_NOT_LOADED');
    }

    const bucket=info.kind==='user'?'chat-media':info.kind==='group'?'group-media':'channel-media';
    const conversationId=info.kind==='user'?await this.getPrivateChatId(info.entityUuid):info.entityUuid;
    const objectPath=conversationId+'/'+selfUuid+'/'+hoviyatRandomToken()+'-'+fileName;
    const {data:upload,error:uploadError}=await this.supabase.storage.from(bucket).upload(objectPath,file,{
      cacheControl:'3600',contentType:mimeType,upsert:false
    });
    if(uploadError) throw uploadError;
    const storedPath=String(upload?.path||objectPath);
    const mediaUrl='storage://'+bucket+'/'+storedPath;

    let result:any;
    try {
      if(isScheduledMedia) {
        const {data,error}=await this.supabase.rpc('hoviyat_schedule_media_message',{
          p_peer_id:peerId,
          p_message_type:mediaType,
          p_media_url:mediaUrl,
          p_body:caption||null,
          p_schedule_at:this.scheduleDateToIso(scheduleDate),
          p_reply_to:replyUuid
        });
        if(error) throw error;
        result=data;
      } else if(info.kind==='user') {
        const {data,error}=await this.supabase.rpc('send_chat_message',{
          p_chat_id:conversationId,p_type:mediaType,p_body:caption||null,
          p_media_url:mediaUrl,p_duration:null,p_waveform:[],p_reply_to:replyUuid
        });
        if(error) throw error;
        result=data;
      } else if(info.kind==='group') {
        const {data,error}=await this.supabase.rpc('send_group_message',{
          p_group_id:info.entityUuid,p_type:mediaType,p_body:caption||null,
          p_media_url:mediaUrl,p_duration:null,p_waveform:[],p_reply_to:replyUuid
        });
        if(error) throw error;
        result=data;
      } else {
        const {data,error}=await this.supabase.rpc('post_channel_message',{
          p_channel_id:info.entityUuid,p_type:mediaType,p_body:caption||null,p_media_url:mediaUrl
        });
        if(error) throw error;
        result=data;
      }
    } catch(error) {
      try {
        const {error:cleanupError}=await this.supabase.storage.from(bucket).remove([storedPath]);
        if(cleanupError) console.warn('[HOVIYAT] orphan media cleanup failed:',cleanupError.message);
      } catch(cleanupError) {
        console.warn('[HOVIYAT] orphan media cleanup failed:',cleanupError);
      }
      throw error;
    }

    if(isScheduledMedia) {
      try {
        await this.getScheduledPeerIds(peerId);
      } catch(refreshError) {
        // The schedule RPC is already committed. A transient refresh failure must
        // not tell the user that the queued upload itself failed.
        console.warn('[HOVIYAT] scheduled media was queued but its list refresh failed:',refreshError);
      }
      rootScope.dispatchEvent('history_reload',peerId as any);
      return;
    }

    const row=result as HoviyatMessageRow;
    if(!row?.id||!row?.sender_id) throw new Error('HOVIYAT_MEDIA_SEND_RESULT_INVALID');
    const [messageIds,senderIds]=await Promise.all([
      this.resolveMessageIds(peerId,[row]),
      this.resolveSenderPeerIds([row])
    ]);
    const mid=messageIds.get(row.id);
    const senderId=senderIds.get(row.sender_id)||selfPeerId;
    if(mid) this.cache(peerId,this.toMessage(peerId,mid,row.id,row,senderId,selfUuid),row.id);
    rootScope.dispatchEvent('history_reload',peerId as any);
  }

  async sendFile(options:any):Promise<void> {
    const detail=Array.isArray(options?.sendFileDetails)?options.sendFileDetails[0]:options?.sendFileDetails;
    return this.sendMedia({...options,...(detail||{}),file:options?.file||detail?.file});
  }

  async sendGrouped(options:any):Promise<void> {
    const details=Array.isArray(options?.sendFileDetails)?options.sendFileDetails:[];
    if(details.length!==1) throw new Error('HOVIYAT_MEDIA_ALBUMS_NOT_SUPPORTED_YET');
    return this.sendMedia({...options,...details[0],file:details[0]?.file});
  }

  async sendText(options:any):Promise<void> {
    const peerId=Number(options?.peerId);
    const text=String(options?.text||'');
    if(!text.trim()) return;
    const scheduleDate=options?.scheduleDate??options?.schedule_date;
    if(scheduleDate!==undefined&&scheduleDate!==null&&Number(scheduleDate)!==0) {
      const scheduledReply=Number(options?.replyToMsgId||options?.replyTo?.reply_to_msg_id||0);
      if(scheduledReply) throw new Error('HOVIYAT_SCHEDULED_REPLIES_NOT_SUPPORTED_YET');
      const {data,error}=await this.supabase.rpc('hoviyat_schedule_message',{
        p_peer_id:peerId,
        p_body:text.trim(),
        p_schedule_at:this.scheduleDateToIso(scheduleDate),
        p_reply_to:null
      });
      if(error) throw error;
      return;
    }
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

  async forwardMessages(options:any):Promise<void> {
    const sourcePeerId=Number(options?.fromPeerId);
    const targetPeerId=Number(options?.peerId);
    if(!Number.isSafeInteger(sourcePeerId)||sourcePeerId===0||!Number.isSafeInteger(targetPeerId)||targetPeerId===0) {
      throw new Error('HOVIYAT_INVALID_FORWARD_PEER');
    }
    const sourceInfo=this.requireConversation(sourcePeerId);
    const targetInfo=this.requireConversation(targetPeerId);
    if(sourceInfo.kind==='system'||targetInfo.kind==='system') throw new Error('HOVIYAT_SYSTEM_CHAT_FORWARD_NOT_SUPPORTED');
    if(options?.replyToMsgId||options?.replyTo) throw new Error('HOVIYAT_FORWARD_WITH_REPLY_NOT_SUPPORTED');
    if(options?.dropAuthor||options?.dropCaptions||options?.videoTimestamp) {
      throw new Error('HOVIYAT_FORWARD_OPTIONS_NOT_SUPPORTED');
    }
    const mids:number[]=Array.isArray(options?.mids)?options.mids.map((value:unknown)=>Number(value)):[];
    if(!mids.length||mids.length>50) throw new Error('HOVIYAT_INVALID_FORWARD_MESSAGE_BATCH');
    const sourceMap=this.uuidByPeerAndMid.get(sourcePeerId);
    const messageUuids:(string|undefined)[]=mids.map((mid:number)=>sourceMap?.get(mid));
    if(messageUuids.some((id:string|undefined)=>!id)) throw new Error('HOVIYAT_FORWARD_MESSAGE_NOT_LOADED');
    const safeMessageUuids=messageUuids as string[];
    for(const mid of mids) {
      const message=this.messagesByPeer.get(sourcePeerId)?.get(mid);
      if(!message||message.hoviyat_type!=='text') {
        throw new Error('HOVIYAT_FORWARD_SUPPORTS_TEXT_ONLY');
      }
    }
    const {error}=await this.supabase.rpc('hoviyat_forward_messages',{
      p_from_peer_id:sourcePeerId,
      p_to_peer_id:targetPeerId,
      p_message_ids:safeMessageUuids
    });
    if(error) throw error;
    await this.getHistory({peerId:targetPeerId,limit:Math.max(20,mids.length+5)});
    rootScope.dispatchEvent('history_reload',targetPeerId as any);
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
      await this.refreshReadMarkers(peerId);
    } else {
      const {error}=await this.supabase.rpc('mark_group_read',{p_group_id:info.entityUuid});
      if(error) throw error;
      await this.refreshReadMarkers(peerId);
    }
  }
  async readMessages(peerId:number,_messageIds:number[]):Promise<void> {
    await this.readHistory({peerId});
  }
  getInboxReadMaxId(peerId:number):number {
    return this.readMarkersByPeer.get(peerId)?.readInboxMaxId||0;
  }
  getReadMaxIdIfUnread(peerId:number):number {
    const readMaxId=this.getInboxReadMaxId(peerId);
    if(!readMaxId) return 0;
    const messages=this.messagesByPeer.get(peerId);
    if(!messages?.size) return 0;
    let maxId=0;
    let top:any;
    for(const [id,message] of messages) {
      if(id>maxId) { maxId=id; top=message; }
    }
    return !top?.pFlags?.out&&readMaxId<maxId?readMaxId:0;
  }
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
