import {describe,expect,it,vi} from 'vitest';
import {HoviyatProfileManager} from './profileManager';

const SELF_UUID='00000000-0000-4000-8000-000000000001';
const USER_UUID='00000000-0000-4000-8000-000000000042';

function makeBackend() {
  const calls:any[]=[];
  const from=vi.fn((table:string)=>{
    const query:any={};
    query.select=vi.fn((...args:any[])=>{calls.push([table,'select',...args]);return query;});
    query.eq=vi.fn((...args:any[])=>{calls.push([table,'eq',...args]);return query;});
    query.maybeSingle=vi.fn(async()=>{
      calls.push([table,'maybeSingle']);
      if(table==='profiles') return {data:{
        bio:'HOVIYAT profile bio',photo_url:'https://cdn.example.test/avatar.webp',
        verified:true,display_name:'Test User',username:'test_user',
        created_at:'2026-01-02T03:04:05.000Z'
      },error:null};
      return {data:null,error:null};
    });
    query.contains=vi.fn(async(column:string,value:any[])=>{
      calls.push([table,'contains',column,value]);
      return {data:null,count:table==='groups'?2:1,error:null};
    });
    return query;
  });
  const supabase:any={from,rpc:vi.fn()};
  const users:any={
    getUser:vi.fn(async(id:number)=>id===42?{
      _:'user',id:42,first_name:'Test User',username:'test_user',
      pFlags:{verified:true},hoviyat_bio:'cached bio'
    }:undefined),
    getApiUsers:vi.fn(async()=>[]),
    getHoviyatUserUuid:vi.fn(async(id:number)=>id===17?SELF_UUID:USER_UUID),
    getSelf:vi.fn(async()=>({_:'user',id:17,pFlags:{self:true}})),
    isBlocked:vi.fn(()=>false)
  };
  const dialogs:any={
    getConversationInfo:vi.fn((peerId:number)=>peerId===-101?{
      kind:'channel',entityUuid:'00000000-0000-4000-8000-000000000101'
    }:undefined)
  };
  const chats:any={hasRights:vi.fn(()=>true)};
  const invites:any={};
  return {manager:new HoviyatProfileManager(supabase,dialogs,users,chats,invites),supabase,users,dialogs,from,calls};
}

describe('HOVIYAT native profile manager bridge',()=>{
  it('loads a user full-profile object from the authenticated Supabase profile and common-chat data',async()=>{
    const {manager,from,calls,users}=makeBackend();
    const profile=await manager.getProfileByPeerId(42);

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
        created_at:'2026-01-02T03:04:05.000Z'
      }
    });
    expect(from).toHaveBeenCalledWith('profiles');
    expect(calls).toContainEqual(['profiles','eq','id',USER_UUID]);
    expect(calls).toContainEqual(['groups','contains','members',[SELF_UUID,USER_UUID]]);
    expect(calls).toContainEqual(['channels','contains','subscribers',[SELF_UUID,USER_UUID]]);
    expect(users.getHoviyatUserUuid).toHaveBeenCalledWith(42);
    expect(users.getHoviyatUserUuid).toHaveBeenCalledWith(17);
  });

  it('loads own profile without querying common chats',async()=>{
    const {manager,calls,users}=makeBackend();
    const profile=await manager.getProfileByPeerId({_: 'peerUser',user_id:17});

    expect(profile._).toBe('userFull');
    expect(profile.id).toBe(17);
    expect(profile.common_chats_count).toBe(0);
    expect(calls.some(([table])=>table==='groups'||table==='channels')).toBe(false);
    expect(users.getHoviyatUserUuid).toHaveBeenCalledWith(17);
  });

  it('delegates group and channel full profiles to the membership-checked chat profile path',async()=>{
    const {manager}=makeBackend();
    const load=vi.spyOn(manager,'getChatFull').mockResolvedValue({_:'channelFull',id:101});

    await expect(manager.getProfileByPeerId(-101)).resolves.toEqual({_:'channelFull',id:101});
    expect(load).toHaveBeenCalledWith(101,false);

    await expect(manager.getProfileByPeerId({
      toPeerId:()=>-202
    })).resolves.toEqual({_:'channelFull',id:101});
    expect(load).toHaveBeenLastCalledWith(202,false);
  });

  it('does not fabricate a full profile when Supabase profile access is denied',async()=>{
    const {manager,from}=makeBackend();
    from.mockImplementation((table:string)=>{
      const query:any={
        select:vi.fn(()=>query),
        eq:vi.fn(()=>query),
        maybeSingle:vi.fn(async()=>({data:null,error:{message:'PROFILE_READ_DENIED'}})),
        contains:vi.fn(async()=>({data:null,count:0,error:null}))
      };
      return query;
    });
    await expect(manager.getProfileByPeerId(42)).rejects.toMatchObject({message:'PROFILE_READ_DENIED'});
  });

  it('rejects invalid peer ids rather than returning an unrelated profile',async()=>{
    const {manager}=makeBackend();
    await expect(manager.getProfileByPeerId(0)).rejects.toThrow('HOVIYAT_INVALID_PROFILE_PEER');
    await expect(manager.getProfileByPeerId('not-a-peer')).rejects.toThrow('HOVIYAT_INVALID_PROFILE_PEER');
  });
});
