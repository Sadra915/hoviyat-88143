import {describe,expect,it,vi} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatUsersManager} from '../hoviyat/usersManager';
import {HoviyatMessagesManager} from '../hoviyat/messagesManager';
import {SERVICE_PEER_ID} from '@appManagers/constants';

const SELF_UUID='00000000-0000-4000-8000-000000000001';
const OTHER_UUID='00000000-0000-4000-8000-000000000002';
const MESSAGE_UUID='00000000-0000-4000-8000-000000000101';
const CHANNEL_POST_UUID='00000000-0000-4000-8000-000000000202';

function makeBackend() {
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
      case 'get_hoviyat_messages':
        return {data:[{
          id:args.p_peer_id<0?CHANNEL_POST_UUID:MESSAGE_UUID,sender_id:SELF_UUID,type:'text',body:args.p_peer_id<0?'Channel post':'Supabase message',
          media_url:null,duration:null,waveform:[],reactions:{},
          created_at:'2026-12-25T10:00:00.000Z',reply_to:null,edited_at:null
        }],error:null};
      case 'resolve_hoviyat_message_ids':
        return {data:(args.p_message_ids as string[]).map((id:string)=>({
          message_id:sentMessage?101:100,message_uuid:id,message_type:'chat'
        })),error:null};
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
        return {data:{id:CHANNEL_POST_UUID,sender_id:SELF_UUID,type:'text',body:args.p_body,media_url:null,reactions:{},created_at:'2026-12-25T10:02:00.000Z',edited_at:null},error:null};
      case 'send_chat_message':
        sentMessage=true;
        return {data:{
          id:MESSAGE_UUID,sender_id:SELF_UUID,type:'text',body:args.p_body,
          media_url:null,duration:null,waveform:[],reactions:{},
          created_at:'2026-12-25T10:01:00.000Z',reply_to:args.p_reply_to||null
        },error:null};
      case 'mark_chat_read':
      case 'mark_group_read':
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
      maybeSingle:vi.fn(async()=>table==='hoviyat_webk_state'
        ? {data:{value:['🫠','👍']},error:null}
        : table==='chats'||table==='groups'
          ? {data:{last_read:{[SELF_UUID]:'2026-12-25T10:00:00.000Z'}},error:null}
          : {data:null,error:null}),
      upsert:vi.fn(async()=>({data:null,error:null}))
    };
    return chain;
  });

  const upload=vi.fn(async(_path:string,_file:Blob,_options:any):Promise<any>=>({data:{path:'chat-uuid-1/'+SELF_UUID+'/file.png'},error:null}));
  const createSignedUrls=vi.fn(async(paths:string[]):Promise<any>=>({
    data:paths.map((path:string):any=>({path,signedUrl:'https://signed.hoviyat.invalid/'+encodeURIComponent(path),error:null})),
    error:null
  }));
  const remove=vi.fn(async(_paths:string[]):Promise<any>=>({data:[],error:null}));
  const storageFrom=vi.fn(()=>({upload,createSignedUrls,remove}));
  const client:any={
    auth:{getUser:vi.fn(async()=>({data:{user:{id:SELF_UUID}},error:null}))},
    rpc,from,channel,
    storage:{from:storageFrom}
  };
  return {client:client as SupabaseClient,rpc,from,channel,realtimeHandlers,upload,createSignedUrls,remove,storageFrom};
}

