import type {PeerNotifySettings} from '@layer';
import {dispatchHoviyatStateManager,readHoviyatState} from './stateStore';
import rootScope from '@lib/rootScope';

type NotifyBucket='notifyPeer'|'notifyForumTopic'|'notifyUsers'|'notifyChats'|'notifyBroadcasts'|'notifyCommunity';
type PeerOptions={peerId:number;threadId?:number;respectType?:boolean};

const DEFAULT_SETTINGS:any={
  _:'peerNotifySettings',
  mute_until:0,
  show_previews:true,
  silent:false
};
const DEFAULT_REACTIONS:any={
  _:'reactionsNotifySettings',
  messages_notify_from:{_:'reactionNotificationsFromAll'},
  stories_notify_from:{_:'reactionNotificationsFromContacts'},
  poll_votes_notify_from:{_:'reactionNotificationsFromAll'},
  sound:{_:'notificationSoundDefault'},
  show_previews:true
};

function clone<T>(value:T):T{return structuredClone(value);}

export class HoviyatNotificationsManager {
  constructor(
    private readonly dialogs:{isBroadcast(peerId:number):boolean;getChat?(peerId:number):any;getAllDialogs?():any[]},
    private readonly users?:{getSelf():Promise<any>;isContact(id:number):Promise<boolean>|boolean;getUser(id:number):Promise<any>|any}
  ) {}

  private state():Record<string,any>{return (readHoviyatState() as any).notifySettings||{};}

  private keyForPeer(peerId:number,threadId?:number):string {
    const id=Number(peerId);
    if(!Number.isSafeInteger(id)||id===0) throw new Error('HOVIYAT_INVALID_NOTIFY_PEER');
    if(threadId!==undefined&&(!Number.isSafeInteger(Number(threadId))||Number(threadId)<=0)) {
      throw new Error('HOVIYAT_INVALID_NOTIFY_TOPIC');
    }
    return threadId!==undefined?String(id)+'_'+String(Number(threadId)):String(id);
  }

