import {STATE_INIT, COMMON_STATE_INIT} from '@config/state';
import type {State} from '@config/state';
import {setAppStateSilent} from '@stores/appState';
import {setAppSettingsSilent} from '@stores/appSettings';

let currentState: State = structuredClone(STATE_INIT);

export function seedHoviyatState(userId: number): State {
  currentState = {
    ...structuredClone(STATE_INIT),
    authState: {_:'authStateSignedIn'},
    userId,
    settings: structuredClone(COMMON_STATE_INIT.settings)
  };
  setAppStateSilent(currentState);
  setAppSettingsSilent(currentState.settings);
  return currentState;
}

export function readHoviyatState(): State {
  return currentState;
}

function setPath(target: any, path: string, value: unknown) {
  const parts = path.split('.').filter(Boolean);
  if(!parts.length) return;
  let node = target;
  for(let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if(!node[part] || typeof node[part] !== 'object') node[part] = {};
    node = node[part];
  }
  node[parts[parts.length - 1]] = value;
}

export async function dispatchHoviyatStateManager(method: string, args: unknown[]): Promise<unknown> {
  const [key, value] = args as [string, unknown];
  switch(method) {
    case 'getState':
      return currentState;
    case 'pushToState': {
      const [stateKey, stateValue, direct = true] = args as [keyof State, any, boolean?];
      if(direct) (currentState as any)[stateKey] = stateValue;
      setAppStateSilent(stateKey as string, stateValue);
      if(stateKey === 'settings') setAppSettingsSilent(stateValue);
      return Promise.resolve();
    }
    case 'setByKey':
    case 'updateLocalState': {
      if(typeof key !== 'string') throw new Error('HOVIYAT_STATE_KEY_REQUIRED');
      setPath(currentState, key, value);
      setAppStateSilent(key, value);
      if(key === 'settings') setAppSettingsSilent(value);
      return Promise.resolve();
    }
    case 'getFromState':
    case 'getByKey': {
      if(typeof key !== 'string') return undefined;
      return key.split('.').filter(Boolean).reduce<any>((node, part) => node?.[part], currentState);
    }
    default:
      throw new Error('HOVIYAT_UNSUPPORTED_STATE_METHOD:' + method);
  }
}
