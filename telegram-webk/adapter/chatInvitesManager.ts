import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatDialogsManager} from './dialogsManager';
import {HoviyatUsersManager} from './usersManager';
import rootScope from '@lib/rootScope';

function numericChatId(value:unknown):number {
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n===0) throw new Error('HOVIYAT_INVALID_CHAT_ID');
  return Math.abs(n);
}
function getToken(link:string):string {
  const match=String(link||'').match(/(?:join\/)([a-f0-9]{48})$/i);
  if(!match) throw new Error('HOVIYAT_INVALID_INVITE_LINK');
  return match[1];
}
function unix(value:unknown):number|undefined {
  if(!value) return undefined;
  const n=Date.parse(String(value));
  return Number.isFinite(n)?Math.floor(n/1000):undefined;
}
function isoFromUnix(value:unknown):string|null {
  const seconds=Number(value||0);
  return Number.isFinite(seconds)&&seconds>0?new Date(seconds*1000).toISOString():null;
}

export class HoviyatChatInvitesManager {
  constructor(
    private readonly supabase:SupabaseClient,
    private readonly dialogs:HoviyatDialogsManager,
    private readonly users:HoviyatUsersManager
  ) {}

  private context(chatId:unknown) {
    const n=numericChatId(chatId);
    const info=this.dialogs.getConversationInfo(-n);
    if(!info || (info.kind!=='group'&&info.kind!=='channel')) throw new Error('HOVIYAT_CHAT_NOT_FOUND_OR_FORBIDDEN');
    return {chatType:info.kind,chatId:info.entityUuid,peerId:-n};
  }

  private toNativeInvite(row:any,adminPeerId:number) {
    return {
      _: 'chatInviteExported',
      link: String(row.link||''),
      admin_id: adminPeerId,
      date: unix(row.created_at)||Math.floor(Date.now()/1000),
      expire_date: unix(row.expires_at),
      usage_limit: row.usage_limit==null?undefined:Number(row.usage_limit),
      usage: Number(row.usage_count||0),
      title: String(row.title||''),
      pFlags: {
        revoked: Boolean(row.revoked_at),
        request_needed: Boolean(row.request_needed)
      }
    };
  }

  saveChatInvite(_hash:string,chatInvite:any):any {
    if(chatInvite?.chat) this.dialogs.saveApiChat(chatInvite.chat);
    return chatInvite;
  }

