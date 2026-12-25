import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const sourceRoot = path.resolve(process.argv[2] || '');
if(!process.argv[2]) throw new Error('Pass the patched Telegram Web K source root.');
const read = file => fs.readFileSync(path.join(sourceRoot,file),'utf8');

const proxy=read('src/lib/getProxiedManagers.ts');
const api=read('src/lib/apiManagerProxy.ts');
const index=read('src/index.ts');
const bridge=read('src/hoviyat/managerBridge.ts');
const users=read('src/hoviyat/usersManager.ts');
const dialogs=read('src/hoviyat/dialogsManager.ts');

assert.ok(proxy.includes('dispatchHoviyatManager'),'proxied manager calls must route to HOVIYAT');
assert.ok(proxy.indexOf('dispatchHoviyatManager')<proxy.indexOf("apiManagerProxy.invoke('manager'"),'HOVIYAT branch must run before Telegram transport');
assert.ok(api.includes("VITE_HOVIYAT_MODE !== 'true'"),'worker/Service Worker/crypto worker registration must be disabled');
assert.ok(api.includes('buildHoviyatWorkerlessStates'),'Supabase state bootstrap must be used');
assert.ok(api.includes('HOVIYAT_DIRECT_WORKER_CALL_DISABLED'),'direct Telegram worker invokes must fail closed');
assert.ok(index.includes('ensureHoviyatAuthenticated'),'the UI must use Supabase Auth');
assert.ok(index.includes("if(!isHoviyatMode) await checkLastActiveAccountFromTMe()"),'Telegram t.me account restore must be disabled');
assert.ok(bridge.includes('HOVIYAT_UNSUPPORTED_MANAGER_METHOD'),'unsupported manager methods must reject');
assert.ok(users.includes('resolve_hoviyat_peer_ids')&&users.includes('get_hoviyat_peer_users'),'user identity reads must use Supabase RPCs');
assert.ok(dialogs.includes(".from('chats')")&&dialogs.includes(".from('groups')")&&dialogs.includes(".from('channels')"),'dialog list must read all HOVIYAT conversation tables');
console.log('HOVIYAT Web K source patch audit PASS');