  private inputKey(peer:any):{bucket:NotifyBucket;key:string;peerId?:number;threadId?:number} {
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
      return {bucket:peer._==='inputNotifyForumTopic'?'notifyForumTopic':'notifyPeer',key:this.keyForPeer(peerId,threadId),peerId,threadId};
    }
    throw new Error('HOVIYAT_UNSUPPORTED_NOTIFY_TARGET:'+String(peer._));
  }

  private async persist(next:Record<string,any>):Promise<void>{
    await dispatchHoviyatStateManager('pushToState',['notifySettings',next]);
  }

  getNotifySettings(peer:any):PeerNotifySettings {
    const {bucket,key}=this.inputKey(peer);
    const value=this.state()[bucket];
    if(bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts') return clone(value||DEFAULT_SETTINGS);
    return clone(value?.[key]||DEFAULT_SETTINGS);
  }

  async getNotifyPeerTypeSettings():Promise<PeerNotifySettings[]> {
    const s=this.state();
    return [clone(s.notifyUsers||DEFAULT_SETTINGS),clone(s.notifyChats||DEFAULT_SETTINGS),clone(s.notifyBroadcasts||DEFAULT_SETTINGS)];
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
    const settings:any={_:'peerNotifySettings'};
    if(threadId!==undefined) Object.assign(settings,state.notifyForumTopic?.[this.keyForPeer(id,threadId)]||{});
    if(threadId===undefined||(!('mute_until'in settings)&&!('silent'in settings)&&!('other_sound'in settings))) {
      Object.assign(settings,state.notifyPeer?.[this.keyForPeer(id)]||{});
    }
    if(respectType) {
      const fallback=state[this.peerTypeBucket(id)];
      if(fallback&&typeof fallback==='object'){
        for(const [key,value] of Object.entries(fallback)) if(settings[key]===undefined) settings[key]=value;
      }
    }
    return settings as PeerNotifySettings;
  }

  isPeerLocalMuted(options:PeerOptions):boolean{return this.isMuted(this.localSettings(options,options.respectType??true));}
  isPeerLocalSoundOff(options:PeerOptions):boolean {
    const local=this.localSettings(options,options.respectType??(options.threadId===undefined));
    const sound=(local as any).other_sound||(local as any).sound;
    return sound?._==='notificationSoundNone'||sound==='none';
  }
  async isPeerSoundOff(options:PeerOptions):Promise<boolean>{return this.isPeerLocalSoundOff(options);}

  private toPeerUpdate(peer:any):any {
    const {bucket,key}=this.inputKey(peer);
    if(bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts') {
      return {_ : bucket};
    }
    if(bucket==='notifyCommunity') {
      const communityId=Number(peer.community?.channel_id??peer.community_id);
      if(!Number.isSafeInteger(communityId)||communityId<=0) throw new Error('HOVIYAT_INVALID_NOTIFY_COMMUNITY');
      return {_:'notifyCommunity',community_id:communityId};
    }
    const input=peer.peer||{};
    let outputPeer:any;
    if(input._==='inputPeerUser'||input._==='peerUser') outputPeer={_:'peerUser',user_id:Number(input.user_id)};
    else if(input._==='inputPeerChat'||input._==='peerChat') outputPeer={_:'peerChat',chat_id:Number(input.chat_id)};
    else if(input._==='inputPeerChannel'||input._==='peerChannel') outputPeer={_:'peerChannel',channel_id:Number(input.channel_id)};
    else throw new Error('HOVIYAT_INVALID_NOTIFY_PEER');
    if(peer._==='inputNotifyForumTopic') {
      return {_:'notifyForumTopic',peer:outputPeer,top_msg_id:Number(peer.top_msg_id)};
    }
    return {_:'notifyPeer',peer:outputPeer};
  }

  private notifyBucketForPeer(peerId:number):'notifyUsers'|'notifyChats'|'notifyBroadcasts' {
    return peerId>0?'notifyUsers':this.dialogs.isBroadcast(peerId)?'notifyBroadcasts':'notifyChats';
  }

  private async peerExists(peerId:number):Promise<boolean> {
    if(peerId>0) {
      const user=await this.users?.getUser(peerId) as any;
      return !!user && !user.pFlags?.deleted;
    }
    const chat=this.dialogs.getChat?.(peerId) as any;
    return !!chat && chat._!=='chatForbidden' && chat._!=='channelForbidden' && !chat.pFlags?.deactivated;
  }

  private async exceptionsFor(bucket:'notifyUsers'|'notifyChats'|'notifyBroadcasts'):Promise<Array<{peerId:number;muted:boolean}>> {
    const self = await (this.users?.getSelf ? this.users.getSelf().catch((_error: unknown): any => undefined) : Promise.resolve(undefined));
    const selfId=Number(self?.id||0);
    const entries=Object.entries(this.state().notifyPeer||{});
    const result:Array<{peerId:number;muted:boolean}>=[];
    for(const [key,value] of entries) {
      const peerId=Number(key.split('_')[0]);
      const settings=value as PeerNotifySettings;
      if(!Number.isSafeInteger(peerId)||peerId===0||peerId===selfId||key.includes('_')) continue;
      if(this.notifyBucketForPeer(peerId)!==bucket||settings?.mute_until===undefined) continue;
      if(!await this.peerExists(peerId)) continue;
      result.push({peerId,muted:this.isMuted(settings)});
    }
    return result;
  }

  private async dispatchExceptions(bucket:'notifyUsers'|'notifyChats'|'notifyBroadcasts'):Promise<void> {
    const exceptions=await this.exceptionsFor(bucket);
    rootScope.dispatchEventSingle('notify_exceptions',{key:bucket,exceptions});
  }

  private async persistAndDispatch(peer:any,settings:any):Promise<void> {
    const {bucket,key,peerId}=this.inputKey(peer);
    const next=clone(this.state());
    const replacement={...settings,_:'peerNotifySettings'};
    if(bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts') {
      next[bucket]=replacement;
      await this.persist(next);
      rootScope.dispatchEventSingle('notify_peer_type_settings',{key:bucket,settings:clone(replacement)});
    } else {
      next[bucket]={...(next[bucket]||{}),[key]:replacement};
      await this.persist(next);
      rootScope.dispatchEventSingle('notify_settings',{
        _: 'updateNotifySettings',
        peer:this.toPeerUpdate(peer),
        notify_settings:clone(replacement)
      });
      if(peerId!==undefined&&bucket==='notifyPeer') {
        await this.dispatchExceptions(this.notifyBucketForPeer(peerId));
      }
    }
  }

  async editNotifySettings(peer:any,updates:Record<string,any>,local=false):Promise<PeerNotifySettings> {
    const {bucket,key}=this.inputKey(peer);
    const next=clone(this.state());
    const current=bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts'
      ? (next[bucket]||DEFAULT_SETTINGS)
      : ((next[bucket]||{})[key]||{_:'peerNotifySettings'});
    const merged:any={...current};
    for(const [field,value] of Object.entries(updates||{})) {
      if(field==='sound') merged.other_sound=value;
      else if(field==='stories_sound') merged.stories_other_sound=value;
      else if(value===undefined) delete merged[field];
      else merged[field]=value;
    }
    merged._='peerNotifySettings';
    await this.persistAndDispatch(peer,merged);
    return clone(merged);
  }

  async updateNotifySettings(peer:any,settings:any):Promise<void> {
    if(!settings||settings._!=='inputPeerNotifySettings') throw new Error('HOVIYAT_INVALID_NOTIFY_SETTINGS');
    const replacement:any={_:'peerNotifySettings'};
    for(const field of [
      'mute_until','silent','show_previews','stories_muted','mute_stories','stories_hide_sender',
      'ios_sound','android_sound','other_sound','stories_ios_sound','stories_android_sound','stories_other_sound',
      'flags'
    ]) {
      if(settings[field]!==undefined) replacement[field]=settings[field];
    }
    if(settings.sound!==undefined) replacement.other_sound=settings.sound;
    if(settings.stories_sound!==undefined) replacement.stories_other_sound=settings.stories_sound;
    await this.persistAndDispatch(peer,replacement);
  }

  generateLocalNotifySettingsUpdate(peer:any,settings:any):void {
    void this.updateNotifySettings(peer,settings).catch(error=>console.warn('[HOVIYAT] local notification settings update failed:',error));
  }

  async togglePeerMute(options:{peerId:number;mute?:boolean;threadId?:number}):Promise<PeerNotifySettings>{
    const peerId=Number(options?.peerId);
    if(!Number.isSafeInteger(peerId)||peerId===0) throw new Error('HOVIYAT_INVALID_NOTIFY_PEER');
    const threadId=options.threadId===undefined?undefined:Number(options.threadId);
    if(threadId!==undefined&&(!Number.isSafeInteger(threadId)||threadId<=0)) {
      throw new Error('HOVIYAT_INVALID_NOTIFY_TOPIC');
    }
    if(!await this.peerExists(peerId)) throw new Error('HOVIYAT_NOTIFY_PEER_NOT_FOUND');

    const chat=peerId<0?this.dialogs.getChat?.(peerId):undefined;
    if(peerId<0&&!chat) throw new Error('HOVIYAT_NOTIFY_PEER_NOT_FOUND');
    const inputPeer=peerId>0
      ? {_:'inputPeerUser',user_id:peerId}
      : chat?._==='channel'
        ? {_:'inputPeerChannel',channel_id:Math.abs(peerId)}
        : {_:'inputPeerChat',chat_id:Math.abs(peerId)};
    const muted=options.mute===undefined
      ? !this.isPeerLocalMuted({peerId,respectType:false,threadId})
      : Boolean(options.mute);
    const target=threadId===undefined
      ? {_:'inputNotifyPeer',peer:inputPeer}
      : {_:'inputNotifyForumTopic',peer:inputPeer,top_msg_id:threadId};
    return this.editNotifySettings(target,{mute_until:muted?0x7FFFFFFF:0});
  }

  async setPeerSoundOff(options:PeerOptions,off:boolean):Promise<PeerNotifySettings>{
    const peerId=Number(options.peerId);
    const peer=peerId>0
      ? {_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:peerId}}
      : this.dialogs.isBroadcast(peerId)
        ? {_:'inputNotifyPeer',peer:{_:'inputPeerChannel',channel_id:Math.abs(peerId)}}
        : {_:'inputNotifyPeer',peer:{_:'inputPeerChat',chat_id:Math.abs(peerId)}};
    return this.editNotifySettings(peer,{sound:{_:'notificationSound'+(off?'None':'Default')}});
  }

  async getNotifyExceptions(inputKey:any):Promise<Array<{peerId:number;muted:boolean}>> {
    const ctor=typeof inputKey==='string'?inputKey:inputKey?._;
    const bucket=ctor==='inputNotifyUsers'?'notifyUsers':ctor==='inputNotifyChats'?'notifyChats':ctor==='inputNotifyBroadcasts'?'notifyBroadcasts':undefined;
    if(!bucket) throw new Error('HOVIYAT_INVALID_NOTIFY_EXCEPTION_TYPE');
    return await this.exceptionsFor(bucket);
  }

  async resetPeersNotifySettings(peerIds:number[]):Promise<void> {
    const next=clone(this.state());
    for(const idValue of peerIds||[]) {
      const id=Number(idValue);
      if(!Number.isSafeInteger(id)||id===0) continue;
      delete next.notifyPeer?.[String(id)];
      if(next.notifyForumTopic) {
        for(const key of Object.keys(next.notifyForumTopic)) {
          if(key.startsWith(String(id)+'_')) delete next.notifyForumTopic[key];
        }
      }
    }
    await this.persist(next);
    for(const idValue of peerIds||[]) {
      const id=Number(idValue);
      if(!Number.isSafeInteger(id)||id===0) continue;
      const peer=id>0
        ? {_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:id}}
        : this.dialogs.isBroadcast(id)
          ? {_:'inputNotifyPeer',peer:{_:'inputPeerChannel',channel_id:Math.abs(id)}}
          : {_:'inputNotifyPeer',peer:{_:'inputPeerChat',chat_id:Math.abs(id)}};
      rootScope.dispatchEventSingle('notify_settings',{
        _: 'updateNotifySettings',
        peer:this.toPeerUpdate(peer),
        notify_settings:{_:'peerNotifySettings'}
      });
      await this.dispatchExceptions(this.notifyBucketForPeer(id));
    }
  }

  async resetNotifySettings():Promise<void> {
    const next:Record<string,any>={
      notifyUsers:clone(DEFAULT_SETTINGS),
      notifyChats:clone(DEFAULT_SETTINGS),
      notifyBroadcasts:clone(DEFAULT_SETTINGS),
      notifyPeer:{},
      notifyForumTopic:{},
      notifyCommunity:{},
      reactionsNotifySettings:clone(DEFAULT_REACTIONS),
      notifyContactsSignUp:true
    };
    await this.persist(next);
    rootScope.dispatchEventSingle('notify_settings_reset');
    for(const bucket of ['notifyUsers','notifyChats','notifyBroadcasts'] as const) {
      rootScope.dispatchEventSingle('notify_peer_type_settings',{key:bucket,settings:clone(DEFAULT_SETTINGS)});
      rootScope.dispatchEventSingle('notify_exceptions',{key:bucket,exceptions:[]});
    }
  }

  async getContactSignUpNotification():Promise<boolean>{
    const value=this.state().notifyContactsSignUp;
    return value===undefined?true:Boolean(value);
  }

  async setContactSignUpNotification(silent:boolean):Promise<void>{
    const next=clone(this.state());
    next.notifyContactsSignUp=!Boolean(silent);
    await this.persist(next);
  }

  getReactionsNotifySettings():any{
    return clone(this.state().reactionsNotifySettings||DEFAULT_REACTIONS);
  }

  async setReactionsNotifySettings(settings:any):Promise<any>{
    if(!settings||settings._!=='reactionsNotifySettings') throw new Error('HOVIYAT_INVALID_REACTION_NOTIFY_SETTINGS');
    const next=clone(this.state());
    next.reactionsNotifySettings=clone(settings);
    await this.persist(next);
    return clone(settings);
  }
  async getStoryReactionNotifySettings(fromPeerId:number):Promise<{showPreview:boolean}|undefined> {
    const settings=this.getReactionsNotifySettings();
    const from=settings?.stories_notify_from;
    if(!from) return undefined;
    if(from._==='reactionNotificationsFromNone') return undefined;
    if(from._==='reactionNotificationsFromContacts' && !(await this.users?.isContact?.(Number(fromPeerId)))) return undefined;
    return {showPreview:Boolean(settings.show_previews)};
  }

  async isPeerStoriesMuted(peerId:number):Promise<boolean> {
    const id=Number(peerId);
    const own=this.state().notifyPeer?.[String(id)];
    if(own?.stories_muted!==undefined) return Boolean(own.stories_muted);
    const global=this.state().notifyUsers||DEFAULT_SETTINGS;
    if(global.stories_muted!==undefined) return Boolean(global.stories_muted);
    const chat=id<0?this.dialogs.getChat?.(id):undefined;
    const communityId=Number(chat?.linked_community_id||0);
    const community=communityId?this.state().notifyCommunity?.[String(communityId)]:undefined;
    if(community?.stories_muted!==undefined) return Boolean(community.stories_muted);
    // Until a HOVIYAT top-correspondent ranking exists, fail open for story visibility.
    return false;
  }

  async toggleStoriesMute(peerId:number,muted:boolean|undefined,local=false):Promise<PeerNotifySettings> {
    const id=Number(peerId);
    if(!Number.isSafeInteger(id)||id===0) throw new Error('HOVIYAT_INVALID_NOTIFY_PEER');
    const peer=id>0
      ? {_:'inputNotifyPeer',peer:{_:'inputPeerUser',user_id:id}}
      : this.dialogs.isBroadcast(id)
        ? {_:'inputNotifyPeer',peer:{_:'inputPeerChannel',channel_id:Math.abs(id)}}
        : {_:'inputNotifyPeer',peer:{_:'inputPeerChat',chat_id:Math.abs(id)}};
    return this.editNotifySettings(peer,{stories_muted:muted},local);
  }

}
