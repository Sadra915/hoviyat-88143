import {STATE_INIT, COMMON_STATE_INIT} from '@config/state';
import type {State} from '@config/state';
import {setAppStateSilent} from '@stores/appState';
import {setAppSettingsSilent} from '@stores/appSettings';
import rootScope from '@lib/rootScope';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {hoviyatSupabase} from './supabaseClient';
import {HoviyatUsersManager} from './usersManager';
import {seedHoviyatState} from './stateStore';

type LoadedAccountState = {
  state: State;
  common: {settings: State['settings']};
  newVersion?: string;
  oldVersion?: string;
  resetStorages?: Set<string>;
  pushedKeys?: Set<string>;
};

export async function buildHoviyatWorkerlessStates(): Promise<Record<number, LoadedAccountState>> {
  const {data, error} = await hoviyatSupabase.auth.getUser();
  if(error) throw error;
  if(!data.user?.id) throw new Error('HOVIYAT_AUTH_REQUIRED');

  const users = new HoviyatUsersManager(hoviyatSupabase);
  const self = await users.getSelf();
  const selfPeerId = Number(self.id);
  if(!Number.isSafeInteger(selfPeerId) || selfPeerId <= 0) {
    throw new Error('HOVIYAT_SELF_PEER_ID_INVALID');
  }

  const accountNumber = getCurrentAccount();
  const settings = structuredClone(COMMON_STATE_INIT.settings);
  const currentState = seedHoviyatState(selfPeerId);
  currentState.authState = {_:'authStateSignedIn'};
  currentState.userId = selfPeerId;
  currentState.settings = settings;
  setAppStateSilent(currentState);
  setAppSettingsSilent(settings);

  // The UI's identity event now carries a stable HOVIYAT numeric peer id.
  // No Telegram DC, auth key, access hash, or MTProto account is created.
  rootScope.dispatchEvent('user_auth', {
    dcID: 0,
    date: Math.floor(Date.now() / 1000),
    id: selfPeerId
  });

  const loaded: Record<number, LoadedAccountState> = {};
  for(let slot = 1; slot <= 4; slot++) {
    const state = slot === accountNumber
      ? currentState
      : structuredClone(STATE_INIT);
    loaded[slot] = {
      state,
      common: {settings},
      newVersion: undefined,
      oldVersion: undefined,
      resetStorages: new Set<string>(),
      pushedKeys: new Set<string>()
    };
  }
  return loaded;
}
