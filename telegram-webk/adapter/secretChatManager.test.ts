import {beforeEach,describe,expect,it,vi} from 'vitest';

const mocks=vi.hoisted(()=>({
  rows:[] as any[],
  calls:[] as any[],
  callback:vi.fn(),
  onError:vi.fn(),
  removeChannel:vi.fn(async()=>undefined)
}));

vi.mock('./supabaseClient',()=>({
  hoviyatSupabase:{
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
  newestFirstSecretMessagesToChronological,
  watchSecretMessages
} from './secretChatManager';

describe('HOVIYAT Secret Chat history window',()=>{
  beforeEach(()=>{
    mocks.rows=[];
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