  async exportChatInvite(options:{chatId:unknown;expireDate?:number;usageLimit?:number;requestNeeded?:boolean;title?:string;stars?:number}) {
    const ctx=this.context(options.chatId);
    if(options.stars) throw new Error('HOVIYAT_PAID_SUBSCRIPTION_INVITES_NOT_AVAILABLE');
    const {data,error}=await this.supabase.rpc('hoviyat_create_chat_invite_link',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,
      p_title:String(options.title||''),
      p_expires_at:isoFromUnix(options.expireDate),
      p_usage_limit:options.usageLimit??null,
      p_request_needed:Boolean(options.requestNeeded)
    });
    if(error) throw error;
    const self=await this.users.getSelf();
    return this.toNativeInvite(data,Number(self.id));
  }

  async getExportedChatInvites(options:{chatId:unknown;revoked?:boolean;adminId?:unknown;limit?:number;offsetDate?:number;offsetLink?:string}) {
    const ctx=this.context(options.chatId);
    const {data,error}=await this.supabase.rpc('hoviyat_list_chat_invite_links',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId
    });
    if(error) throw error;
    const adminPeerId=options.adminId===undefined
      ? Number((await this.users.getSelf()).id)
      : Number(await this.users.getUserId(options.adminId));
    let rows=(Array.isArray(data)?data:[]) as any[];

    if(options.revoked!==undefined) rows=rows.filter(row=>Boolean(row.revoked_at)===Boolean(options.revoked));
    const totalCount=rows.length;
    if(options.offsetLink){
      const offset=rows.findIndex(row=>row.link===options.offsetLink);
      if(offset>=0) rows=rows.slice(offset+1);
    }
    const limit=Math.max(1,Math.min(100,Number(options.limit||50)));
    rows=rows.slice(0,limit);
    const invites=rows.map(row=>this.toNativeInvite(row,adminPeerId));
    const users=await this.users.getApiUsers([adminPeerId]);
    return {_: 'messages.exportedChatInvites',count:totalCount,invites,users};
  }

  async editExportedChatInvite(options:{chatId:unknown;link:string;expireDate?:number;usageLimit?:number;requestNeeded?:boolean;title?:string;revoked?:boolean}) {
    const ctx=this.context(options.chatId);
    const updates:Record<string,unknown>={};
    if(options.expireDate!==undefined) updates.expires_at=isoFromUnix(options.expireDate);
    if(options.usageLimit!==undefined) updates.usage_limit=options.usageLimit;
    if(options.requestNeeded!==undefined) updates.request_needed=options.requestNeeded;
    if(options.title!==undefined) updates.title=options.title;
    if(options.revoked!==undefined) updates.revoked=options.revoked;
    const {data,error}=await this.supabase.rpc('hoviyat_edit_chat_invite_link',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_token:getToken(options.link),p_updates:updates
    });
    if(error) throw error;
    const self=await this.users.getSelf();
    return {_:'messages.exportedChatInvite',invite:this.toNativeInvite(data,Number(self.id))};
  }

  async deleteExportedChatInvite(chatId:unknown,link:string):Promise<boolean> {
    const ctx=this.context(chatId);
    const {data,error}=await this.supabase.rpc('hoviyat_delete_chat_invite_link',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_token:getToken(link)
    });
    if(error) throw error;
    return Boolean(data);
  }

  async deleteRevokedExportedChatInvites(chatId:unknown,adminId?:unknown):Promise<number> {
    const ctx=this.context(chatId);
    let userId=null;
    if(adminId!==undefined) userId=await this.users.getHoviyatUserUuid(await this.users.getUserId(adminId));
    const {data,error}=await this.supabase.rpc('hoviyat_delete_revoked_chat_invites',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId,p_admin_id:userId
    });
    if(error) throw error;
    return Number(data||0);
  }

  async importChatInvite(hash:string):Promise<unknown> {
    const token=getToken(hash.includes('://')?hash:'ir.hoviyat.app://join/'+hash.replace(/^\//,''));
    const {data,error}=await this.supabase.rpc('hoviyat_submit_chat_join_request',{p_token:token});
    if(error) throw error;
    if((data as any)?.status==='pending') return undefined;
    await this.dialogs.refreshFromSupabase();
    const chatType=String((data as any)?.chat_type||'');
    const chatId=String((data as any)?.chat_id||'');
    if(chatType&&chatId){
      const {data:resolved,error:resolveError}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
        p_entity_type:chatType,p_entity_ids:[chatId]
      });
      if(resolveError) throw resolveError;
      const row=(resolved||[]).find((x:any)=>String(x.entity_uuid)===chatId);
      const peerId=Number(row?.peer_id);
      if(Number.isSafeInteger(peerId)&&peerId>0) return -peerId;
    }
    return undefined;
  }

  async checkChatInvite(hash:string):Promise<unknown> {
    const token=getToken(hash.includes('://')?hash:'ir.hoviyat.app://join/'+hash.replace(/^\//,''));
    const {data,error}=await this.supabase.rpc('hoviyat_preview_chat_invite',{p_token:token});
    if(error) throw error;
    const preview=data as any;
    const raw=preview?.chat||{};
    const chatType=raw._==='channel'?'channel':'group';
    const entityId=String(raw.id||'');
    const {data:resolved,error:resolveError}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:chatType,p_entity_ids:[entityId]
    });
    if(resolveError) throw resolveError;
    const peerId=Number((resolved||[]).find((x:any)=>String(x.entity_uuid)===entityId)?.peer_id);
    if(!Number.isSafeInteger(peerId)||peerId<=0) throw new Error('HOVIYAT_INVITE_PEER_ID_UNAVAILABLE');
    const nativeChat:any=chatType==='channel'
      ? {_:'channel',id:peerId,title:String(raw.title||''),about:String(raw.about||''),username:undefined,participants_count:Number(raw.members_count||0),pFlags:{channel:true,megagroup:false,left:true},hoviyat_entity_uuid:entityId}
      : {_:'chat',id:peerId,title:String(raw.title||''),participants_count:Number(raw.members_count||0),pFlags:{left:true},hoviyat_entity_uuid:entityId};
    return this.saveChatInvite(hash,{
      _:'chatInvitePeek',title:nativeChat.title,about:String(raw.about||''),
      participants_count:Number(raw.members_count||0),chat:nativeChat,
      pFlags:{channel:chatType==='channel',megagroup:false,
        request_needed:Boolean(preview?.request_needed),public:Boolean(raw.is_public)},
      hoviyat_link:String(preview?.link||'')
    });
  }

  async reloadPendingJoinRequests(chatId:unknown):Promise<void> {
    const result:any=await this.getChatInviteImporters({chatId,requested:true,limit:50});
    const ctx=this.context(chatId);
    rootScope.dispatchEvent('updatePendingJoinRequests' as any,{
      peer:ctx.chatType==='group'
        ? {_:'peerChat',chat_id:Math.abs(ctx.peerId)}
        : {_:'peerChannel',channel_id:Math.abs(ctx.peerId)},
      requests_pending:Number(result.count||0),
      recent_requesters:(result.importers||[]).slice(0,3).map((item:any)=>Number(item.user_id)).filter((id:number)=>id>0)
    } as any);
  }

  async getChatInviteImporters(options:{chatId:unknown;limit?:number;offsetDate?:number;offsetUserId?:unknown;link?:string;q?:string;requested?:boolean}) {
    const ctx=this.context(options.chatId);
    const {data,error}=await this.supabase.rpc('hoviyat_list_chat_join_requests',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId
    });
    if(error) throw error;
    let rows=(Array.isArray(data)?data:[]) as any[];
    if(options.requested===true) rows=rows.filter(row=>row.status==='pending');
    else if(options.requested===false) rows=rows.filter(row=>row.status==='approved');
    if(options.q) {
      const q=String(options.q).toLowerCase();
      rows=rows.filter(row=>String(row.username||'').toLowerCase().includes(q)||String(row.display_name||'').toLowerCase().includes(q));
    }
    if(options.offsetDate) rows=rows.filter(row=>unix(row.created_at)<Number(options.offsetDate));
    if(options.link){
      const token=getToken(options.link);
      const {data:all,error:allError}=await this.supabase.rpc('hoviyat_list_chat_invite_links',{
        p_chat_type:ctx.chatType,p_chat_id:ctx.chatId
      });
      if(allError) throw allError;
      const invite=(Array.isArray(all)?all:[]).find((item:any)=>getToken(item.link)===token);
      if(invite) rows=rows.filter(row=>row.invite_id===invite.id);
    }
    const ids:string[]=[];
    for(const row of rows) if(row.user_id) ids.push(String(row.user_id));
    let users:any[]=[];
    if(ids.length){
      const {data:resolved,error:resolveError}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{p_entity_type:'user',p_entity_ids:ids});
      if(resolveError) throw resolveError;
      const peerIds=(resolved||[]).map((row:any)=>Number(row.peer_id)).filter((id:number)=>Number.isSafeInteger(id)&&id>0);
      users=await this.users.getApiUsers(peerIds);
    }
    const byUuid=new Map<string,number>();
    const {data:resolved,error:resolveError}=ids.length
      ? await this.supabase.rpc('resolve_hoviyat_peer_ids',{p_entity_type:'user',p_entity_ids:ids})
      : {data:[],error:null};
    if(resolveError) throw resolveError;
    for(const row of resolved||[]) byUuid.set(row.entity_uuid,Number(row.peer_id));
    let importers=rows.map(row=>({
      _: 'chatInviteImporter',
      user_id: byUuid.get(String(row.user_id))||0,
      date: unix(row.created_at)||Math.floor(Date.now()/1000),
      pFlags:{requested:row.status==='pending'}
    })).filter(row=>row.user_id);
    if(options.offsetUserId!==undefined) {
      const offsetPeer=Number(await this.users.getUserId(options.offsetUserId));
      const offsetIndex=importers.findIndex((row:any)=>Number(row.user_id)===offsetPeer);
      if(offsetIndex>=0) importers=importers.slice(offsetIndex+1);
    }
    const count=importers.length;
    const limit=Math.max(1,Math.min(100,Number(options.limit||50)));
    const paged=importers.slice(0,limit);
    const pageUserIds=new Set(paged.map((row:any)=>Number(row.user_id)));
    return {_: 'messages.chatInviteImporters',count,importers:paged,users:users.filter((user:any)=>pageUserIds.has(Number(user.id)))};
  }

  async getAdminsWithInvites(chatId:unknown) {
    const ctx=this.context(chatId);
    const {data,error}=await this.supabase.rpc('hoviyat_get_chat_admins',{
      p_chat_type:ctx.chatType,p_chat_id:ctx.chatId
    });
    if(error) throw error;
    const ids=(data||[]).map((row:any)=>row.user_id).filter(Boolean);
    const {data:resolved,error:resolveError}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',p_entity_ids:ids
    });
    if(resolveError) throw resolveError;
    const peerIds=(resolved||[]).map((row:any)=>Number(row.peer_id));
    const users=await this.users.getApiUsers(peerIds);
    return {_: 'messages.chatAdminsWithInvites',admins:peerIds,users};
  }

  parseToken(link:string):string { return getToken(link); }
}
