import type {PeerNotifySettings} from '@layer';
import {dispatchHoviyatStateManager,readHoviyatState} from './stateStore';

type NotifyBucket='notifyPeer'|'notifyForumTopic'|'notifyUsers'|'notifyChats'|'notifyBroadcasts'|'notifyCommunity';
type PeerOptions={peerId:number;threadId?:number};

const DEFAULT_SETTINGS:any={
  _:'peerNotifySettings',
  mute_until:0,
  show_previews:true,
  silent:false
};
const DEFAULT_REACTIONS:any={
  _:'reactionsNotifySettings',
  messages_notify_from:{_:'reactionNotificationsFromAll'},
  stories_notify_from:{_:'reactionNotificationsFromAll'},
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
      return {bucket:peer._==='inputNotifyForumTopic'?'notifyForumTopic':'notifyPeer',key:this.keyForPeer(peerId,threadId)};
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

  isPeerLocalMuted(options:PeerOptions):boolean{return this.isMuted(this.localSettings(options,true));}
  isPeerLocalSoundOff(options:PeerOptions):boolean {
    const local=this.localSettings(options,options.threadId===undefined);
    const sound=(local as any).other_sound||(local as any).sound;
    return sound?._==='notificationSoundNone'||sound==='none';
  }
  async isPeerSoundOff(options:PeerOptions):Promise<boolean>{return this.isPeerLocalSoundOff(options);}

  async editNotifySettings(peer:any,updates:Record<string,any>):Promise<PeerNotifySettings> {
    const {bucket,key}=this.inputKey(peer);
    const next=clone(this.state());
    const existing=bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts'
      ? (next[bucket]||DEFAULT_SETTINGS)
      : ((next[bucket]||{})[key]||DEFAULT_SETTINGS);
    const merged:any={...existing};
    for(const [field,value] of Object.entries(updates||{})){
      if(field==='sound') merged.other_sound=value;
      else if(field==='stories_sound') merged.stories_other_sound=value;
      else if(value===undefined) delete merged[field];
      else merged[field]=value;
    }
    merged._='peerNotifySettings';
    if(bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts') next[bucket]=merged;
    else next[bucket]={...(next[bucket]||{}),[key]:merged};
    await this.persist(next);
    return clone(merged);
  }

  async updateNotifySettings(peer:any,settings:any):Promise<void>{
    if(!settings||settings._!=='inputPeerNotifySettings') throw new Error('HOVIYAT_INVALID_NOTIFY_SETTINGS');
    const {bucket,key}=this.inputKey(peer);
    const next=clone(this.state());
    const replacement:any={_: 'peerNotifySettings'};
    for(const field of [
      'mute_until','silent','show_previews','stories_muted','mute_stories','ios_sound','android_sound','other_sound',
      'stories_ios_sound','stories_android_sound','stories_other_sound','other_sound','flags'
    ]){
      if(settings[field]!==undefined) replacement[field]=settings[field];
    }
    if(settings.sound!==undefined) replacement.other_sound=settings.sound;
    if(settings.stories_sound!==undefined) replacement.stories_other_sound=settings.stories_sound;
    if(bucket==='notifyUsers'||bucket==='notifyChats'||bucket==='notifyBroadcasts') next[bucket]=replacement;
    else next[bucket]={...(next[bucket]||{}),[key]:replacement};
    await this.persist(next);
  }

  generateLocalNotifySettingsUpdate(peer:any,settings:any):void {
    void this.updateNotifySettings(peer,settings);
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

  async getNotifyExceptions(inputKey:any):Promise<Array<{peerId:number;muted:boolean}>>{
    const ctor=typeof inputKey==='string'?inputKey:inputKey?._;
    const bucket=ctor==='inputNotifyUsers'?'notifyUsers':ctor==='inputNotifyChats'?'notifyChats':ctor==='inputNotifyBroadcasts'?'notifyBroadcasts':undefined;
    if(!bucket) throw new Error('HOVIYAT_INVALID_NOTIFY_EXCEPTION_TYPE');
    const entries=Object.entries(this.state().notifyPeer||{});
    const result:Array<{peerId:number;muted:boolean}>=[];
    for(const [key,value] of entries){
      const peerId=Number(key.split('_')[0]);
      if(!Number.isSafeInteger(peerId)||peerId===0) continue;
      const type=this.peerTypeBucket(peerId);
      if(type!==bucket) continue;
      const settings=value as PeerNotifySettings;
      const hasOwnMute=Boolean(settings&&(
        Number(settings.mute_until||0)>0||settings.silent===true||
        (settings as any).other_sound?._==='notificationSoundNone'
      ));
      if(hasOwnMute) result.push({peerId,muted:this.isMuted(settings)});
    }
    return result.sort((a,b)=>Number(b.muted)-Number(a.muted));
  }

  async resetPeersNotifySettings(peerIds:number[]):Promise<void>{
    const next=clone(this.state());
    for(const idValue of peerIds||[]){
      const id=Number(idValue);
      if(!Number.isSafeInteger(id)||id===0) continue;
      delete next.notifyPeer?.[String(id)];
      if(next.notifyForumTopic){
        for(const key of Object.keys(next.notifyForumTopic)){
          if(key.startsWith(String(id)+'_')) delete next.notifyForumTopic[key];
        }
      }
    }
    await this.persist(next);
  }

  async resetNotifySettings():Promise<void>{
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
