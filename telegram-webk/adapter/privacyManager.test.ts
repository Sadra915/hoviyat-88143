import {describe,expect,it,vi} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatPrivacyManager} from './privacyManager';

const UID='00000000-0000-4000-8000-000000000101';

function makeClient(){
  let row:any={
    uid:UID,
    privacy_rules:{},
    global_privacy_settings:{_:'globalPrivacySettings',pFlags:{archive_and_mute_new_noncontact_peers:true}},
    default_auto_delete_period:86400,
    auto_delete_by_peer:{},
    content_settings:{_:'account.contentSettings',pFlags:{}},
    phone_visibility:'contacts',
    message_permission:'contacts',
    call_permission:'contacts',
    story_visibility:'contacts',
    last_seen_visibility:'contacts',
    profile_photo_visibility:'contacts',
    chat_invite_permission:'contacts',
    forward_permission:'everyone'
  };
  const rpc=vi.fn(async(name:string,args:any)=>{
    if(name==='get_hoviyat_history_ttl') return {data:60,error:null};
    if(name==='set_hoviyat_history_ttl') return {data:args.p_period_seconds,error:null};
    return {data:null,error:{message:'Unexpected RPC '+name}};
  });
  const from=vi.fn((table:string)=>{
    const chain:any={
      select:vi.fn(()=>chain),
      eq:vi.fn(()=>chain),
      maybeSingle:vi.fn(async()=>({data:table==='hoviyat_privacy_preferences'?row:null,error:null})),
      upsert:vi.fn(async(value:any)=>{row={...row,...value};return {data:row,error:null};})
    };
    return chain;
  });
  const client:any={
    auth:{getUser:vi.fn(async()=>({data:{user:{id:UID}},error:null}))},
    from,rpc
  };
  return {client:client as SupabaseClient,rpc,from,getRow:()=>row};
}

describe('HOVIYAT privacy and auto-delete manager',()=>{
  it('loads privacy rules from the signed-in account row',async()=>{
    const {client,getRow}=makeClient();
    const manager=new HoviyatPrivacyManager(client);
    expect(await manager.getPrivacy('inputPrivacyKeyPhoneNumber')).toEqual([
      {_:'inputPrivacyValueAllowContacts'}
    ]);
    getRow().privacy_rules.inputPrivacyKeyPhoneNumber=[
      {_:'privacyValueDisallowAll'}
    ];
    expect(await manager.getPrivacy('inputPrivacyKeyPhoneNumber')).toEqual([
      {_:'inputPrivacyValueDisallowAll'}
    ]);
  });

  it('stores TL privacy rules and derives the visibility column',async()=>{
    const {client,from,getRow}=makeClient();
    const manager=new HoviyatPrivacyManager(client);
    await manager.setPrivacy('inputPrivacyKeyPhoneNumber',[
      {_:'inputPrivacyValueAllowContacts'}
    ]);
    expect(getRow().privacy_rules.inputPrivacyKeyPhoneNumber[0]._).toBe('privacyValueAllowContacts');
    expect(getRow().phone_visibility).toBe('contacts');
    expect(from).toHaveBeenCalledWith('hoviyat_privacy_preferences');
  });

  it('loads the forward-attribution privacy default from the persisted permission column',async()=>{
    const {client}=makeClient();
    const manager=new HoviyatPrivacyManager(client);
    await expect(manager.getPrivacy('inputPrivacyKeyForwards')).resolves.toEqual([
      {_:'inputPrivacyValueAllowAll'}
    ]);
  });

  it('persists forward link visibility as everyone, contacts or nobody',async()=>{
    const {client,getRow}=makeClient();
    const manager=new HoviyatPrivacyManager(client);
    await manager.setPrivacy('inputPrivacyKeyForwards',[{_:'inputPrivacyValueDisallowAll'}]);
    expect(getRow().forward_permission).toBe('nobody');
    await manager.setPrivacy('inputPrivacyKeyForwards',[{_:'inputPrivacyValueAllowContacts'}]);
    expect(getRow().forward_permission).toBe('contacts');
    await manager.setPrivacy('inputPrivacyKeyForwards',[{_:'inputPrivacyValueAllowAll'}]);
    expect(getRow().forward_permission).toBe('everyone');
  });

  it('fails closed for unsupported custom exceptions in forward-link privacy',async()=>{
    const {client}=makeClient();
    const manager=new HoviyatPrivacyManager(client);
    await expect(manager.setPrivacy('inputPrivacyKeyForwards',[{
      _:'inputPrivacyValueAllowUsers',users:[42]
    }])).rejects.toThrow('HOVIYAT_FORWARD_PRIVACY_EXCEPTIONS_NOT_SUPPORTED');
  });

  it('persists global privacy settings per Supabase UUID',async()=>{
    const {client,getRow}=makeClient();
    const manager=new HoviyatPrivacyManager(client);
    await manager.setGlobalPrivacySettings({
      _:'globalPrivacySettings',pFlags:{archive_and_mute_new_noncontact_peers:false}
    });
    expect(getRow().global_privacy_settings.pFlags.archive_and_mute_new_noncontact_peers).toBe(false);
  });

  it('routes per-chat auto-delete to the effective server TTL rather than local JSON only',async()=>{
    const {client,rpc}=makeClient();
    const manager=new HoviyatPrivacyManager(client);
    expect(await manager.getAutoDeletePeriodFor(42)).toBe(60);
    await manager.setAutoDeletePeriodFor(42,86400);
    expect(rpc).toHaveBeenCalledWith('set_hoviyat_history_ttl',{
      p_peer_id:42,p_period_seconds:86400
    });
  });

  it('validates unsupported sensitive-content enablement and TTL bounds',async()=>{
    const {client,rpc}=makeClient();
    const manager=new HoviyatPrivacyManager(client);
    await expect(manager.setContentSettings({_:'account.contentSettings',pFlags:{sensitive_enabled:true}}))
      .rejects.toThrow('HOVIYAT_AGE_VERIFICATION_UNAVAILABLE');
    await expect(manager.setDefaultAutoDeletePeriod(40000000)).rejects.toThrow('HOVIYAT_INVALID_AUTO_DELETE_PERIOD');
    expect(rpc).not.toHaveBeenCalled();
  });
});
