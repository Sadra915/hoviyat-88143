import {hoviyatSupabase} from './supabaseClient';
import {HoviyatUsersManager} from './usersManager';
import {dispatchHoviyatStateManager} from './stateStore';

export class HoviyatUnsupportedManagerMethodError extends Error {
  readonly code = 'HOVIYAT_UNSUPPORTED_MANAGER_METHOD';
  constructor(managerName: string, methodName: string) {
    super('HOVIYAT backend method is not ported: ' + managerName + '.' + methodName);
    this.name = 'HoviyatUnsupportedManagerMethodError';
  }
}

export const HOVIYAT_USER_MANAGER_METHODS = [
  'getSelf',
  'getUser',
  'getUsers',
  'getApiUsers',
  'resolveUsername',
  'resolveUserByUsername',
  'hasUser',
  'isContact',
  'isRegularUser',
  'isNonContactUser',
  'isBot',
  'getUserStatus',
  'getUserStatusForSort',
  'isUserOnlineVisible',
  'getUserSearchText',
  'getContacts',
  'getContactsPeerIds',
  'getUserString',
  'getUserId'
] as const;

const usersManager = new HoviyatUsersManager(hoviyatSupabase);
const userMethodSet = new Set<string>(HOVIYAT_USER_MANAGER_METHODS);

export async function dispatchHoviyatManager(
  managerName: string,
  methodName: string,
  args: unknown[],
  options: {accountNumber?: number; acknowledged?: boolean} = {}
): Promise<unknown> {
  if(options.acknowledged) {
    throw new HoviyatUnsupportedManagerMethodError(managerName, methodName);
  }

  if(managerName === 'appStateManager') {
    return await dispatchHoviyatStateManager(methodName, args);
  }

  if(managerName === 'rootScope' && methodName === 'getPremium') {
    const {data, error} = await hoviyatSupabase.rpc('get_my_economy');
    if(error) throw error;
    return Boolean((data as any)?.premium_active);
  }

  if(managerName === 'appUsersManager' && userMethodSet.has(methodName)) {
    const method = (usersManager as any)[methodName];
    if(typeof method !== 'function') {
      throw new HoviyatUnsupportedManagerMethodError(managerName, methodName);
    }
    return await method.apply(usersManager, args);
  }

  throw new HoviyatUnsupportedManagerMethodError(managerName, methodName);
}

export function resetHoviyatManagerCachesForTests() {
  // The runtime uses one cache per page/session. Tests construct isolated manager instances directly.
}
