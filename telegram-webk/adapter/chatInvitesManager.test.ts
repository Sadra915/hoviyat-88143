import {describe,expect,it,vi} from 'vitest';
import {HoviyatChatInvitesManager} from './chatInvitesManager';

const GROUP_UUID='00000000-0000-4000-8000-000000000101';
const USER_UUID='00000000-0000-4000-8000-000000000202';

function makeBackend() {
  const rpc=vi.fn(async(name:string,args:any)=>{
    switch(name) {
      case 'hoviyat_list_chat_join_requests':
        return {data:[
          {id:'request-pending',user_id:USER_UUID,invite_id:'invite-1',display_name:'Pending User',username:'pending',created_at:'2026-12-27T12:00:00Z',status:'pending'},
          {id:'request-approved',user_id:USER_UUID,invite_id:'invite-1',display_name:'Approved User',username:'approved',created_at:'2026-12-26T12:00:00Z',status:'approved'}
        ],error:null};
      case 'hoviyat_list_chat_invite_links':
        return {data:[{id:'invite-1',link:'ir.hoviyat.app://join/'+'a'.repeat(48),revoked_at:null}],error:null};
      case 'resolve_hoviyat_peer_ids':
        return {data:(args.p_entity_ids||[]).map((id:string)=>({entity_uuid:id,peer_id:id===GROUP_UUID?202:42})),error:null};
      case 'hoviyat_submit_chat_join_request':
        return {data:{status:'joined',chat_type:'group',chat_id:GROUP_UUID},error:null};
      case 'hoviyat_preview_chat_invite':
        return {data:{chat:{_:'chat',id:GROUP_UUID,title:'Test group',about:'About',members_count:12,is_public:true},link:'ir.hoviyat.app://join/'+'a'.repeat(48),request_needed:true},error:null};
      case 'hoviyat_create_chat_invite_link':
        return {data:{id:'invite-1',link:'ir.hoviyat.app://join/'+'b'.repeat(48),title:'Share',created_at:'2026-12-27T13:00:00Z',expires_at:null,usage_limit:20,usage_count:0,request_needed:false,revoked_at:null},error:null};
      default:
        return {data:null,error:{message:'Unexpected RPC: '+name}};
    }
  });
  const dialogs:any={
    getConversationInfo:vi.fn((peerId:number)=>peerId===-101
      ? {kind:'channel',entityUuid:GROUP_UUID}
      : peerId===-202?{kind:'group',entityUuid:GROUP_UUID}:undefined),
    refreshFromSupabase:vi.fn(async()=>undefined),
    saveApiChat:vi.fn()
  };
  const users:any={
    getSelf:vi.fn(async()=>({id:42})),
    getUserId:vi.fn(async(value:any)=>typeof value==='number'?value:Number(value)),
    getHoviyatUserUuid:vi.fn(async()=>USER_UUID),
    getApiUsers:vi.fn(async(ids:number[])=>ids.map(id=>({id,first_name:'Test User'})))
  };
  return {client:{rpc} as any,rpc,dialogs,users};
}

describe('HOVIYAT invite links and membership requests adapter',()=>{
  it('creates a persistent invite link through the secured RPC',async()=>{
    const {client,rpc,dialogs,users}=makeBackend();
    const manager=new HoviyatChatInvitesManager(client,dialogs,users);
    const invite:any=await manager.exportChatInvite({chatId:-202,title:'Share',usageLimit:20});

    expect(rpc).toHaveBeenCalledWith('hoviyat_create_chat_invite_link',{
      p_chat_type:'group',p_chat_id:GROUP_UUID,p_title:'Share',
      p_expires_at:null,p_usage_limit:20,p_request_needed:false
    });
    expect(invite._).toBe('chatInviteExported');
    expect(invite.link).toContain('/join/');
    expect(invite.usage_limit).toBe(20);
  });

  it('returns only pending requesters for the native requested=true importer query',async()=>{
    const {client,rpc,dialogs,users}=makeBackend();
    const manager=new HoviyatChatInvitesManager(client,dialogs,users);
    const page:any=await manager.getChatInviteImporters({chatId:-202,requested:true,limit:10});

    expect(rpc).toHaveBeenCalledWith('hoviyat_list_chat_join_requests',{
      p_chat_type:'group',p_chat_id:GROUP_UUID
    });
    expect(page.count).toBe(1);
    expect(page.importers).toHaveLength(1);
    expect(page.importers[0].pFlags.requested).toBe(true);
    expect(page.users).toHaveLength(1);
  });

  it('returns a native chatInvite preview with a resolved peer id',async()=>{
    const {client,rpc,dialogs,users}=makeBackend();
    const manager=new HoviyatChatInvitesManager(client,dialogs,users);
    const invite:any=await manager.checkChatInvite('a'.repeat(48));

    expect(rpc).toHaveBeenCalledWith('hoviyat_preview_chat_invite',{p_token:'a'.repeat(48)});
    expect(invite._).toBe('chatInvitePeek');
    expect(invite.chat._).toBe('chat');
    expect(invite.chat.id).toBe(202);
    expect(dialogs.saveApiChat).toHaveBeenCalledWith(expect.objectContaining({hoviyat_entity_uuid:GROUP_UUID}));
    expect(invite.pFlags.request_needed).toBe(true);
  });

  it('joins immediately and returns the resolved native peer id',async()=>{
    const {client,rpc,dialogs,users}=makeBackend();
    const manager=new HoviyatChatInvitesManager(client,dialogs,users);
    const peerId=await manager.importChatInvite('a'.repeat(48));

    expect(peerId).toBe(-202);
    expect(rpc).toHaveBeenCalledWith('hoviyat_submit_chat_join_request',{p_token:'a'.repeat(48)});
    expect(dialogs.refreshFromSupabase).toHaveBeenCalledOnce();
  });

  it('does not silently support paid subscription invites',async()=>{
    const {client,dialogs,users}=makeBackend();
    const manager=new HoviyatChatInvitesManager(client,dialogs,users);
    await expect(manager.exportChatInvite({chatId:-101,stars:500})).rejects.toThrow('HOVIYAT_PAID_SUBSCRIPTION_INVITES_NOT_AVAILABLE');
  });
});