function makeDialogs() {
  return {
    fillConversations:vi.fn(async()=>undefined),
    getDialogOnly:vi.fn(()=>undefined),
    getConversationInfo:vi.fn((peerId:number)=>peerId===42
      ? {kind:'user' as const,entityUuid:OTHER_UUID}
      : undefined)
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
    expect(realtimeHandlers).toHaveLength(1);
    expect(realtimeHandlers[0].filter).toMatchObject({
      event:'*',schema:'public',table:'chat_messages',filter:'chat_id=eq.chat-uuid-1'
    });
  });

  it('loads private message history using the stable message identity RPC',async()=>{
    const {client,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const result=await manager.getHistory({peerId:42,limit:20});

    expect(result.history).toEqual([100]);
    expect(manager.getMessageByPeer(42,100)?.message).toBe('Supabase message');
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_messages',{
      p_peer_id:42,p_limit:20,p_before:null
    });
    expect(rpc).toHaveBeenCalledWith('resolve_hoviyat_message_ids',{
      p_peer_id:42,p_message_ids:[MESSAGE_UUID]
    });
  });

  it('resolves private inbox read max id from the existing chats.last_read marker',async()=>{
    const {client,from}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.getHistory({peerId:42,limit:20});

    expect(from).toHaveBeenCalledWith('chats');
    expect(manager.getInboxReadMaxId(42)).toBe(100);
    expect(manager.getReadMaxIdIfUnread(42)).toBe(100);
  });

  it('persists and restores group read max markers on the existing groups row',async()=>{
    const {client,from,rpc}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const dialogs={...makeDialogs(),getConversationInfo:vi.fn((peerId:number)=>peerId===-42
      ? {kind:'group' as const,entityUuid:OTHER_UUID}
      : undefined)};
    const manager=new HoviyatMessagesManager(client,users,dialogs as any);
    await manager.getHistory({peerId:-42,limit:20});

    expect(from).toHaveBeenCalledWith('groups');
    expect(manager.getInboxReadMaxId(-42)).toBe(100);
    await manager.readHistory({peerId:-42});
    expect(rpc).toHaveBeenCalledWith('mark_group_read',{p_group_id:OTHER_UUID});
    expect(manager.getInboxReadMaxId(-42)).toBe(100);
  });

  it('exposes all original bundled emoji as locally rendered HOVIYAT reactions',()=>{
    const {client}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const all=manager.getAvailableReactions();

    expect(all.length).toBe(3783);
    const meltingFace=manager.getReactionCached('🫠');
    expect(meltingFace.reaction).toBe('🫠');
    expect(meltingFace.hoviyatEmojiUrl).toBe('assets/img/emoji/1fae0.png');
    expect(meltingFace.static_icon.hoviyatEmojiUrl).toBe(meltingFace.hoviyatEmojiUrl);
    expect(meltingFace.center_icon).toBeUndefined();
  });

  it('loads the signed-in user recent reaction list from the existing HOVIYAT state table',async()=>{
    const {client,from}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const recent=await manager.getRecentReactions();

    expect(from).toHaveBeenCalledWith('hoviyat_webk_state');
    expect(recent.map((item:any)=>item.emoticon)).toEqual(['🫠','👍']);
  });

  it('saves and toggles an emoji reaction through the Supabase chat RPC',async()=>{
    const {client,rpc,from}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.getHistory({peerId:42,limit:20});
    const message=manager.getMessageByPeer(42,100)!;

    const reactions=await manager.sendReaction({
      message,
      reaction:{_:'reactionEmoji',emoticon:'🫠'}
    });

    expect(rpc).toHaveBeenCalledWith('toggle_chat_reaction',{
      p_chat_id:'chat-uuid-1',p_message_id:MESSAGE_UUID,p_emoji:'🫠'
    });
    expect(reactions.results).toEqual([{
      _:'reactionCount',count:1,reaction:{_:'reactionEmoji',emoticon:'🫠'},chosen_order:0
    }]);
    expect(from).toHaveBeenCalledWith('hoviyat_webk_state');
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

  it('uploads image bytes to the private chat-media bucket and posts the committed media row',async()=>{
    const {client,rpc,upload,storageFrom}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    const file=new File(['real-image-bytes'],'photo.png',{type:'image/png'});
    await manager.sendFile({peerId:42,file,caption:'تصویر'});

    expect(storageFrom).toHaveBeenCalledWith('chat-media');
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0]).toMatch(new RegExp('^chat-uuid-1/'+SELF_UUID+'/'));
    expect(rpc).toHaveBeenCalledWith('send_chat_message',expect.objectContaining({
      p_chat_id:'chat-uuid-1',p_type:'image',p_body:'تصویر',
      p_media_url:expect.stringMatching(/^storage:\/\/chat-media\/chat-uuid-1\//)
    }));
  });

  it('signs private chat media and exposes the signed URL to the original message renderer',async()=>{
    const {client,rpc,createSignedUrls}=makeBackend();
    const base=rpc.getMockImplementation()!;
    const objectPath='chat-uuid-1/'+SELF_UUID+'/media.png';
    rpc.mockImplementation(async(name:string,args:any)=>{
      if(name==='get_hoviyat_messages') {
        return {data:[{
          id:MESSAGE_UUID,sender_id:SELF_UUID,type:'image',body:'',media_url:'storage://chat-media/'+objectPath,
          duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:00:00.000Z',reply_to:null,edited_at:null
        }],error:null};
      }
      return base(name,args);
    });
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.getHistory({peerId:42,limit:20});
    const message=manager.getMessageByPeer(42,100)!;

    expect(createSignedUrls).toHaveBeenCalledWith([objectPath],3600);
    expect((message.media as any).hoviyat_media_url).toBe('https://signed.hoviyat.invalid/'+encodeURIComponent(objectPath));
    expect((message.media as any).hoviyat_media_type).toBe('image');
    expect((message as any).hoviyat_media_storage_path).toBe('storage://chat-media/'+objectPath);
  });

  it('keeps already-uploaded legacy HOVIYAT media readable without renaming storage objects',async()=>{
    const {client,rpc,createSignedUrls}=makeBackend();
    const base=rpc.getMockImplementation()!;
    const objectPath='chat-uuid-1_'+SELF_UUID+'/legacy-sticker.webp';
    rpc.mockImplementation(async(name:string,args:any)=>{
      if(name==='get_hoviyat_messages') {
        return {data:[{
          id:MESSAGE_UUID,sender_id:SELF_UUID,type:'image',body:null,media_url:'storage://chat-media/'+objectPath,
          duration:null,waveform:[],reactions:{},created_at:'2026-12-25T10:00:00.000Z',reply_to:null,edited_at:null
        }],error:null};
      }
      return base(name,args);
    });
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await manager.getHistory({peerId:42,limit:20});
    const message=manager.getMessageByPeer(42,100)!;

    expect(createSignedUrls).toHaveBeenCalledWith([objectPath],3600);
    expect((message.media as any).hoviyat_media_url).toBe('https://signed.hoviyat.invalid/'+encodeURIComponent(objectPath));
    expect((message as any).hoviyat_media_storage_path).toBe('storage://chat-media/'+objectPath);
  });

  it('fails closed when the UI passes a remote document instead of owned media bytes',async()=>{
    const {client,upload}=makeBackend();
    const users=new HoviyatUsersManager(client);
    const manager=new HoviyatMessagesManager(client,users,makeDialogs());
    await expect(manager.sendFile({peerId:42,file:{id:'telegram-document-id',type:'sticker'}}))
      .rejects.toThrow('HOVIYAT_MEDIA_BYTES_REQUIRED');
    expect(upload).not.toHaveBeenCalled();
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
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_messages',{p_peer_id:-42,p_limit:20,p_before:null});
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
