#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const sourceRoot = path.resolve(process.argv[2] || '');
if(!process.argv[2] || !fs.existsSync(path.join(sourceRoot, 'src/lib/getProxiedManagers.ts'))) {
  throw new Error('Pass the fetched Telegram Web K source root as the first argument.');
}
const adapterRoot = path.resolve('telegram-webk/adapter');
const targetAdapter = path.join(sourceRoot, 'src/hoviyat');
fs.mkdirSync(targetAdapter, {recursive:true});

for(const entry of fs.readdirSync(adapterRoot, {withFileTypes:true})) {
  if(entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
    fs.copyFileSync(path.join(adapterRoot, entry.name), path.join(targetAdapter, entry.name));
  }
}

function patch(relativePath, label, transform) {
  const full = path.join(sourceRoot, relativePath);
  const original = fs.readFileSync(full, 'utf8');
  const updated = transform(original);
  if(updated === original) throw new Error('Required patch did not apply: ' + label);
  fs.writeFileSync(full, updated, 'utf8');
  console.log('[HOVIYAT] patched ' + relativePath + ': ' + label);
}

patch('package.json', 'Supabase JS dependency', (source) => {
  const pkg = JSON.parse(source);
  pkg.dependencies = pkg.dependencies || {};
  pkg.dependencies['@supabase/supabase-js'] = '2.121.0';
  return JSON.stringify(pkg, null, 2) + '\n';
});

