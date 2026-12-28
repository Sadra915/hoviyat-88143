import {describe,expect,it,vi} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatUsersManager} from '../hoviyat/usersManager';
import {HoviyatMessagesManager} from '../hoviyat/messagesManager';
import {SERVICE_PEER_ID} from '@appManagers/constants';

const SELF_UUID='00000000-0000-4000-8000-000000000001';
const OTHER_UUID='00000000-0000-4000-8000-000000000002';
const MESSAGE_UUID='00000000-0000-4000-8000-000000000101';
const CHANNEL_POST_UUID='00000000-0000-4000-8000-000000000202';

function makeBackend(readMarkers={read_inbox_max_id:95,read_outbox_max_id:80}) {
  let sentMessage=false;
  const rpc=vi.fn(async(name:string,args:any):Promise<any>=>{
    switch(name) {
      case 'resolve_hoviyat_peer_ids':
        return {data:(args.p_entity_ids as string[]).map((id:string)=>({entity_uuid:id,peer_id:id===SELF_UUID?17:42})),error:null};
      case 'get_hoviyat_peer_users':
        return {data:(args.p_peer_ids as number[]).map((id:number)=>({
          peer_id:id,
          entity_uuid:id===17?SELF_UUID:OTHER_UUID,
          username:id===17?'self_test':'other_test',
          display_name:id===17?'Self Test':'Other Test',
          photo_url:null as string|null,bio:null as string|null,verified:false,online:false,last_seen_at:null as string|null,
          is_contact:id===42,is_self:id===17
        } as any)),error:null};
      case 'get_hoviyat_system_messages':
        return {data:[{message_id:777,event_id:'00000000-0000-4000-8000-000000000777',title:'ورود جدید به حساب هویت',body:'نشست جدید ثبت شد.',created_at:'2026-12-25T10:00:00.000Z',read_at:null,event_type:'login'}],error:null};
      case 'mark_hoviyat_system_messages_read':
        return {data:1,error:null};
      case 'hoviyat_get_chat_read_markers':
        return {data:[readMarkers],error:null};
      case 'hoviyat_schedule_message':
        return {data:{ok:true,id:'scheduled-uuid-1',native_id:8000000000000001,scheduled_at:'2026-12-27T23:00:00.000Z',status:'queued'},error:null};
      case 'hoviyat_list_scheduled_messages':
        return {data:{items:[{id:'scheduled-uuid-1',native_id:8000000000000001,body:'Later',scheduled_for:'2026-12-27T23:00:00.000Z',status:'queued'}],count:1},error:null};
      case 'hoviyat_cancel_scheduled_messages':
        return {data:{ok:true,cancelled_count:1},error:null};
      case 'hoviyat_send_scheduled_messages_now':
        return {data:{ok:true,processed_count:1},error:null};
      case 'get_hoviyat_messages_v2':
        return {data:[{
          id:args.p_peer_id<0?CHANNEL_POST_UUID:MESSAGE_UUID,sender_id:SELF_UUID,type:'text',body:args.p_peer_id<0?'Channel post':'Supabase message',
          media_url:null,duration:null,waveform:[],reactions:{},
          created_at:'2026-12-25T10:00:00.000Z',reply_to:null,edited_at:null
        }],error:null};
      case 'resolve_hoviyat_message_ids':
        return {data:(args.p_message_ids as string[]).map((id:string)=>({
          message_id:sentMessage?101:100,message_uuid:id,message_type:'chat'
        })),error:null};
      case 'hoviyat_forward_messages':
        return {data:{ok:true,count:(args.p_message_ids as string[]).length,messages:(args.p_message_ids as string[]).map((id:string)=>({source_message_id:id,message_id:MESSAGE_UUID,source_sender_id:OTHER_UUID}))},error:null};
      case 'hoviyat_forward_messages':
        return {data:{ok:true,count:(args.p_message_ids as string[]).length,messages:(args.p_message_ids as string[]).map((id:string)=>({source_message_id:id,message_id:MESSAGE_UUID,source_sender_id:OTHER_UUID}))},error:null};
      case 'get_hoviyat_message_identity':
        return {data:[],error:null};
      case 'toggle_chat_reaction':
        return {data:{reactions:{[SELF_UUID]:args.p_emoji}},error:null};
      case 'toggle_group_reaction':
        return {data:{reactions:{[SELF_UUID]:args.p_emoji}},error:null};
      case 'toggle_channel_reaction':
        return {data:{reactions:{[SELF_UUID]:args.p_emoji}},error:null};
      case 'post_channel_message':
        sentMessage=true;
        return {data:{id:CHANNEL_POST_UUID,sender_id:SELF_UUID,type:args.p_type||'text',body:args.p_body,media_url:args.p_media_url||null,reactions:{},created_at:'2026-12-25T10:02:00.000Z',edited_at:null},error:null};
      case 'send_group_message':
        sentMessage=true;
        return {data:{id:CHANNEL_POST_UUID,sender_id:SELF_UUID,type:args.p_type||'text',body:args.p_body,media_url:args.p_media_url||null,duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:02:00.000Z',reply_to:args.p_reply_to||null,edited_at:null},error:null};
      case 'send_chat_message':
        sentMessage=true;
        return {data:{
          id:MESSAGE_UUID,sender_id:SELF_UUID,type:args.p_type||'text',body:args.p_body,
          media_url:args.p_media_url||null,duration:null,waveform:[],reactions:{},
          created_at:'2026-12-25T10:01:00.000Z',reply_to:args.p_reply_to||null
        },error:null};
      case 'mark_chat_read':
        return {data:null,error:null};
      default:
        return {data:null,error:{message:'Unexpected RPC: '+name}};
    }
  });

  const realtimeHandlers:Array<{filter:any;callback:(payload:any)=>void}>=[];
  const realtimeChannel:any={
    on:vi.fn((_type:string,filter:any,callback:(payload:any)=>void)=>{
      realtimeHandlers.push({filter,callback});
      return realtimeChannel;
    }),
    subscribe:vi.fn(()=>realtimeChannel)
  };
  const channel=vi.fn(()=>realtimeChannel);

  const from=vi.fn((table:string)=>{
    const chain:any={
      select:vi.fn(()=>chain),
      contains:vi.fn(()=>chain),
      limit:vi.fn(async()=>table==='chats'
        ? {data:[{id:'chat-uuid-1',members:[SELF_UUID,OTHER_UUID]}],error:null}
        : {data:[],error:null}),
      eq:vi.fn(()=>chain),
      maybeSingle:vi.fn(async()=>({data:null,error:null}))
    };
    return chain;
  });

  const storageUploads:Array<{bucket:string;path:string;file:Blob;options:any}>=[];
  const storageRemovals:Array<{bucket:string;paths:string[]}>=[];
  const storageFrom=vi.fn((bucket:string)=>({
    upload:vi.fn(async(path:string,file:Blob,options:any)=> {
      storageUploads.push({bucket,path,file,options});
      return {data:{path},error:null};
    }),
    remove:vi.fn(async(paths:string[])=> {
      storageRemovals.push({bucket,paths});
      return {data:[],error:null};
    }),
    createSignedUrl:vi.fn(async(path:string,expiresIn:number)=>({
      data:{signedUrl:'https://ejftgzrrjttntbsapjgz.supabase.co/storage/v1/object/sign/'+bucket+'/'+path+'?token=test'},
      error:null
    }))
  }));
  const client:any={
    auth:{getUser:vi.fn(async()=>({data:{user:{id:SELF_UUID}},error:null}))},
    rpc,
    from,
    channel,
    storage:{from:storageFrom}
  };
  return {client:client as SupabaseClient,rpc,from,channel,realtimeHandlers,storageFrom,storageUploads,storageRemovals};
}

function makeDialogs(kind:'user'|'group'|'channel'='user') {
  return {
    fillConversations:vi.fn(async()=>undefined),
    refreshFromSupabase:vi.fn(async()=>undefined),
    getDialogOnly:vi.fn(()=>undefined),
    getConversationInfo:vi.fn((peerId:number)=>peerId===42
      ? {kind:'user' as const,entityUuid:OTHER_UUID}
      : peerId===-42?{kind,entityUuid:OTHER_UUID}:undefined)
  } as any;
}

describe('HOVIYAT Supabase messages manager',()=>{
  it('subscribes the open private conversation to scoped Supabase Realtime changes',async()=>{
    const {client,channel,realtimeHandlers}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const result=await manager.getHistory({peerId:42,limit:20});

    expect(result.history).toContain(100);
    expect(channel).toHaveBeenCalledWith('hoviyat-messages:'+SELF_UUID+':42');
    expect(realtimeHandlers).toHaveLength(2);
    expect(realtimeHandlers[0].filter).toMatchObject({
      event:'*',schema:'public',table:'chat_messages',filter:'chat_id=eq.chat-uuid-1'
    });
    expect(realtimeHandlers[1].filter).toMatchObject({
      event:'*',schema:'public',table:'hoviyat_read_marker_events',filter:'chat_id=eq.chat-uuid-1'
    });
  });

  it('fails closed for scheduled media rather than sending it immediately',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatMessagesManager(client,new HoviyatUsersManager(client),makeDialogs());
    await expect(manager.sendMedia({
      peerId:42,scheduleDate:Math.floor(Date.now()/1000)+3600,media:{}
    } as any)).rejects.toThrow('HOVIYAT_SCHEDULED_MEDIA_NOT_SUPPORTED_YET');
    expect(rpc).not.toHaveBeenCalledWith('send_chat_media',expect.anything());
  });

  it('uploads a private image then sends it through the authorized private-message RPC',async()=>{
    const {client,rpc,storageUploads}=makeBackend();
    const manager=new HoviyatMessagesManager(client,new HoviyatUsersManager(client),makeDialogs());
    const file=new File(['image-bytes'],'photo.png',{type:'image/png'});
    await manager.sendFile({peerId:42,file,caption:'A photo'});
    expect(storageUploads).toHaveLength(1);
    expect(storageUploads[0].bucket).toBe('chat-media');
    expect(storageUploads[0].path).toMatch(new RegExp('^chat-uuid-1/'+SELF_UUID+'/[a-f0-9]{32}-photo\\.png
    const {client,rpc}=makeBackend();
    const manager=new HoviyatMessagesManager(client,new HoviyatUsersManager(client),makeDialogs());
    await manager.sendText({
      peerId:42,text:'Send later',scheduleDate:Math.floor(Date.now()/1000)+3600
    });
    expect(rpc).toHaveBeenCalledWith('hoviyat_schedule_message',expect.objectContaining({
      p_peer_id:42,p_body:'Send later',p_reply_to:null
    }));
    expect(rpc).not.toHaveBeenCalledWith('send_chat_message',expect.anything());
  });

  it('lists, cancels and sends scheduled messages using server-side IDs',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatMessagesManager(client,new HoviyatUsersManager(client),makeDialogs());
    const items=await manager.getScheduledMessages(42);
    expect(items).toEqual([8000000000000001]);
    expect(manager.getScheduledMessageByPeer(42,8000000000000001)?.message).toBe('Later');
    await manager.deleteScheduledMessages(42,[8000000000000001]);
    expect(rpc).toHaveBeenCalledWith('hoviyat_cancel_scheduled_messages',{p_ids:['scheduled-uuid-1']});
    await manager.getScheduledMessages(42);
    await manager.sendScheduledMessages(42,[8000000000000001]);
    expect(rpc).toHaveBeenCalledWith('hoviyat_send_scheduled_messages_now',{p_ids:['scheduled-uuid-1']});
  });

  it('loads persisted read cursors and keeps inbox/outbox markers separate',async()=>{
    const markers={read_inbox_max_id:95,read_outbox_max_id:80};
    const {client,rpc}=makeBackend(markers);
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.getHistory({peerId:42,limit:20});
    expect(rpc).toHaveBeenCalledWith('hoviyat_get_chat_read_markers',{p_peer_id:42});
    expect(manager.getInboxReadMaxId(42)).toBe(95);
    // The top cached message is outgoing, so the unread-divider cursor collapses to zero.
    expect(manager.getReadMaxIdIfUnread(42)).toBe(0);
  });

  it('marks an incoming native message unread when it is above the inbox cursor',()=>{
    const {client}=makeBackend({read_inbox_max_id:90,read_outbox_max_id:80});
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    (manager as any).readMarkersByPeer.set(42,{readInboxMaxId:90,readOutboxMaxId:80});
    const row:any={
      id:MESSAGE_UUID,chat_id:'chat-uuid-1',sender_id:OTHER_UUID,type:'text',body:'Incoming',
      media_url:null,duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:00:00.000Z',
      reply_to:null,edited_at:null
    };
    const message=(manager as any).toMessage(42,100,MESSAGE_UUID,row,42,SELF_UUID);
    expect(message.pFlags.unread).toBe(true);
    expect(message.pFlags.out).toBeUndefined();
  });

  it('loads private message history using the stable message identity RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const result=await manager.getHistory({peerId:42,limit:20});

    expect(result.history).toEqual([100]);
    expect(manager.getMessageByPeer(42,100)?.message).toBe('Supabase message');
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_messages_v2',{
      p_peer_id:42,p_limit:20,p_before:null
    });
    expect(rpc).toHaveBeenCalledWith('resolve_hoviyat_message_ids',{
      p_peer_id:42,p_message_ids:[MESSAGE_UUID]
    });
  });

  it('forwards a loaded text message through the permission-aware HOVIYAT RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-202
      ? {kind:'group' as const,entityUuid:OTHER_UUID}
      : peerId===42?{kind:'user' as const,entityUuid:OTHER_UUID}:undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:42,limit:20});
    await manager.forwardMessages({peerId:-202,fromPeerId:42,mids:[100]});
    expect(rpc).toHaveBeenCalledWith('hoviyat_forward_messages',{
      p_from_peer_id:42,p_to_peer_id:-202,p_message_ids:[MESSAGE_UUID]
    });
  });

  it('decodes original sender provenance into a native Web K forwarded-message header',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const row:any={
      id:MESSAGE_UUID,chat_id:'chat-uuid-1',sender_id:SELF_UUID,type:'text',body:'Forwarded text',
      media_url:null,duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:00:00.000Z',
      reply_to:null,edited_at:null,forwarded_from_peer_id:42,
      forwarded_from_message_id:CHANNEL_POST_UUID,forwarded_from_sender_id:OTHER_UUID,
      forwarded_from_sender_name:'Original Sender',forwarded_at:'2026-12-25T09:00:00.000Z'
    };
    (manager as any).readMarkersByPeer.set(42,{readInboxMaxId:0,readOutboxMaxId:0});
    const message=(manager as any).toMessage(42,101,MESSAGE_UUID,row,17,SELF_UUID,undefined,42);
    expect(message.fwd_from).toMatchObject({
      _: 'messageFwdHeader',
      from_id:{_:'peerUser',user_id:42},
      from_name:'Original Sender',
      date:Math.floor(Date.parse('2026-12-25T09:00:00.000Z')/1000)
    });
  });

  it('forwards a loaded text message through the permission-aware HOVIYAT RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-202
      ? {kind:'group' as const,entityUuid:OTHER_UUID}
      : peerId===42?{kind:'user' as const,entityUuid:OTHER_UUID}:undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:42,limit:20});
    await manager.forwardMessages({peerId:-202,fromPeerId:42,mids:[100]});
    expect(rpc).toHaveBeenCalledWith('hoviyat_forward_messages',{
      p_from_peer_id:42,p_to_peer_id:-202,p_message_ids:[MESSAGE_UUID]
    });
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_messages_v2',{
      p_peer_id:-202,p_limit:20,p_before:null
    });
  });

  it('decodes forwarded original-sender metadata into the native Web K header',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const row:any={
      id:MESSAGE_UUID,chat_id:'chat-uuid-1',sender_id:SELF_UUID,type:'text',body:'Forwarded text',
      media_url:null,duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:00:00.000Z',
      reply_to:null,edited_at:null,forwarded_from_peer_id:42,
      forwarded_from_message_id:CHANNEL_POST_UUID,forwarded_from_sender_id:OTHER_UUID,
      forwarded_from_sender_name:'Original Sender',forwarded_at:'2026-12-25T09:00:00.000Z'
    };
    (manager as any).readMarkersByPeer.set(42,{readInboxMaxId:0,readOutboxMaxId:0});
    const message=(manager as any).toMessage(42,101,MESSAGE_UUID,row,17,SELF_UUID,undefined,42);
    expect(message.fwd_from).toMatchObject({
      _:'messageFwdHeader',from_id:{_:'peerUser',user_id:42},
      from_name:'Original Sender',date:Math.floor(Date.parse('2026-12-25T09:00:00.000Z')/1000)
    });
  });

  it('saves and toggles an emoji reaction through the Supabase chat RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.getHistory({peerId:42,limit:20});
    const message=manager.getMessageByPeer(42,100)!;

    const reactions=await manager.sendReaction({
      message,
      reaction:{_:'reactionEmoji',emoticon:'👍'}
    });

    expect(rpc).toHaveBeenCalledWith('toggle_chat_reaction',{
      p_chat_id:'chat-uuid-1',p_message_id:MESSAGE_UUID,p_emoji:'👍'
    });
    expect(reactions.results).toEqual([{
      _:'reactionCount',count:1,reaction:{_:'reactionEmoji',emoticon:'👍'},chosen_order:0
    }]);
    expect(message.reactions.results[0].count).toBe(1);
  });

  it('saves an emoji reaction through the Supabase group RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'group' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:-42,limit:20});
    const message=manager.getMessageByPeer(-42,100)!;

    const reactions=await manager.sendReaction({message,reaction:{_:'reactionEmoji',emoticon:'🔥'}});

    expect(rpc).toHaveBeenCalledWith('toggle_group_reaction',{
      p_group_id:OTHER_UUID,p_message_id:CHANNEL_POST_UUID,p_emoji:'🔥'
    });
    expect(reactions.results[0].reaction.emoticon).toBe('🔥');
  });

  it('saves an emoji reaction through the Supabase channel RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'channel' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:-42,limit:20});
    const message=manager.getMessageByPeer(-42,100)!;

    const reactions=await manager.sendReaction({message,reaction:{_:'reactionEmoji',emoticon:'❤️'}});

    expect(rpc).toHaveBeenCalledWith('toggle_channel_reaction',{
      p_channel_id:OTHER_UUID,p_post_id:CHANNEL_POST_UUID,p_emoji:'❤️'
    });
    expect(reactions.results[0].reaction.emoticon).toBe('❤️');
  });

  it('sends text through the server-authorized HOVIYAT chat RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.sendText({peerId:42,text:'Hello Hoviyat'});

    expect(rpc).toHaveBeenCalledWith('send_chat_message',{
      p_chat_id:'chat-uuid-1',p_type:'text',p_body:'Hello Hoviyat',
      p_media_url:null,p_duration:null,p_waveform:[],p_reply_to:null
    });
  });

  it('shows persistent HOVIYAT login events in the branded system conversation',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===SERVICE_PEER_ID
      ? {kind:'system' as const,entityUuid:'hoviyat-system'}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    const result=await manager.getHistory({peerId:SERVICE_PEER_ID,limit:20});

    expect(result.history).toEqual([777]);
    expect(manager.getMessageByPeer(SERVICE_PEER_ID,777)?.message).toBe('نشست جدید ثبت شد.');
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_system_messages',{p_limit:20,p_before:null});
    await manager.readHistory({peerId:SERVICE_PEER_ID});
    expect(rpc).toHaveBeenCalledWith('mark_hoviyat_system_messages_read');
  });

  it('loads channel post history through the channel-aware Supabase RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'channel' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    const result=await manager.getHistory({peerId:-42,limit:20});

    expect(result.history).toEqual([100]);
    expect(manager.getMessageByPeer(-42,100)?.message).toBe('Channel post');
    expect((manager.getMessageByPeer(-42,100)?.peer_id as any)?._).toBe('peerChannel');
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_messages_v2',{p_peer_id:-42,p_limit:20,p_before:null});
    expect(rpc).toHaveBeenCalledWith('resolve_hoviyat_message_ids',{p_peer_id:-42,p_message_ids:[CHANNEL_POST_UUID]});
  });

  it('publishes channel text using the channel-admin RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'channel' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.sendText({peerId:-42,text:'Hoviyat channel post'});

    expect(rpc).toHaveBeenCalledWith('post_channel_message',{
      p_channel_id:OTHER_UUID,p_type:'text',p_body:'Hoviyat channel post',p_media_url:null
    });
  });

  it('decodes an encrypted HOVIYAT Star Gift service row into the native Web K messageService contract',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const action:any={
      _:'messageActionStarGift',
      pFlags:{},
      gift:{
        _:'starGift',
        pFlags:{},
        id:'1000000001',
        sticker:{_:'documentEmpty',id:0},
        stars:'75',
        convert_stars:'60',
        title:'هدیه هویت',
        hoviyat_gift_key:'gift_test',
        hoviyat_emoji:'🎁',
        hoviyat_animation_asset:'Gift3'
      },
      message:{_:'textWithEntities',text:'برای تو',entities:[]}
    };
    const row:any={
      id:'00000000-0000-4000-8000-000000000303',
      chat_id:'chat-uuid-1',
      sender_id:SELF_UUID,
      type:'service',
      body:JSON.stringify({action}),
      media_url:null,
      duration:null,
      waveform:[],
      reactions:{},
      created_at:'2026-12-27T00:00:00.000Z',
      reply_to:null
    };
    const decoded=(manager as any).toMessage(
      42,303,row.id,row,17,SELF_UUID
    );

    expect(decoded._).toBe('messageService');
    expect(decoded.action._).toBe('messageActionStarGift');
    expect(decoded.action.gift.hoviyat_gift_key).toBe('gift_test');
    expect(decoded.action.message.text).toBe('برای تو');
    expect(decoded.pFlags.out).toBe(true);
  });

  it('decodes a HOVIYAT Premium Gift as the native messageActionGiftPremium service contract',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const action:any={
      _:'messageActionGiftPremium',
      currency:'XTR',
      amount:'650',
      days:90,
      message:{_:'textWithEntities',text:'هدیه پرمیوم هویت',entities:[]}
    };
    const row:any={
      id:'00000000-0000-4000-8000-000000000404',
      chat_id:'chat-uuid-1',
      sender_id:OTHER_UUID,
      type:'service',
      body:JSON.stringify({action}),
      media_url:null,
      duration:null,
      waveform:[],
      reactions:{},
      created_at:'2026-12-27T00:00:00.000Z',
      reply_to:null
    };
    const decoded=(manager as any).toMessage(
      42,404,row.id,row,42,SELF_UUID
    );

    expect(decoded._).toBe('messageService');
    expect(decoded.action._).toBe('messageActionGiftPremium');
    expect(decoded.action.currency).toBe('XTR');
    expect(decoded.action.days).toBe(90);
    expect(decoded.pFlags.out).toBeUndefined();
  });

});
));
    expect(storageUploads[0].options).toMatchObject({contentType:'image/png',upsert:false});
    expect(rpc).toHaveBeenCalledWith('send_chat_message',expect.objectContaining({
      p_chat_id:'chat-uuid-1',p_type:'image',p_body:'A photo',
      p_media_url:'storage://chat-media/'+storageUploads[0].path
    }));
  });

  it('uploads group video and channel documents to their private buckets',async()=>{
    const groupBackend=makeBackend();
    const groupManager=new HoviyatMessagesManager(groupBackend.client,new HoviyatUsersManager(groupBackend.client),makeDialogs('group'));
    await groupManager.sendFile({peerId:-42,file:new File(['video'],'clip.mp4',{type:'video/mp4'})});
    expect(groupBackend.storageUploads[0].bucket).toBe('group-media');
    expect(groupBackend.rpc).toHaveBeenCalledWith('send_group_message',expect.objectContaining({p_group_id:OTHER_UUID,p_type:'video'}));

    const channelBackend=makeBackend();
    const channelManager=new HoviyatMessagesManager(channelBackend.client,new HoviyatUsersManager(channelBackend.client),makeDialogs('channel'));
    await channelManager.sendFile({peerId:-42,file:new File(['pdf'],'brief.pdf',{type:'application/pdf'})});
    expect(channelBackend.storageUploads[0].bucket).toBe('channel-media');
    expect(channelBackend.rpc).toHaveBeenCalledWith('post_channel_message',expect.objectContaining({p_channel_id:OTHER_UUID,p_type:'document'}));
  });

  it('rejects unsafe/oversized media before uploading and keeps scheduled media fail-closed',async()=>{
    const {client,rpc,storageUploads}=makeBackend();
    const manager=new HoviyatMessagesManager(client,new HoviyatUsersManager(client),makeDialogs());
    await expect(manager.sendMedia({peerId:42,file:new File(['x'],'bad.bin',{type:'application/octet-stream'})})).rejects.toThrow('HOVIYAT_MEDIA_MIME_NOT_ALLOWED');
    await expect(manager.sendMedia({peerId:42,file:new File(['x'],'later.png',{type:'image/png'}),scheduleDate:Math.floor(Date.now()/1000)+3600})).rejects.toThrow('HOVIYAT_SCHEDULED_MEDIA_NOT_SUPPORTED_YET');
    await expect(manager.sendMedia({peerId:42,file:new File(['x'.repeat(6*1024*1024+1)],'large.png',{type:'image/png'})})).rejects.toThrow('HOVIYAT_MEDIA_FILE_TOO_LARGE');
    expect(storageUploads).toHaveLength(0);
    expect(rpc).not.toHaveBeenCalledWith('send_chat_message',expect.objectContaining({p_type:'image'}));
  });

  it('uploads a file but removes the object when the authorized send RPC rejects',async()=>{
    const {client,rpc,storageUploads,storageRemovals}=makeBackend();
    const originalRpc=rpc.getMockImplementation()!;
    rpc.mockImplementation(async(name:string,args:any)=>{
      if(name==='send_chat_message'&&args.p_type==='image') return {data:null,error:{message:'SEND_MEDIA_DENIED'}};
      return originalRpc(name,args);
    });
    const manager=new HoviyatMessagesManager(client,new HoviyatUsersManager(client),makeDialogs());
    await expect(manager.sendMedia({peerId:42,file:new File(['image'],'rollback.png',{type:'image/png'})})).rejects.toThrow('SEND_MEDIA_DENIED');
    expect(storageUploads).toHaveLength(1);
    expect(storageRemovals).toEqual([{bucket:'chat-media',paths:[storageUploads[0].path]}]);
  });

  it('queues scheduled text in Supabase without sending it immediately',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatMessagesManager(client,new HoviyatUsersManager(client),makeDialogs());
    await manager.sendText({
      peerId:42,text:'Send later',scheduleDate:Math.floor(Date.now()/1000)+3600
    });
    expect(rpc).toHaveBeenCalledWith('hoviyat_schedule_message',expect.objectContaining({
      p_peer_id:42,p_body:'Send later',p_reply_to:null
    }));
    expect(rpc).not.toHaveBeenCalledWith('send_chat_message',expect.anything());
  });

  it('lists, cancels and sends scheduled messages using server-side IDs',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatMessagesManager(client,new HoviyatUsersManager(client),makeDialogs());
    const items=await manager.getScheduledMessages(42);
    expect(items).toEqual([8000000000000001]);
    expect(manager.getScheduledMessageByPeer(42,8000000000000001)?.message).toBe('Later');
    await manager.deleteScheduledMessages(42,[8000000000000001]);
    expect(rpc).toHaveBeenCalledWith('hoviyat_cancel_scheduled_messages',{p_ids:['scheduled-uuid-1']});
    await manager.getScheduledMessages(42);
    await manager.sendScheduledMessages(42,[8000000000000001]);
    expect(rpc).toHaveBeenCalledWith('hoviyat_send_scheduled_messages_now',{p_ids:['scheduled-uuid-1']});
  });

  it('loads persisted read cursors and keeps inbox/outbox markers separate',async()=>{
    const markers={read_inbox_max_id:95,read_outbox_max_id:80};
    const {client,rpc}=makeBackend(markers);
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.getHistory({peerId:42,limit:20});
    expect(rpc).toHaveBeenCalledWith('hoviyat_get_chat_read_markers',{p_peer_id:42});
    expect(manager.getInboxReadMaxId(42)).toBe(95);
    // The top cached message is outgoing, so the unread-divider cursor collapses to zero.
    expect(manager.getReadMaxIdIfUnread(42)).toBe(0);
  });

  it('marks an incoming native message unread when it is above the inbox cursor',()=>{
    const {client}=makeBackend({read_inbox_max_id:90,read_outbox_max_id:80});
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    (manager as any).readMarkersByPeer.set(42,{readInboxMaxId:90,readOutboxMaxId:80});
    const row:any={
      id:MESSAGE_UUID,chat_id:'chat-uuid-1',sender_id:OTHER_UUID,type:'text',body:'Incoming',
      media_url:null,duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:00:00.000Z',
      reply_to:null,edited_at:null
    };
    const message=(manager as any).toMessage(42,100,MESSAGE_UUID,row,42,SELF_UUID);
    expect(message.pFlags.unread).toBe(true);
    expect(message.pFlags.out).toBeUndefined();
  });

  it('loads private message history using the stable message identity RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const result=await manager.getHistory({peerId:42,limit:20});

    expect(result.history).toEqual([100]);
    expect(manager.getMessageByPeer(42,100)?.message).toBe('Supabase message');
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_messages_v2',{
      p_peer_id:42,p_limit:20,p_before:null
    });
    expect(rpc).toHaveBeenCalledWith('resolve_hoviyat_message_ids',{
      p_peer_id:42,p_message_ids:[MESSAGE_UUID]
    });
  });

  it('forwards a loaded text message through the permission-aware HOVIYAT RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-202
      ? {kind:'group' as const,entityUuid:OTHER_UUID}
      : peerId===42?{kind:'user' as const,entityUuid:OTHER_UUID}:undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:42,limit:20});
    await manager.forwardMessages({peerId:-202,fromPeerId:42,mids:[100]});
    expect(rpc).toHaveBeenCalledWith('hoviyat_forward_messages',{
      p_from_peer_id:42,p_to_peer_id:-202,p_message_ids:[MESSAGE_UUID]
    });
  });

  it('decodes original sender provenance into a native Web K forwarded-message header',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const row:any={
      id:MESSAGE_UUID,chat_id:'chat-uuid-1',sender_id:SELF_UUID,type:'text',body:'Forwarded text',
      media_url:null,duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:00:00.000Z',
      reply_to:null,edited_at:null,forwarded_from_peer_id:42,
      forwarded_from_message_id:CHANNEL_POST_UUID,forwarded_from_sender_id:OTHER_UUID,
      forwarded_from_sender_name:'Original Sender',forwarded_at:'2026-12-25T09:00:00.000Z'
    };
    (manager as any).readMarkersByPeer.set(42,{readInboxMaxId:0,readOutboxMaxId:0});
    const message=(manager as any).toMessage(42,101,MESSAGE_UUID,row,17,SELF_UUID,undefined,42);
    expect(message.fwd_from).toMatchObject({
      _: 'messageFwdHeader',
      from_id:{_:'peerUser',user_id:42},
      from_name:'Original Sender',
      date:Math.floor(Date.parse('2026-12-25T09:00:00.000Z')/1000)
    });
  });

  it('forwards a loaded text message through the permission-aware HOVIYAT RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-202
      ? {kind:'group' as const,entityUuid:OTHER_UUID}
      : peerId===42?{kind:'user' as const,entityUuid:OTHER_UUID}:undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:42,limit:20});
    await manager.forwardMessages({peerId:-202,fromPeerId:42,mids:[100]});
    expect(rpc).toHaveBeenCalledWith('hoviyat_forward_messages',{
      p_from_peer_id:42,p_to_peer_id:-202,p_message_ids:[MESSAGE_UUID]
    });
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_messages_v2',{
      p_peer_id:-202,p_limit:20,p_before:null
    });
  });

  it('decodes forwarded original-sender metadata into the native Web K header',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const row:any={
      id:MESSAGE_UUID,chat_id:'chat-uuid-1',sender_id:SELF_UUID,type:'text',body:'Forwarded text',
      media_url:null,duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:00:00.000Z',
      reply_to:null,edited_at:null,forwarded_from_peer_id:42,
      forwarded_from_message_id:CHANNEL_POST_UUID,forwarded_from_sender_id:OTHER_UUID,
      forwarded_from_sender_name:'Original Sender',forwarded_at:'2026-12-25T09:00:00.000Z'
    };
    (manager as any).readMarkersByPeer.set(42,{readInboxMaxId:0,readOutboxMaxId:0});
    const message=(manager as any).toMessage(42,101,MESSAGE_UUID,row,17,SELF_UUID,undefined,42);
    expect(message.fwd_from).toMatchObject({
      _:'messageFwdHeader',from_id:{_:'peerUser',user_id:42},
      from_name:'Original Sender',date:Math.floor(Date.parse('2026-12-25T09:00:00.000Z')/1000)
    });
  });

  it('saves and toggles an emoji reaction through the Supabase chat RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.getHistory({peerId:42,limit:20});
    const message=manager.getMessageByPeer(42,100)!;

    const reactions=await manager.sendReaction({
      message,
      reaction:{_:'reactionEmoji',emoticon:'👍'}
    });

    expect(rpc).toHaveBeenCalledWith('toggle_chat_reaction',{
      p_chat_id:'chat-uuid-1',p_message_id:MESSAGE_UUID,p_emoji:'👍'
    });
    expect(reactions.results).toEqual([{
      _:'reactionCount',count:1,reaction:{_:'reactionEmoji',emoticon:'👍'},chosen_order:0
    }]);
    expect(message.reactions.results[0].count).toBe(1);
  });

  it('saves an emoji reaction through the Supabase group RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'group' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:-42,limit:20});
    const message=manager.getMessageByPeer(-42,100)!;

    const reactions=await manager.sendReaction({message,reaction:{_:'reactionEmoji',emoticon:'🔥'}});

    expect(rpc).toHaveBeenCalledWith('toggle_group_reaction',{
      p_group_id:OTHER_UUID,p_message_id:CHANNEL_POST_UUID,p_emoji:'🔥'
    });
    expect(reactions.results[0].reaction.emoticon).toBe('🔥');
  });

  it('saves an emoji reaction through the Supabase channel RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'channel' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:-42,limit:20});
    const message=manager.getMessageByPeer(-42,100)!;

    const reactions=await manager.sendReaction({message,reaction:{_:'reactionEmoji',emoticon:'❤️'}});

    expect(rpc).toHaveBeenCalledWith('toggle_channel_reaction',{
      p_channel_id:OTHER_UUID,p_post_id:CHANNEL_POST_UUID,p_emoji:'❤️'
    });
    expect(reactions.results[0].reaction.emoticon).toBe('❤️');
  });

  it('sends text through the server-authorized HOVIYAT chat RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.sendText({peerId:42,text:'Hello Hoviyat'});

    expect(rpc).toHaveBeenCalledWith('send_chat_message',{
      p_chat_id:'chat-uuid-1',p_type:'text',p_body:'Hello Hoviyat',
      p_media_url:null,p_duration:null,p_waveform:[],p_reply_to:null
    });
  });

  it('shows persistent HOVIYAT login events in the branded system conversation',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===SERVICE_PEER_ID
      ? {kind:'system' as const,entityUuid:'hoviyat-system'}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    const result=await manager.getHistory({peerId:SERVICE_PEER_ID,limit:20});

    expect(result.history).toEqual([777]);
    expect(manager.getMessageByPeer(SERVICE_PEER_ID,777)?.message).toBe('نشست جدید ثبت شد.');
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_system_messages',{p_limit:20,p_before:null});
    await manager.readHistory({peerId:SERVICE_PEER_ID});
    expect(rpc).toHaveBeenCalledWith('mark_hoviyat_system_messages_read');
  });

  it('loads channel post history through the channel-aware Supabase RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'channel' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    const result=await manager.getHistory({peerId:-42,limit:20});

    expect(result.history).toEqual([100]);
    expect(manager.getMessageByPeer(-42,100)?.message).toBe('Channel post');
    expect((manager.getMessageByPeer(-42,100)?.peer_id as any)?._).toBe('peerChannel');
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_messages_v2',{p_peer_id:-42,p_limit:20,p_before:null});
    expect(rpc).toHaveBeenCalledWith('resolve_hoviyat_message_ids',{p_peer_id:-42,p_message_ids:[CHANNEL_POST_UUID]});
  });

  it('publishes channel text using the channel-admin RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'channel' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.sendText({peerId:-42,text:'Hoviyat channel post'});

    expect(rpc).toHaveBeenCalledWith('post_channel_message',{
      p_channel_id:OTHER_UUID,p_type:'text',p_body:'Hoviyat channel post',p_media_url:null
    });
  });

  it('decodes an encrypted HOVIYAT Star Gift service row into the native Web K messageService contract',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const action:any={
      _:'messageActionStarGift',
      pFlags:{},
      gift:{
        _:'starGift',
        pFlags:{},
        id:'1000000001',
        sticker:{_:'documentEmpty',id:0},
        stars:'75',
        convert_stars:'60',
        title:'هدیه هویت',
        hoviyat_gift_key:'gift_test',
        hoviyat_emoji:'🎁',
        hoviyat_animation_asset:'Gift3'
      },
      message:{_:'textWithEntities',text:'برای تو',entities:[]}
    };
    const row:any={
      id:'00000000-0000-4000-8000-000000000303',
      chat_id:'chat-uuid-1',
      sender_id:SELF_UUID,
      type:'service',
      body:JSON.stringify({action}),
      media_url:null,
      duration:null,
      waveform:[],
      reactions:{},
      created_at:'2026-12-27T00:00:00.000Z',
      reply_to:null
    };
    const decoded=(manager as any).toMessage(
      42,303,row.id,row,17,SELF_UUID
    );

    expect(decoded._).toBe('messageService');
    expect(decoded.action._).toBe('messageActionStarGift');
    expect(decoded.action.gift.hoviyat_gift_key).toBe('gift_test');
    expect(decoded.action.message.text).toBe('برای تو');
    expect(decoded.pFlags.out).toBe(true);
  });

  it('decodes a HOVIYAT Premium Gift as the native messageActionGiftPremium service contract',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const action:any={
      _:'messageActionGiftPremium',
      currency:'XTR',
      amount:'650',
      days:90,
      message:{_:'textWithEntities',text:'هدیه پرمیوم هویت',entities:[]}
    };
    const row:any={
      id:'00000000-0000-4000-8000-000000000404',
      chat_id:'chat-uuid-1',
      sender_id:OTHER_UUID,
      type:'service',
      body:JSON.stringify({action}),
      media_url:null,
      duration:null,
      waveform:[],
      reactions:{},
      created_at:'2026-12-27T00:00:00.000Z',
      reply_to:null
    };
    const decoded=(manager as any).toMessage(
      42,404,row.id,row,42,SELF_UUID
    );

    expect(decoded._).toBe('messageService');
    expect(decoded.action._).toBe('messageActionGiftPremium');
    expect(decoded.action.currency).toBe('XTR');
    expect(decoded.action.days).toBe(90);
    expect(decoded.pFlags.out).toBeUndefined();
  });

});
