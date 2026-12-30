import {beforeEach,describe,expect,it,vi} from 'vitest';

const mocks=vi.hoisted(()=>({
  rows:[] as any[],
  rpc:vi.fn(),
  calls:[] as any[],
  callback:vi.fn(),
  onError:vi.fn(),
  removeChannel:vi.fn(async()=>undefined)
}));

vi.mock('./supabaseClient',()=>({
  hoviyatSupabase:{
    rpc:mocks.rpc,
    from:(table:string)=>{
      mocks.calls.push(['from',table]);
      const chain:any={};
      chain.select=(...args:any[])=>{mocks.calls.push(['select',...args]);return chain;};
      chain.eq=(...args:any[])=>{mocks.calls.push(['eq',...args]);return chain;};
      chain.order=(...args:any[])=>{mocks.calls.push(['order',...args]);return chain;};
      chain.limit=async(...args:any[]):Promise<{data:any[];error:null}>=>{mocks.calls.push(['limit',...args]);return {data:mocks.rows,error:null};};
      return chain;
    },
    channel:(name:string)=>{
      mocks.calls.push(['channel',name]);
      const channel:any={};
      channel.on=(...args:any[])=>{mocks.calls.push(['on',...args.slice(0,2)]);return channel;};
      channel.subscribe=()=>{mocks.calls.push(['subscribe']);return channel;};
      return channel;
    },
    removeChannel:mocks.removeChannel,
    auth:{onAuthStateChange:():{data:{subscription:{unsubscribe:()=>void}}}=>({data:{subscription:{unsubscribe:():void=>undefined}}})}
  }
}));

import {
  findSecretChatPeer,
  newestFirstSecretMessagesToChronological,
  watchSecretMessages
} from './secretChatManager';

describe('HOVIYAT Secret Chat contact addressing',()=>{
  beforeEach(()=>mocks.rpc.mockReset());

  it('resolves a HOVIYAT username with or without the leading @',async()=>{
    const publicKey={kty:'EC',crv:'P-256',x:'test-x',y:'test-y',ext:true};
    mocks.rpc.mockResolvedValue({
      data:{peer_id:'00000000-0000-4000-8000-000000000221',peer_secret_pubkey:publicKey,peer_username:'sadra',peer_display_name:'Sadra'},
      error:null
    });
    await expect(findSecretChatPeer('@sadra')).resolves.toEqual({
      id:'00000000-0000-4000-8000-000000000221',
      username:'sadra',
      displayName:'Sadra',
      publicKey
    });
    expect(mocks.rpc).toHaveBeenCalledWith('get_secret_chat_peer_identity_by_username',{p_username:'sadra'});
  });

  it('rejects a phone number before any identity lookup; Secret Chat is addressed by HOVIYAT username',async()=>{
    await expect(findSecretChatPeer('+989121234567')).rejects.toThrow('نام کاربری معتبر نیست.');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe('HOVIYAT Secret Chat history window',()=>{
  beforeEach(()=>{
    mocks.rows=[];
    mocks.rpc.mockReset();
    mocks.calls.length=0;
    mocks.callback.mockReset();
    mocks.onError.mockReset();
    mocks.removeChannel.mockClear();
  });

  it('converts the newest-first database page into chronological UI order',()=>{
    const rows=[
      {id:'newest',created_at:'2026-12-30T12:00:02.000Z'},
      {id:'middle',created_at:'2026-12-30T12:00:01.000Z'},
      {id:'oldest',created_at:'2026-12-30T12:00:00.000Z'}
    ];
    expect(newestFirstSecretMessagesToChronological(rows)).toEqual([...rows].reverse());
    expect(rows[0].id).toBe('newest');
  });

  it('queries the newest 500 rows with a stable timestamp and ID ordering',async()=>{
    const stop=watchSecretMessages(
      '00000000-0000-4000-8000-000000000201',
      new Uint8Array(32),
      mocks.callback,
      mocks.onError
    );

    await vi.waitFor(()=>expect(mocks.callback).toHaveBeenCalledWith([]));
    expect(mocks.calls).toContainEqual(['from','secret_chat_messages']);
    expect(mocks.calls).toContainEqual(['order','created_at',{ascending:false}]);
    expect(mocks.calls).toContainEqual(['order','id',{ascending:false}]);
    expect(mocks.calls).toContainEqual(['limit',500]);
    expect(mocks.onError).not.toHaveBeenCalled();

    stop();
    expect(mocks.removeChannel).toHaveBeenCalledTimes(1);
  });
});