patch('src/lib/getProxiedManagers.ts', 'allowlisted HOVIYAT manager dispatch', (source) => {
  const marker = "let promise = apiManagerProxy.invoke('manager', {";
  if(!source.includes(marker)) throw new Error('Proxy manager invoke anchor changed upstream.');
  const replacement = [
    "if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "          return import('../hoviyat/managerBridge').then(({dispatchHoviyatManager}) =>",
    "            dispatchHoviyatManager(name, p as string, args, {",
    "              accountNumber: session ? session.accountNumber : account as ActiveAccountNumber,",
    "              acknowledged: !!ack",
    "            })",
    "          );",
    "        }",
    marker
  ].join('\n');
  return source.replace(marker, replacement);
});

patch('src/lib/apiManagerProxy.ts', 'no Telegram worker/service-worker/crypto-worker bootstrap', (source) => {
  const workerBlock = [
    "if(!import.meta.env.VITE_MTPROTO_SW) {",
    "      this.registerWorker();",
    "    }",
    "",
    "    this.registerServiceWorker();",
    "    this.registerCryptoWorker();"
  ].join('\n');
  const workerReplacement = [
    "if(import.meta.env.VITE_HOVIYAT_MODE !== 'true') {",
    "      if(!import.meta.env.VITE_MTPROTO_SW) {",
    "        this.registerWorker();",
    "      }",
    "      this.registerServiceWorker();",
    "      this.registerCryptoWorker();",
    "    }"
  ].join('\n');
  if(!source.includes(workerBlock)) throw new Error('Worker registration anchor changed upstream.');
  source = source.replace(workerBlock, workerReplacement);

  const urlsMapMarker = 'urls.map((url, member) => member ? usableWorkerURL(';
  if(!source.includes(urlsMapMarker)) throw new Error('Threaded worker URL mapping anchor changed upstream.');
  source = source.replace(urlsMapMarker, 'urls.map((url: string, member: number) => member ? usableWorkerURL(');

  const classMarker = 'class ApiManagerProxy extends MTProtoMessagePort {';
  if(!source.includes(classMarker)) throw new Error('ApiManagerProxy class anchor missing.');
  const isolationMethods = [
    classMarker,
    "  public invoke(type: any, payload: any, withAck?: boolean, port?: any, transfer?: any, timeout?: number): Promise<any> {",
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "      return Promise.reject(new Error('HOVIYAT_DIRECT_WORKER_CALL_DISABLED:' + String(type)));",
    "    }",
    "    return super.invoke(type as any, payload as any, withAck as any, port, transfer, timeout) as Promise<any>;",
    "  }",
    "",
    "  public invokeVoid(type: any, payload: any, port?: any, transfer?: any): void {",
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;",
    "    super.invokeVoid(type as any, payload as any, port, transfer);",
    "  }"
  ].join('\n');
  source = source.replace(classMarker, isolationMethods);

  const loadMarker = 'public async loadAllStates() {';
  if(!source.includes(loadMarker)) throw new Error('loadAllStates anchor missing.');
  source = source.replace(loadMarker, [
    loadMarker,
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "      const loadedStates = await (await import('../hoviyat/bootstrapState')).buildHoviyatWorkerlessStates();",
    "      const stateForThisAccount = loadedStates[getCurrentAccount()];",
    "      if(!stateForThisAccount) throw new Error('HOVIYAT_ACCOUNT_STATE_MISSING');",
    "      this.mirrors['state'] = stateForThisAccount.state;",
    "      setAppStateSilent(stateForThisAccount.state);",
    "      setAppSettingsSilent(stateForThisAccount.common.settings);",
    "      this.settingsUpdatesBeforeLoad = undefined;",
    "      return loadedStates as any;",
    "    }"
  ].join('\n'));

  const sendAllMarker = "public sendAllStates(loadedStates: Awaited<ReturnType<ApiManagerProxy['loadAllStates']>>) {";
  if(!source.includes(sendAllMarker)) throw new Error('sendAllStates anchor missing.');
  source = source.replace(sendAllMarker, [
    sendAllMarker,
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return Promise.resolve();"
  ].join('\n'));

  const environmentMarker = 'public sendEnvironment() {';
  if(!source.includes(environmentMarker)) throw new Error('sendEnvironment anchor missing.');
  source = source.replace(environmentMarker, [
    environmentMarker,
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;"
  ].join('\n'));

  const languageMarker = 'public onLanguageChange = (language: string) => {';
  if(!source.includes(languageMarker)) throw new Error('onLanguageChange anchor missing.');
  source = source.replace(languageMarker, [
    languageMarker,
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;"
  ].join('\n'));
  return source;
});

patch('src/index.ts', 'Supabase auth bootstrap without Telegram account restoration', (source) => {
  const rootMarker = [
    "  setHotReloadGuardLoader(() => import('./pages/bootstrapIm').then(({importAppTopLevel}) => importAppTopLevel()));",
    "",
    "  rootScope.managers = getProxiedManagers();",
    "  await checkLastActiveAccountFromTMe();"
  ].join('\n');
  const rootReplacement = [
    "  const isHoviyatMode = import.meta.env.VITE_HOVIYAT_MODE === 'true';",
    "  if(isHoviyatMode) {",
    "    const {ensureHoviyatAuthenticated} = await import('./hoviyat/authGate');",
    "    if(!await ensureHoviyatAuthenticated()) return;",
    "  }",
    "",
    "  setHotReloadGuardLoader(() => import('./pages/bootstrapIm').then(({importAppTopLevel}) => importAppTopLevel()));",
    "",
    "  rootScope.managers = getProxiedManagers();",
    "  if(!isHoviyatMode) await checkLastActiveAccountFromTMe();"
  ].join('\n');
  if(!source.includes(rootMarker)) throw new Error('Main app account bootstrap anchor changed upstream.');
  source = source.replace(rootMarker, rootReplacement);

  const lockStart = source.indexOf('  await PasscodeLockScreenController.waitForUnlock(async() => {');
  const lockEnd = source.indexOf('\n\n  console.time(TIME_LABEL);', lockStart);
  if(lockStart < 0 || lockEnd < 0) throw new Error('Could not isolate Telegram lock/settings bootstrap block.');
  const lockBlock = source.slice(lockStart, lockEnd);
  const wrappedLockBlock = "  if(!isHoviyatMode) {\n" +
    lockBlock.split('\n').map(line => '  ' + line).join('\n') +
    "\n  }";
  source = source.slice(0, lockStart) + wrappedLockBlock + source.slice(lockEnd);

  const instanceMarker = [
    "  singleInstance.addEventListener('deactivated', onInstanceDeactivated);",
    "  await singleInstance.start();",
    "  console.timeLog(TIME_LABEL, 'singleInstance started');",
    "",
    "  const sendAllStatesPromise = singleInstance.deactivatedReason !== 'version' && apiManagerProxy.sendAllStates(allStates);",
    "  if(singleInstance.deactivatedReason) {",
    "    onInstanceDeactivated(singleInstance.deactivatedReason);",
    "  }"
  ].join('\n');
  const instanceReplacement = [
    "  if(!isHoviyatMode) {",
    "    singleInstance.addEventListener('deactivated', onInstanceDeactivated);",
    "    await singleInstance.start();",
    "  }",
    "  console.timeLog(TIME_LABEL, 'singleInstance started');",
    "",
    "  const sendAllStatesPromise = isHoviyatMode ? Promise.resolve() : (singleInstance.deactivatedReason !== 'version' && apiManagerProxy.sendAllStates(allStates));",
    "  if(!isHoviyatMode && singleInstance.deactivatedReason) {",
    "    onInstanceDeactivated(singleInstance.deactivatedReason);",
    "  }"
  ].join('\n');
  if(!source.includes(instanceMarker)) throw new Error('Telegram single-instance bootstrap anchor changed upstream.');
  source = source.replace(instanceMarker, instanceReplacement);

  const authImportAssignment = "authState = {_: 'authStateSignImport', data}";
  if(!source.includes(authImportAssignment)) throw new Error('Auth import state assignment anchor changed upstream.');
  source = source.replace(authImportAssignment, "authState = {_: 'authStateSignImport', data} as typeof authState");

  const langMarker = [
    "  if((langPack.localVersion !== I18n.getLocalVersion() || true) && IS_BETA) {",
    "    I18n.getLangPackAndApply(langPack.lang_code);",
    "  } else {",
    "    checkLangPackForUpdates();",
    "  }"
  ].join('\n');
  const langReplacement = [
    "  if(!isHoviyatMode && (langPack.localVersion !== I18n.getLocalVersion() || true) && IS_BETA) {",
    "    I18n.getLangPackAndApply(langPack.lang_code);",
    "  } else if(!isHoviyatMode) {",
    "    checkLangPackForUpdates();",
    "  }"
  ].join('\n');
  if(!source.includes(langMarker)) throw new Error('Telegram language refresh anchor changed upstream.');
  source = source.replace(langMarker, langReplacement);
  return source;
});

console.log('[HOVIYAT] Adapter copied and worker/auth boundary patched.');
