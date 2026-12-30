import {STATE_INIT,COMMON_STATE_INIT} from '@config/state';
import type {State,StateSettings} from '@config/state';
import {setAppStateSilent} from '@stores/appState';
import {setAppSettingsSilent} from '@stores/appSettings';
import {hoviyatSupabase} from './supabaseClient';

let currentState:State=structuredClone(STATE_INIT);
let currentSettings:StateSettings=structuredClone(COMMON_STATE_INIT.settings);
let loadedForUid:string|undefined;
let loading:Promise<State>|undefined;

const persistedKeys=new Set([
  'settings','pinnedOrders','filtersArr','recentSearch','recentlyClosedChats',
  'hiddenPinnedMessages','closedReplyKeyboards','droppedForceReplies',
  'hideChatJoinRequests','confirmedWebViews','confirmedGames',
  'hiddenSimilarChannels','birthdayContactsDismissedDayKey',
  'recentEmoji','recentCustomEmoji','emojiVariants',
  'dontShowPaidMessageWarningFor','notifySettings','chatThemes','chatWallpapers'
]);

function safeStateValue(value:unknown):boolean {
  try{return JSON.stringify(value).length<=65536;}catch{return false;}
}

async function persistStateKey(uid:string,key:string,value:unknown) {
  if(!persistedKeys.has(key)||!safeStateValue(value)) return;
  const {error}=await hoviyatSupabase.from('hoviyat_webk_state').upsert({uid,state_key:key,value},{onConflict:'uid,state_key'});
  if(error) throw error;
}

function applyStateKey(key:string,value:unknown) {
  (currentState as any)[key]=value;
  setAppStateSilent(currentState);
}

function setPath(target:any,path:string,value:unknown) {
  const parts=path.split('.').filter(Boolean);
  if(!parts.length) return;
  let node=target;
  for(let i=0;i<parts.length-1;i++){
    const part=parts[i];
    if(!node[part]||typeof node[part]!=='object') node[part]={};
    node=node[part];
  }
  node[parts[parts.length-1]]=value;
}

export async function loadHoviyatState(peerId:number):Promise<State> {
  const {data:authData,error:authError}=await hoviyatSupabase.auth.getUser();
  if(authError) throw authError;
  const uid=authData.user?.id;
  if(!uid) throw new Error('HOVIYAT_AUTH_REQUIRED');
  if(loadedForUid===uid){
    currentState.userId=peerId;
    setAppStateSilent(currentState);
    return currentState;
  }
  if(loading) return loading;

  loading=(async()=>{
    currentState={...structuredClone(STATE_INIT),authState:{_:'authStateSignedIn'},userId:peerId} as State;
    currentSettings=structuredClone(COMMON_STATE_INIT.settings);
    const {data,error}=await hoviyatSupabase.from('hoviyat_webk_state').select('state_key,value').eq('uid',uid);
    if(error) throw error;
    for(const row of data||[]){
      if(row.state_key==='settings') currentSettings=row.value as StateSettings;
      else if(persistedKeys.has(row.state_key)) (currentState as any)[row.state_key]=row.value;
    }
    setAppStateSilent(currentState);
    setAppSettingsSilent(currentSettings);
    loadedForUid=uid;
    return currentState;
  })().finally(()=>{loading=undefined;});
  return loading;
}

export function readHoviyatSettings():StateSettings{return currentSettings;}

export function seedHoviyatState(peerId:number):State {
  currentState={...structuredClone(STATE_INIT),authState:{_:'authStateSignedIn'},userId:peerId} as State;
  currentSettings=structuredClone(COMMON_STATE_INIT.settings);
  setAppStateSilent(currentState);
  setAppSettingsSilent(currentSettings);
  return currentState;
}

export function readHoviyatState():State{return currentState;}

export async function dispatchHoviyatStateManager(method:string,args:unknown[]):Promise<unknown>{
  const [key,value]=args as [string,unknown];
  const {data:authData,error:authError}=await hoviyatSupabase.auth.getUser();
  if(authError) throw authError;
  const uid=authData.user?.id;
  if(!uid) throw new Error('HOVIYAT_AUTH_REQUIRED');

  switch(method){
    case 'getState':return currentState;
    case 'pushToState':{
      const [stateKey,stateValue]=args as [keyof State,any,boolean?];
      if(stateKey==='userId'||stateKey==='authState'||stateKey==='version'||stateKey==='build') throw new Error('HOVIYAT_STATE_KEY_PROTECTED');
      if(String(stateKey)==='settings'){
        currentSettings=stateValue as StateSettings;
        setAppSettingsSilent(currentSettings);
        await persistStateKey(uid,'settings',currentSettings);
      }else{
        applyStateKey(String(stateKey),stateValue);
        await persistStateKey(uid,String(stateKey),stateValue);
      }
      return;
    }
    case 'setByKey':
    case 'updateLocalState':{
      if(typeof key!=='string') throw new Error('HOVIYAT_STATE_KEY_REQUIRED');
      const [topKey,...nested]=key.split('.').filter(Boolean);
      if(!topKey||['userId','authState','version','build'].includes(topKey)) throw new Error('HOVIYAT_STATE_KEY_PROTECTED');
      if(topKey==='settings'){
        setPath(currentSettings,nested.join('.'),value);
        setAppSettingsSilent(...nested,value);
        await persistStateKey(uid,'settings',currentSettings);
      }else{
        setPath(currentState,key,value);
        setAppStateSilent(currentState);
        await persistStateKey(uid,topKey,(currentState as any)[topKey]);
      }
      return;
    }
    case 'getFromState':
    case 'getByKey':{
      if(typeof key!=='string') return undefined;
      if(key==='settings') return currentSettings;
      if(key.startsWith('settings.')) return key.slice(9).split('.').filter(Boolean).reduce<any>((node,part)=>node?.[part],currentSettings);
      return key.split('.').filter(Boolean).reduce<any>((node,part)=>node?.[part],currentState);
    }
    default:throw new Error('HOVIYAT_UNSUPPORTED_STATE_METHOD:'+method);
  }
}
