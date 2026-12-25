import {dispatchHoviyatStateManager} from './stateStore';

export const HOVIYAT_STATE_MANAGER_METHODS = [
  'getState', 'pushToState', 'setByKey', 'updateLocalState', 'getFromState', 'getByKey'
] as const;

export {dispatchHoviyatStateManager};
