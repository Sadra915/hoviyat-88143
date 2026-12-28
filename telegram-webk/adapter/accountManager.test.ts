import {describe,expect,it,vi} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatAccountManager} from './accountManager';

const SESSION='00000000-0000-4000-8000-000000000201';

function makeClient(){
  const rpc=vi.fn(async(name:string,args:any)=>{
    if(name==='sync_hoviyat_device_session') return {data:SESSION,error:null};
    if(name==='get_my_hoviyat_device_sessions') return {data:[
      {
        id:SESSION,auth_session_id:SESSION,device_id:'qa-device-201',device_label:'HOVIYAT · Android',
        user_agent:'Android 16',platform:'Android',system_version:'16',app_version:'HOVIYAT',
        created_at:'2026-01-01T00:00:00Z',last_active_at:'2026-01-02T00:00:00Z',
        revoked_at:null,call_requests_disabled:false,encrypted_requests_disabled:false,
        confirmed:true,is_current:true
      },
      {
        id:'00000000-0000-4000-8000-000000000202',auth_session_id:'auth-202',device_id:'qa-device-202',
        device_label:'HOVIYAT · Windows',user_agent:'Windows 11',platform:'Windows',
        system_version:'11',app_version:'HOVIYAT Desktop',
        created_at:'2026-01-03T00:00:00Z',last_active_at:'2026-01-04T00:00:00Z',
        revoked_at:null,call_requests_disabled:false,encrypted_requests_disabled:false,
        confirmed:false,is_current:false
      }
    ],error:null};
    if(name==='get_hoviyat_device_session_preferences') return {data:[{authorization_ttl_days:30,account_ttl_days:0}],error:null};
    if(name==='set_hoviyat_authorization_ttl') return {data:args.p_days,error:null};
    return {data:true,error:null};
  });
  const auth={signOut:vi.fn(async()=>({error:null}))};
  const client:any={rpc,auth};
  return {client:client as SupabaseClient,rpc,auth};
}

describe('HOVIYAT account security manager',()=>{
  it('maps Supabase sessions to the Web K authorization model',async()=>{
    const {client,rpc}=makeClient();
    const manager=new HoviyatAccountManager(client);
    vi.stubGlobal('localStorage',{getItem:()=> 'qa-device-201',setItem:vi.fn()});
    vi.stubGlobal('navigator',{userAgent:'Mozilla/5.0 (Linux; Android 16)'});
    const result=await manager.getAuthorizations();
    expect(result._).toBe('account.authorizations');
    expect(result.authorization_ttl_days).toBe(30);
    expect(result.authorizations[0].pFlags.current).toBe(true);
    expect(result.authorizations[0].platform).toBe('Android');
    expect(rpc).toHaveBeenCalledWith('sync_hoviyat_device_session',expect.objectContaining({
      p_device_id:'qa-device-201',p_platform:'Android'
    }));
    vi.unstubAllGlobals();
  });

  it('maps unconfirmed HOVIYAT device sessions into the native confirmation prompt model',async()=>{
    const {client,rpc}=makeClient();
    const manager=new HoviyatAccountManager(client);
    vi.stubGlobal('localStorage',{getItem:()=> 'qa-device-201',setItem:vi.fn()});
    vi.stubGlobal('navigator',{userAgent:'Mozilla/5.0 (Linux; Android 16)'});

    const pending=await manager.getUnconfirmedAuthorizations();

    expect(pending).toEqual([{
      hash:'00000000-0000-4000-8000-000000000202',
      date:Math.floor(Date.parse('2026-01-03T00:00:00Z')/1000),
      device:'HOVIYAT · Windows, Windows',
      location:''
    }]);
    expect(rpc).toHaveBeenCalledWith('get_my_hoviyat_device_sessions');
    vi.unstubAllGlobals();
  });

  it('updates authorization TTL only within the server limit',async()=>{
    const {client,rpc}=makeClient();
    const manager=new HoviyatAccountManager(client);
    await expect(manager.setAuthorizationTTL(366)).rejects.toThrow('HOVIYAT_INVALID_AUTHORIZATION_TTL');
    await manager.setAuthorizationTTL(30);
    expect(rpc).toHaveBeenCalledWith('set_hoviyat_authorization_ttl',{p_days:30});
  });

  it('does not pretend automatic account deletion is available',async()=>{
    const {client}=makeClient();
    const manager=new HoviyatAccountManager(client);
    await expect(manager.setAccountTTL(30)).rejects.toThrow('Automatic account deletion is not enabled');
    await expect(manager.getPasskeys()).rejects.toThrow('HOVIYAT_PASSKEY_BACKEND_UNAVAILABLE');
  });
});
