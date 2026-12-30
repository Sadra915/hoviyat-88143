import {describe,expect,it,vi} from 'vitest';
import {HoviyatSeamlessLoginManager} from './seamlessLoginManager';

function makeAccount(){
  return {
    getAuthorizations:vi.fn(async()=>({
      _: 'account.authorizations',
      authorization_ttl_days:0,
      authorizations:[
        {hash:'session-1',device_model:'HOVIYAT · Android',platform:'Android',pFlags:{current:true}},
        {hash:'session-2',device_model:'HOVIYAT · Browser',platform:'Web',pFlags:{current:false}}
      ]
    })),
    resetAuthorization:vi.fn(async(hash:string|number)=>String(hash)==='session-2'),
    resetAuthorizations:vi.fn(async()=>true)
  } as any;
}

describe('HOVIYAT seamless-login/session adapter',()=>{
  it('lists the signed-in account device sessions in the Web K authorization shape',async()=>{
    const account=makeAccount();
    const manager=new HoviyatSeamlessLoginManager(account);
    const sessions=await manager.getWebAuthorizations();
    expect(account.getAuthorizations).toHaveBeenCalledOnce();
    expect(sessions.map(session=>session.hash)).toEqual(['session-1','session-2']);
    expect(sessions[0].pFlags.current).toBe(true);
  });

  it('revokes one device session through the HOVIYAT account service',async()=>{
    const account=makeAccount();
    const manager=new HoviyatSeamlessLoginManager(account);
    await expect(manager.resetWebAuthorization('session-2')).resolves.toBe(true);
    expect(account.resetAuthorization).toHaveBeenCalledWith('session-2');
  });

  it('revokes other device sessions through the HOVIYAT account service',async()=>{
    const account=makeAccount();
    const manager=new HoviyatSeamlessLoginManager(account);
    await expect(manager.resetWebAuthorizations()).resolves.toBe(true);
    expect(account.resetAuthorizations).toHaveBeenCalledOnce();
  });

  it('does not silently authorize external Telegram-origin URL logins',async()=>{
    const manager=new HoviyatSeamlessLoginManager(makeAccount());
    await expect(manager.requestUrlAuth('https://example.test')).resolves.toEqual({_:'urlAuthResultDefault'});
    await expect(manager.acceptUrlAuth('https://example.test')).resolves.toEqual({_:'urlAuthResultDefault'});
  });
});
