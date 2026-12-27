import {describe,expect,it,vi} from 'vitest';
import {HoviyatChatsManager} from './chatsManager';

const GROUP_UUID='00000000-0000-4000-8000-000000000101';
const CHANNEL_UUID='00000000-0000-4000-8000-000000000202';

function makeBackend() {
  const rpc=vi.fn(async(name:string,args:any)=>({data:{ok:true,name,args},error:null}));
  const supabase:any={rpc};
  const chats:Record<number,any>={
    [-101]:{_:'channel',id:101,username:'public_channel',pFlags:{broadcast:true}},
    [-202]:{_:'chat',id:202,title:'Discussion group',pFlags:{}}
  };
  const dialogs:any={
    getConversationInfo:vi.fn((peerId:number)=>{
      if(peerId===-101) return {kind:'channel',entityUuid:CHANNEL_UUID};
      if(peerId===-202) return {kind:'group',entityUuid:GROUP_UUID};
      return undefined;
    }),
    refreshFromSupabase:vi.fn(async()=>undefined),
    getChat:vi.fn((peerId:number)=>chats[peerId]),
    getAllDialogs:vi.fn(()=>[
      {_:'dialog',peerId:-202},
      {_:'dialog',peerId:-101},
      {_:'dialog',peerId:-303}
    ]),
    isDialogMember:vi.fn((peerId:number)=>peerId===-202||peerId===-101),
    hasRights:vi.fn(()=>true),
    isChannel:vi.fn((peerId:number)=>peerId===-101),
    isBroadcast:vi.fn((peerId:number)=>peerId===-101),
    isForum:vi.fn(()=>false),
    isMegagroup:vi.fn(()=>false),
    isInChat:vi.fn(()=>true),
  };
  return {supabase,rpc,dialogs};
}

describe('HOVIYAT native group/channel management adapter',()=>{
  it('persists group and channel settings through the authorization RPC and refreshes the native dialogs',async()=>{
    const {supabase,rpc,dialogs}=makeBackend();
    const manager=new HoviyatChatsManager(supabase,dialogs,{} as any);

    await manager.editTitle(-101,'HOVIYAT Channel');
    await manager.toggleSlowMode(-202,30);

    expect(rpc).toHaveBeenNthCalledWith(1,'hoviyat_update_chat_settings',{
      p_chat_type:'channel',p_chat_id:CHANNEL_UUID,p_settings:{title:'HOVIYAT Channel'}
    });
    expect(rpc).toHaveBeenNthCalledWith(2,'hoviyat_update_chat_settings',{
      p_chat_type:'group',p_chat_id:GROUP_UUID,p_settings:{slow_mode_seconds:30}
    });
    expect(dialogs.refreshFromSupabase).toHaveBeenCalledTimes(2);
  });

  it('returns the actual user objects added by group/channel member invitation',async()=>{
    const {supabase,rpc,dialogs}=makeBackend();
    const targetUuid='00000000-0000-4000-8000-000000000303';
    const users:any={
      getHoviyatUserUuid:vi.fn(async()=>targetUuid),
      getApiUsers:vi.fn(async(ids:number[])=>ids.map(id=>({id,first_name:'Added'})))
    };
    (rpc as any).mockImplementation(async(name:string,args:any):Promise<any>=>{
      if(name==='hoviyat_add_chat_members') return {data:{ok:true,added_user_ids:[targetUuid],added_count:1},error:null};
      if(name==='resolve_hoviyat_peer_ids') return {data:[{entity_uuid:targetUuid,peer_id:303}],error:null};
      return {data:{ok:true,name,args},error:null};
    });
    const manager=new HoviyatChatsManager(supabase,dialogs,users);
    const added=await manager.inviteToChannel(-101,[55]);
    expect(rpc).toHaveBeenCalledWith('hoviyat_add_chat_members',{
      p_chat_type:'channel',p_chat_id:CHANNEL_UUID,p_user_ids:[targetUuid]
    });
    expect(rpc).toHaveBeenCalledWith('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',p_entity_ids:[targetUuid]
    });
    expect(users.getApiUsers).toHaveBeenCalledWith([303]);
    expect(added).toEqual([{id:303,first_name:'Added'}]);
  });

  it('sets and unlinks the existing channel-to-discussion-group relationship',async()=>{
    const {supabase,rpc,dialogs}=makeBackend();
    const manager=new HoviyatChatsManager(supabase,dialogs,{} as any);

    await manager.setDiscussionGroup(-101,-202);
    await manager.setDiscussionGroup(-202,undefined);

    expect(rpc).toHaveBeenNthCalledWith(1,'hoviyat_set_discussion_group',{
      p_chat_type:'channel',p_chat_id:CHANNEL_UUID,p_linked_id:GROUP_UUID
    });
    expect(rpc).toHaveBeenNthCalledWith(2,'hoviyat_set_discussion_group',{
      p_chat_type:'group',p_chat_id:GROUP_UUID,p_linked_id:null
    });
    expect(dialogs.refreshFromSupabase).toHaveBeenCalledTimes(2);
  });

  it('persists the Do Not Restrict Boosters threshold using the dedicated server RPC',async()=>{
    const {supabase,rpc,dialogs}=makeBackend();
    const manager=new HoviyatChatsManager(supabase,dialogs,{} as any);

    await manager.setBoostsToUnblockRestrictions(-101,12);

    expect(rpc).toHaveBeenCalledWith('hoviyat_set_chat_boost_restriction_threshold',{
      p_chat_type:'channel',p_chat_id:CHANNEL_UUID,p_boosts:12
    });
    expect(dialogs.refreshFromSupabase).toHaveBeenCalledTimes(1);
  });

  it('lists only existing member discussion groups with change-info rights',()=>{
    const {supabase,dialogs}=makeBackend();
    const manager=new HoviyatChatsManager(supabase,dialogs,{} as any);

    const groups=manager.getGroupsForDiscussion();

    expect(groups.map((chat:any)=>chat.title)).toEqual(['Discussion group']);
    expect(dialogs.hasRights).toHaveBeenCalledWith(202,'change_info');
  });

  it('resolves public channel state from its persisted username',()=>{
    const {supabase,dialogs}=makeBackend();
    const manager=new HoviyatChatsManager(supabase,dialogs,{} as any);
    expect(manager.isPublic(-101)).toBe(true);
    expect(manager.isPublic(-202)).toBe(false);
  });

  it('lifts default send restrictions only when the current user has enough active boosts',()=>{
    const {supabase,dialogs}=makeBackend();
    const manager=new HoviyatChatsManager(supabase,dialogs,{} as any);
    const chat=dialogs.getChat(-202);
    chat.boosts_unrestrict=3;
    chat.boosts_applied=2;
    chat.hoviyat_restricted_actions=[];
    expect(manager.canBoostsLiftRestriction(-202,'send_messages')).toBe(true);
    expect(manager.isRestrictionLiftedByBoosts(-202,'send_messages')).toBe(false);
    chat.boosts_applied=3;
    expect(manager.isRestrictionLiftedByBoosts(-202,'send_messages')).toBe(true);
    chat.hoviyat_restricted_actions=['send_messages'];
    expect(manager.canBoostsLiftRestriction(-202,'send_messages')).toBe(false);
  });

  it('does not silently accept unsupported guard-bot automation',async()=>{
    const {supabase,dialogs}=makeBackend();
    const manager=new HoviyatChatsManager(supabase,dialogs,{} as any);
    await expect(manager.toggleJoinRequest(-101,true,{guardBotId:42})).rejects.toThrow('HOVIYAT_GUARD_BOT_AUTOMATION_NOT_AVAILABLE');
  });
});
