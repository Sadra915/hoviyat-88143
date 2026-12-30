import {describe,expect,it,vi} from 'vitest';
import {HoviyatProfileManager} from './profileManager';

const USER_PROFILE={
  peer_id:42,
  entity_uuid:'00000000-0000-4000-8000-000000000042',
  username:'test_user',
  display_name:'Test User',
  photo_url:'https://cdn.example.test/avatar.webp',
  bio:'HOVIYAT profile bio',
  verified:true,
  online:true,
  last_seen_at:'2026-01-02T03:04:05.000Z',
  is_contact:true,
  is_self:false,
  created_at:'2026-01-02T03:04:05.000Z',
  common_chats_count:3
};

function makeBackend(profile:any=USER_PROFILE) {
  const calls:any[]=[];
  const rpc=vi.fn(async(name:string,args:any)=>{
    calls.push([name,args]);
    if(name==='get_hoviyat_user_profile_full') return {data:profile,error:null};
    return {data:null,error:{message:'Unexpected RPC: '+name}};
  });
  const from=vi.fn();
  const supabase:any={rpc,from};
  const users:any={
    getHoviyatUserUuid:vi.fn(async(id:number)=>'uuid-'+id),
    getSelf:vi.fn(async()=>({_:'user',id:17,pFlags:{self:true}})),
    getApiUsers:vi.fn(async()=>[]),
    getUser:vi.fn(async()=>undefined)
  };
  const dialogs:any={
    getConversationInfo:vi.fn((peerId:number)=>peerId===-101?{
      kind:'channel',entityUuid:'00000000-0000-4000-8000-000000000101'
    }:peerId===-202?{
      kind:'group',entityUuid:'00000000-0000-4000-8000-000000000202'
    }:undefined)
  };
  const chats:any={hasRights:vi.fn(()=>true)};
  const invites:any={};
  return {
    manager:new HoviyatProfileManager(supabase,dialogs,users,chats,invites),
    supabase,rpc,from,users,dialogs,calls
  };
}

