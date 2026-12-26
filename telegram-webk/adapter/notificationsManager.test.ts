import {beforeEach,describe,expect,it,vi} from 'vitest';

const backend=vi.hoisted(()=>({
  state:{notifySettings:{} as Record<string,any>},
  dispatch:vi.fn(async(method:string,args:unknown[])=>{
    if(method==='pushToState'&&args[0]==='notifySettings') backend.state.notifySettings=args[1] as any;
  })
}));
vi.mock('./stateStore',()=>({
  readHoviyatState:()=>({notifySettings:backend.state.notifySettings}),
  dispatchHoviyatStateManager:backend.dispatch
}));
import {HoviyatNotificationsManager} from './notificationsManager';

describe('HOVIYAT notifications preferences',()=>{
  let manager:HoviyatNotificationsManager;
  beforeEach(()=>{
    backend.state.notifySettings={};
    backend.dispatch.mockClear();
    manager=new HoviyatNotificationsManager({isBroadcast:(id:number)=>id===-9});
  });

  it('uses the account-specific defaults until settings are changed',async()=>{
    expect(manager.isMuted(manager.getNotifySettings({_:'inputNotifyUsers'}))).toBe(false);
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(false);
    await expect(manager.isPeerSoundOff({peerId:42})).resolves.toBe(false);
  });

  it('stores per-peer mute and applies it only to that peer',async()=>{
    await manager.editNotifySettings({_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:42}},{
      mute_until:Math.floor(Date.now()/1000)+3600
    });
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(true);
    expect(manager.isPeerLocalMuted({peerId:77})).toBe(false);
    expect(backend.state.notifySettings.notifyPeer['42'].mute_until).toBeGreaterThan(0);
  });

  it('uses the matching global peer-type default when no peer override exists',async()=>{
    await manager.editNotifySettings({_:'inputNotifyBroadcasts'},{silent:true});
    expect(manager.isPeerLocalMuted({peerId:-9})).toBe(true);
    expect(manager.isPeerLocalMuted({peerId:-7})).toBe(false);
  });

  it('persists sound-off state and can restore the default sound',async()=>{
    await manager.setPeerSoundOff({peerId:42},true);
    expect(await manager.isPeerSoundOff({peerId:42})).toBe(true);
    await manager.setPeerSoundOff({peerId:42},false);
    expect(await manager.isPeerSoundOff({peerId:42})).toBe(false);
  });

  it('supports independent forum-topic mute settings',async()=>{
    await manager.editNotifySettings({
      _:'inputNotifyForumTopic',
      peer:{_:'inputPeerChannel',channel_id:9},
      top_msg_id:100
    },{mute_until:Math.floor(Date.now()/1000)+1800});
    expect(backend.state.notifySettings.notifyForumTopic['-9_100'].mute_until).toBeGreaterThan(0);
    expect(manager.isPeerLocalMuted({peerId:-9,threadId:100})).toBe(true);
  });

  it('rejects unknown notification target formats rather than guessing',async()=>{
    await expect(manager.editNotifySettings({_:'unknownNotifyPeer'},{})).rejects.toThrow('HOVIYAT_UNSUPPORTED_NOTIFY_TARGET');
  });
});
