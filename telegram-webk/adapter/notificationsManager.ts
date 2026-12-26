import type {PeerNotifySettings} from '@layer';
import {dispatchHoviyatStateManager,readHoviyatState} from './stateStore';

type NotifyBucket='notifyPeer'|'notifyForumTopic'|'notifyUsers'|'notifyChats'|'notifyBroadcasts'|'notifyCommunity';
type PeerOptions={peerId:number;threadId?:number};

const DEFAULT_SETTINGS:PeerNotifySettings={
  _:'peerNotifySettings',
  mute_until:0,
  show_previews:true,
  silent:false
};

function clone<T>(value:T):T {
  return structuredClone(value);
}

export class HoviyatNotificationsManager {
  constructor(
    private readonly dialogs:{isBroadcast(peerId:number):boolean}
  ) {}

  private state():Record<string,any> {
    return (readHoviyatState() as any).notifySettings||{};
  }

  private keyForPeer(peerId:number,threadId?:number):string {
    const id=Number(peerId);
    if(!Number.isSafeInteger(id)||id===0) throw new Error('HOVIYAT_INVALID_NOTIFY_PEER');
    return threadId?String(id)+'_'+String(Number(threadId)):String(id);
  }

  private inputKey(peer:any):{bucket:NotifyBucket;key:string} {
    if(!peer||typeof peer!=='object') throw new Error('HOVIYAT_INVALID_NOTIFY_TARGET');
    if(peer._==='inputNotifyUsers') return {bucket:'notifyUsers',key:'notifyUsers'};
    if(peer._==='inputNotifyChats') return {bucket:'notifyChats',key:'notifyChats'};
    if(peer._==='inputNotifyBroadcasts') return {bucket:'notifyBroadcasts',key:'notifyBroadcasts'};
    if(peer._==='inputNotifyCommunity') {
      const id=Number(peer.community?.channel_id??peer.community_id);
      if(!Number.isSafeInteger(id)||id<=0) throw new Error('HOVIYAT_INVALID_NOTIFY_TARGET');
      return {bucket:'notifyCommunity',key:String(id)};
    }
    if(peer._==='inputNotifyPeer'||peer._==='inputNotifyForumTopic') {
      const input=peer.peer||{};
      let peerId:number|undefined;
      if(input._==='inputPeerUser'||input._==='peerUser') peerId=Number(input.user_id);
      else if(input._==='inputPeerChat'||input._==='peerChat') peerId=-Number(input.chat_id);
      else if(input._==='inputPeerChannel'||input._==='peerChannel') peerId=-Number(input.channel_id);
      else if(Number.isSafeInteger(Number(input.peerId))) peerId=Number(input.peerId);
      if(!peerId||!Number.isSafeInteger(peerId)) throw new Error('HOVIYAT_INVALID_NOTIFY_TARGET');
      const threadId=peer._==='inputNotifyForumTopic'?Number(peer.top_msg_id):undefined;
      return {
        bucket:peer._==='inputNotifyForumTopic'?'notifyForumTopic':'notifyPeer',
        key:this.keyForPeer(peerId,threadId)
      };
    }
    throw new Error('HOVIYAT_UNSUPPORTED_NOTIFY_TARGET:'+String(peer._));
  }

  private async persist(next:Record<string,any>):Promise<void> {
    await dispatchHoviyatStateManager('pushToState',['notifySettings',next]);
  }

  getNotifySettings(peer:any):PeerNotifySettings {
    const {bucket,key}=this.inputKey(peer);
    const value=this.state()[bucket];
    if(bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts') {
      return clone(value||DEFAULT_SETTINGS);
    }
    return clone(value?.[key]||DEFAULT_SETTINGS);
  }

  async getNotifyPeerTypeSettings():Promise<PeerNotifySettings[]> {
    const s=this.state();
    return [
      clone(s.notifyUsers||DEFAULT_SETTINGS),
      clone(s.notifyChats||DEFAULT_SETTINGS),
      clone(s.notifyBroadcasts||DEFAULT_SETTINGS)
    ];
  }

  isMuted(settings:PeerNotifySettings):boolean {
    const muteUntil=Number(settings?.mute_until||0);
    return Boolean(settings?.silent)||(muteUntil>Math.floor(Date.now()/1000));
  }

  private peerTypeBucket(peerId:number):NotifyBucket {
    return peerId>0?'notifyUsers':this.dialogs.isBroadcast(peerId)?'notifyBroadcasts':'notifyChats';
  }

  private localSettings({peerId,threadId}:PeerOptions,respectType=true):PeerNotifySettings {
    const id=Number(peerId);
    const state=this.state();
    const settings:PeerNotifySettings={_: 'peerNotifySettings'};
    if(threadId) Object.assign(settings,state.notifyForumTopic?.[this.keyForPeer(id,threadId)]||{});
    if(!threadId||(!('mute_until'in settings)&&!('silent'in settings)&&!('other_sound'in settings))) {
      Object.assign(settings,state.notifyPeer?.[this.keyForPeer(id)]||{});
    }
    if(respectType) {
      const typeBucket=this.peerTypeBucket(id);
      const fallback=state[typeBucket];
      if(fallback&&typeof fallback==='object') {
        for(const [key,value] of Object.entries(fallback)) {
          if((settings as any)[key]===undefined) (settings as any)[key]=value;
        }
      }
    }
    return settings;
  }

  isPeerLocalMuted(options:PeerOptions):boolean {
    return this.isMuted(this.localSettings(options,true));
  }

  isPeerLocalSoundOff(options:PeerOptions):boolean {
    const local=options.threadId?this.localSettings(options,false):this.localSettings(options,true);
    const sound=(local as any).other_sound||(local as any).sound;
    return sound?._==='notificationSoundNone'||sound==='none';
  }

  async isPeerSoundOff(options:PeerOptions):Promise<boolean> {
    return this.isPeerLocalSoundOff(options);
  }

  async editNotifySettings(peer:any,updates:Record<string,any>):Promise<PeerNotifySettings> {
    const {bucket,key}=this.inputKey(peer);
    const current=this.state();
    const next=clone(current);
    const existing=bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts'
      ? (next[bucket]||DEFAULT_SETTINGS)
      : ((next[bucket]||{})[key]||DEFAULT_SETTINGS);
    const merged:any={...existing};
    for(const [field,value] of Object.entries(updates||{})) {
      if(field==='sound') merged.other_sound=value;
      else if(field==='stories_sound') merged.stories_other_sound=value;
      else merged[field]=value;
    }
    merged._='peerNotifySettings';
    if(bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts') next[bucket]=merged;
    else {
      next[bucket]={...(next[bucket]||{}),[key]:merged};
    }
    await this.persist(next);
    return clone(merged);
  }

  async setPeerSoundOff(options:PeerOptions,off:boolean):Promise<PeerNotifySettings> {
    const peerId=Number(options.peerId);
    const peer=peerId>0
      ? {_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:peerId}}
      : this.dialogs.isBroadcast(peerId)
        ? {_:'inputNotifyPeer',peer:{_:'inputPeerChannel',channel_id:Math.abs(peerId)}}
        : {_:'inputNotifyPeer',peer:{_:'inputPeerChat',chat_id:Math.abs(peerId)}};
    return this.editNotifySettings(peer,{
      sound:{_:'notificationSound'+(off?'None':'Default')}
    });
  }
}
