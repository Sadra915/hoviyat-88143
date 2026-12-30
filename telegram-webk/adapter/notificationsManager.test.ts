import {beforeEach,describe,expect,it,vi} from 'vitest';

const backend=vi.hoisted(()=>({
  state:{notifySettings:{} as Record<string,any>},
  dispatch:vi.fn(async(method:string,args:unknown[])=>{
    if(method==='pushToState'&&args[0]==='notifySettings') backend.state.notifySettings=args[1] as any;
  }),
  events:[] as Array<[string,unknown]>
}));
vi.mock('./stateStore',()=>({
  readHoviyatState:()=>({notifySettings:backend.state.notifySettings}),
  dispatchHoviyatStateManager:backend.dispatch
}));
vi.mock('@lib/rootScope',()=>({
  default:{dispatchEvent:(name:string,value:unknown)=>backend.events.push([name,value]),
  dispatchEventSingle:(name:string,value:unknown)=>backend.events.push([name,value])}
}));
import {HoviyatNotificationsManager} from './notificationsManager';

describe('HOVIYAT notifications preferences',()=>{
  let manager:HoviyatNotificationsManager;
  beforeEach(()=>{
    backend.state.notifySettings={};
    backend.dispatch.mockClear();
    backend.events.length=0;
    manager=new HoviyatNotificationsManager(
      {isBroadcast:(id:number)=>id===-9,getChat:(id:number)=>id===-9?{_:'chat',id:9}:undefined},
      {getSelf:async()=>({id:17}),getUser:async(id:number)=>id===42?{id:42,_:'user',pFlags:{}}:undefined,isContact:()=>true}
    );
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

  it('honors respectType=false for explicit peer mute and sound checks',async()=>{
    await manager.editNotifySettings({_:'inputNotifyUsers'},{
      mute_until:Math.floor(Date.now()/1000)+3600,
      other_sound:{_:'notificationSoundNone'}
    });
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(true);
    expect(manager.isPeerLocalMuted({peerId:42,respectType:false})).toBe(false);
    await expect(manager.isPeerSoundOff({peerId:42})).resolves.toBe(true);
    await expect(manager.isPeerSoundOff({peerId:42,respectType:false})).resolves.toBe(false);

    await manager.togglePeerMute({peerId:42});
    expect(manager.isPeerLocalMuted({peerId:42,respectType:false})).toBe(true);
  });

  it('toggles account-persisted mute for a private conversation and can unmute it',async()=>{
    await expect(manager.togglePeerMute({peerId:42,mute:true})).resolves.toMatchObject({
      mute_until:0x7FFFFFFF
    });
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(true);
    expect(backend.state.notifySettings.notifyPeer['42'].mute_until).toBe(0x7FFFFFFF);

    await expect(manager.togglePeerMute({peerId:42,mute:false})).resolves.toMatchObject({mute_until:0});
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(false);
  });

  it('toggles mute state when the UI omits an explicit mute value',async()=>{
    await manager.togglePeerMute({peerId:42});
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(true);
    await manager.togglePeerMute({peerId:42});
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(false);
  });

  it('keeps forum-topic mute separate from the parent conversation',async()=>{
    await manager.togglePeerMute({peerId:-9,threadId:100,mute:true});
    expect(manager.isPeerLocalMuted({peerId:-9,threadId:100})).toBe(true);
    expect(manager.isPeerLocalMuted({peerId:-9})).toBe(false);
    expect(backend.state.notifySettings.notifyForumTopic['-9_100'].mute_until).toBe(0x7FFFFFFF);
  });

  it('rejects a missing peer rather than persisting a mute for an unknown dialog',async()=>{
    await expect(manager.togglePeerMute({peerId:77,mute:true})).rejects.toThrow('HOVIYAT_NOTIFY_PEER_NOT_FOUND');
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

  it('updates Web K notification events after changing peer and global settings',async()=>{
    await manager.editNotifySettings({_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:42}},{
      mute_until:Math.floor(Date.now()/1000)+3600
    });
    expect(backend.events.some(([name])=>name==='notify_settings')).toBe(true);
    expect(backend.events.some(([name])=>name==='notify_exceptions')).toBe(true);
    await manager.editNotifySettings({_:'inputNotifyUsers'},{show_previews:false});
    expect(backend.events.some(([name,value])=>name==='notify_peer_type_settings'&&(value as any).key==='notifyUsers')).toBe(true);
  });

  it('lists only real, non-self peer exceptions with their current mute status',async()=>{
    await manager.editNotifySettings({_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:42}},{
      mute_until:Math.floor(Date.now()/1000)+3600
    });
    await manager.editNotifySettings({_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:17}},{
      mute_until:Math.floor(Date.now()/1000)+3600
    });
    const exceptions=await manager.getNotifyExceptions({_:'inputNotifyUsers'});
    expect(exceptions).toEqual([{peerId:42,muted:true}]);
  });

  it('resets all notification preferences and publishes reset events',async()=>{
    await manager.editNotifySettings({_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:42}},{mute_until:9999999999});
    backend.events.length=0;
    await manager.resetNotifySettings();
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(false);
    expect(backend.state.notifySettings.notifyPeer).toEqual({});
    expect(backend.events.some(([name])=>name==='notify_settings_reset')).toBe(true);
    expect(backend.events.filter(([name])=>name==='notify_exceptions')).toHaveLength(3);
  });

  it('stores and applies per-peer story mute separately from message mute',async()=>{
    await manager.toggleStoriesMute(42,true);
    expect(await manager.isPeerStoriesMuted(42)).toBe(true);
    expect(manager.isPeerLocalMuted({peerId:42})).toBe(false);
    await manager.toggleStoriesMute(42,false);
    expect(await manager.isPeerStoriesMuted(42)).toBe(false);
  });

  it('filters reaction notifications from contacts and exposes only preview preference',async()=>{
    await manager.setReactionsNotifySettings({
      _: 'reactionsNotifySettings',
      messages_notify_from:{_:'reactionNotificationsFromAll'},
      stories_notify_from:{_:'reactionNotificationsFromContacts'},
      show_previews:false
    });
    await expect(manager.getStoryReactionNotifySettings(42)).resolves.toEqual({showPreview:false});
  });
});