describe('HOVIYAT native profile manager bridge',()=>{
  it('loads a Telegram-Web-K userFull object through one privacy-aware Supabase RPC',async()=>{
    const {manager,rpc,from}=makeBackend();
    const profile=await manager.getProfileByPeerId(42);

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_user_profile_full',{p_peer_id:42});
    expect(from).not.toHaveBeenCalled();
    expect(profile).toMatchObject({
      _: 'userFull',
      id:42,
      about:'HOVIYAT profile bio',
      common_chats_count:3,
      pFlags:{blocked:undefined},
      settings:{_:'peerSettings',pFlags:{}},
      notify_settings:{_:'peerNotifySettings',pFlags:{}},
      hoviyat_profile:{
        username:'test_user',
        display_name:'Test User',
        photo_url:'https://cdn.example.test/avatar.webp',
        verified:true,
        created_at:'2026-01-02T03:04:05.000Z',
        online:true,
        last_seen_at:'2026-01-02T03:04:05.000Z',
        is_contact:true,
        is_self:false
      }
    });
  });

  it('supports the upstream getProfile method through the same privacy-aware HOVIYAT RPC',async()=>{
    const {manager,rpc}=makeBackend();
    const profile=await manager.getProfile(42);

    expect(profile._).toBe('userFull');
    expect(profile.id).toBe(42);
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_user_profile_full',{p_peer_id:42});
  });

  it('parses Web K native PeerId strings for user and chat profiles',async()=>{
    const userBackend=makeBackend();
    const userProfile=await userBackend.manager.getProfileByPeerId('u42');
    expect(userProfile._).toBe('userFull');
    expect(userProfile.id).toBe(42);
    expect(userBackend.rpc).toHaveBeenCalledWith('get_hoviyat_user_profile_full',{p_peer_id:42});

    const chatBackend=makeBackend();
    const load=vi.spyOn(chatBackend.manager,'getChatFull').mockResolvedValue({_:'chatFull',id:202});
    await expect(chatBackend.manager.getProfileByPeerId('c202')).resolves.toEqual({_:'chatFull',id:202});
    expect(load).toHaveBeenCalledWith(202,false);
  });

  it('accepts native PeerUser objects and preserves the server-calculated self profile shape',async()=>{
    const selfProfile={...USER_PROFILE,peer_id:17,entity_uuid:'00000000-0000-4000-8000-000000000017',is_self:true,is_contact:false,common_chats_count:0};
    const {manager,rpc}=makeBackend(selfProfile);
    const profile=await manager.getProfileByPeerId({_:'peerUser',user_id:17});

    expect(rpc).toHaveBeenCalledWith('get_hoviyat_user_profile_full',{p_peer_id:17});
    expect(profile._).toBe('userFull');
    expect(profile.id).toBe(17);
    expect(profile.common_chats_count).toBe(0);
    expect(profile.hoviyat_profile.is_self).toBe(true);
  });

  it('resolves Web K inputPeerSelf to the authenticated HOVIYAT account peer id',async()=>{
    const selfProfile={...USER_PROFILE,peer_id:17,entity_uuid:'00000000-0000-4000-8000-000000000017',is_self:true,is_contact:false,common_chats_count:0};
    const {manager,rpc,users}=makeBackend(selfProfile);
    const profile=await manager.getProfileByPeerId({_:'inputPeerSelf'});

    expect(users.getSelf).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_user_profile_full',{p_peer_id:17});
    expect(profile.id).toBe(17);
    expect(profile.hoviyat_profile.is_self).toBe(true);
  });

  it('preserves the sign of a native chat PeerId wrapper',async()=>{
    const {manager}=makeBackend();
    const load=vi.spyOn(manager,'getChatFull').mockResolvedValue({_:'channelFull',id:202});
    await expect(manager.getProfileByPeerId({
      isUser:()=>false,
      isAnyChat:()=>true,
      toChatId:()=>202,
      toPeerId:()=>-202
    })).resolves.toEqual({_:'channelFull',id:202});
    expect(load).toHaveBeenCalledWith(202,false);
  });

  it('delegates group and channel full profiles to the membership-checked chat profile path',async()=>{
    const {manager}=makeBackend();
    const load=vi.spyOn(manager,'getChatFull').mockResolvedValue({_:'channelFull',id:101});

    await expect(manager.getProfileByPeerId(-101)).resolves.toEqual({_:'channelFull',id:101});
    expect(load).toHaveBeenCalledWith(101,false);

    await expect(manager.getProfileByPeerId({toPeerId:()=>-202})).resolves.toEqual({_:'channelFull',id:101});
    expect(load).toHaveBeenLastCalledWith(202,false);
  });

  it('does not fabricate a full profile when the server denies or hides profile access',async()=>{
    const {manager,rpc}=makeBackend(null);
    await expect(manager.getProfileByPeerId(42)).rejects.toThrow('HOVIYAT_PROFILE_NOT_AVAILABLE');
    rpc.mockRejectedValueOnce({message:'PROFILE_READ_DENIED'});
    await expect(manager.getProfileByPeerId(43)).rejects.toMatchObject({message:'PROFILE_READ_DENIED'});
  });

  it('retries one transient browser fetch failure before returning the full profile',async()=>{
    const {manager,rpc}=makeBackend();
    rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const profile=await manager.getProfileByPeerId(42);
    expect(profile._).toBe('userFull');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('reports a stable profile network error after the retry is exhausted',async()=>{
    const {manager,rpc}=makeBackend();
    rpc.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(manager.getProfileByPeerId(42)).rejects.toThrow('HOVIYAT_PROFILE_NETWORK_UNAVAILABLE');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('caches a full profile and refreshes it only when override is true',async()=>{
    const {manager,rpc}=makeBackend();
    const first=await manager.getProfileByPeerId(42);
    expect(manager.getCachedProfileByPeerId(42)).toBe(first);
    await expect(manager.getProfileByPeerId(42)).resolves.toBe(first);
    expect(rpc).toHaveBeenCalledTimes(1);

    const refreshed=await manager.getProfileByPeerId(42,true);
    expect(refreshed).not.toBe(first);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('returns undefined for a missing cached profile rather than fetching it',()=>{
    const {manager}=makeBackend();
    expect(manager.getCachedProfileByPeerId(42)).toBeUndefined();
  });

  it('treats Telegram Web K NULL_PEER_ID zero as no peer and never queries a user profile',async()=>{
    const {manager,rpc}=makeBackend();

    await expect(manager.getProfileByPeerId(0)).resolves.toBeUndefined();
    await expect(manager.getProfileByPeerId('0')).resolves.toBeUndefined();
    await expect(manager.getProfileByPeerId({toPeerId:()=>0})).resolves.toBeUndefined();

    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects malformed peer ids rather than returning an unrelated profile',async()=>{
    const {manager,rpc}=makeBackend();
    await expect(manager.getProfileByPeerId('not-a-peer')).rejects.toThrow('HOVIYAT_INVALID_PROFILE_PEER');
    await expect(manager.getProfileByPeerId(Number.NaN)).rejects.toThrow('HOVIYAT_INVALID_PROFILE_PEER:number:NaN:nan');
    expect(rpc).not.toHaveBeenCalled();
  });
});
