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
  if(entry.isFile() && /\.tsx?$/.test(entry.name)) {
    fs.copyFileSync(path.join(adapterRoot, entry.name), path.join(targetAdapter, entry.name));
  }
}

// Build the complete local emoji search catalog from the pinned upstream Unicode
// metadata. This keeps native emoji search independent from MTProto keyword RPCs.
const emojiSourcePath=path.join(sourceRoot,'src/scripts/in/emoji_pretty.json');
if(!fs.existsSync(emojiSourcePath)) {
  throw new Error('Pinned Web K Unicode emoji catalog is missing: '+emojiSourcePath);
}
const emojiSource=JSON.parse(fs.readFileSync(emojiSourcePath,'utf8'));
const emojiSeen=new Set();
const emojiCatalog=[];
for(const item of emojiSource) {
  const unified=String(item.unified||'').toUpperCase();
  if(!/^[0-9A-F]+(?:-[0-9A-F]+)*$/.test(unified)) continue;
  const short_names=[...new Set([...(Array.isArray(item.short_names)?item.short_names:[]),item.short_name].filter(Boolean).map(String))];
  if(!short_names.length) continue;
  if(emojiSeen.has(unified)) continue;
  emojiSeen.add(unified);
  emojiCatalog.push({
    unified,
    short_names,
    name:String(item.name||''),
    category:String(item.category||'')
  });
}
if(emojiCatalog.length<1000) {
  throw new Error('Pinned Unicode emoji catalog is unexpectedly incomplete: '+emojiCatalog.length);
}
const emojiCatalogModule=[
  'export type HoviyatEmojiCatalogEntry={unified:string;short_names?:readonly string[];name?:string;category?:string};',
  'export const HOVIYAT_EMOJI_CATALOG:readonly HoviyatEmojiCatalogEntry[]=',
  JSON.stringify(emojiCatalog)+';',
  ''
].join('\n');
fs.writeFileSync(path.join(targetAdapter,'emojiCatalog.generated.ts'),emojiCatalogModule,'utf8');
console.log('[HOVIYAT] Generated local Unicode emoji search catalog:',emojiCatalog.length,'entries');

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
  pkg.dependencies['@capacitor/core'] = '6.1.2';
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

patch('src/lib/lottie/lottieLoader.ts', 'use one isolated Lottie worker in HOVIYAT without Telegram worker URL proxy', (source) => {
  const marker = `  private async registerLottieWorkers() {
    await apiManagerProxy.registerThreadedWorker({`;
  if(!source.includes(marker)) throw new Error('Lottie worker registration anchor changed upstream.');
  const replacement = [
    `  private async registerLottieWorkers() {`,
    `    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {`,
    `      // HOVIYAT has no Telegram MTProto worker. Lottie only needs its isolated renderer,`,
    `      // so attach one dedicated worker directly and do not request Telegram's shared URL registry.`,
    `      const worker = new Worker(`,
    `        new URL('./tlottie.worker.ts', import.meta.url),`,
    `        {type: 'module'}`,
    `      );`,
    `      lottieMessagePort.attachPort(worker as unknown as MessageEventSource);`,
    `      worker.addEventListener('error', (event) => {`,
    `        console.error('[HOVIYAT_LOTTIE_WORKER_ERROR]', event.message || event);`,
    `      });`,
    `      return;`,
    `    }`,
    `    await apiManagerProxy.registerThreadedWorker({`
  ].join('\n');
  return source.replace(marker, replacement);
});

patch('src/index.ts', 'Supabase auth bootstrap with fail-visible HOVIYAT startup diagnostics', (source) => {
  const bootStartMarker = "/* false &&  */document.addEventListener('DOMContentLoaded', async() => {\n  const perf = performance.now();";
  if(!source.includes(bootStartMarker)) throw new Error('DOMContentLoaded startup marker missing.');
  source = source.replace(bootStartMarker, [
    "/* false &&  */document.addEventListener('DOMContentLoaded', async() => {",
    "  if(import.meta.env.VITE_HOVIYAT_MODE === 'true' && (window as any).__hoviyatCacheResetPromise) {",
    "    const cacheResetCompleted = await Promise.race([",
    "      (window as any).__hoviyatCacheResetPromise,",
    "      new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 1800))",
    "    ]);",
    "    if(cacheResetCompleted) return;",
    "  }",
    "  const perf = performance.now();",
    "  const markHoviyatStage = (stage: string) => {",
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "      (window as any).__hoviyatBootStage = stage;",
    "      console.info('[HOVIYAT_BOOT]', stage);",
    "      window.dispatchEvent(new CustomEvent('hoviyat:boot-stage', {detail: stage}));",
    "    }",
    "  };",
    "  markHoviyatStage('dom-ready');"
  ].join('\n'));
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
    "    markHoviyatStage('auth-starting');",
    "    if(!await ensureHoviyatAuthenticated()) return;",
    "    markHoviyatStage('auth-ready');",
    "  }",
    "",
    "  setHotReloadGuardLoader(() => import('./pages/bootstrapIm').then(({importAppTopLevel}) => importAppTopLevel()));",
    "",
    "  rootScope.managers = getProxiedManagers();",
    "  markHoviyatStage('manager-bridge-ready');",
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

  const stateLoadedMarker = "  const allStates = await apiManagerProxy.loadAllStates();";
  if(!source.includes(stateLoadedMarker)) throw new Error('Workerless HOVIYAT state-load marker missing.');
  source = source.replace(stateLoadedMarker, stateLoadedMarker + "\n  markHoviyatStage('state-loaded');");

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

  const languageReadyMarker = "  const langPack = await I18n.getCacheLangPackAndApply();";
  if(!source.includes(languageReadyMarker)) throw new Error('HOVIYAT language readiness marker missing.');
  source = source.replace(languageReadyMarker, languageReadyMarker + "\n  markHoviyatStage('language-ready');");

  const authMountMarker = "      openAccount: (accountNumber) => changeAccount(accountNumber)\n    });";
  if(!source.includes(authMountMarker)) throw new Error('HOVIYAT auth mount completion marker missing.');
  source = source.replace(authMountMarker, authMountMarker + "\n    markHoviyatStage('auth-flow-mounted');");

  if(!source.includes("await bootstrapIm();")) throw new Error('HOVIYAT chat UI mount marker missing.');
  source = source.replaceAll("await bootstrapIm();", "await bootstrapIm();\n      markHoviyatStage('ui-mounted');");

  const fontPromiseMarker = "    const fontsPromise = loadFonts();";
  if(!source.includes(fontPromiseMarker)) throw new Error('Font bootstrap marker changed upstream.');
  source = source.replace(fontPromiseMarker, [
    "    const fontsPromise = isHoviyatMode",
    "      ? Promise.race([",
    "          loadFonts().catch((error) => { console.warn('[HOVIYAT_FONT_LOAD_SKIPPED]', error); }),",
    "          pause(1800)",
    "        ])",
    "      : loadFonts();"
  ].join('\n'));

  const fadeInMarker = [
    "  function fadeInWhenFontsReady(elem: HTMLElement, promise: Promise<any>) {",
    "    elem.style.opacity = '0';",
    "",
    "    promise.then(() => {",
    "      window.requestAnimationFrame(() => {",
    "        elem.style.opacity = '';",
    "      });",
    "    });",
    "  }"
  ].join('\n');
  const fadeInReplacement = [
    "  function fadeInWhenFontsReady(elem: HTMLElement, promise: Promise<any>) {",
    "    if(isHoviyatMode) {",
    "      // Font loading must never hide the HOVIYAT interface in Android WebView.",
    "      elem.style.opacity = '';",
    "      promise.catch((error) => console.warn('[HOVIYAT_FONT_LOAD_SKIPPED]', error));",
    "      return;",
    "    }",
    "    elem.style.opacity = '0';",
    "",
    "    promise.then(() => {",
    "      window.requestAnimationFrame(() => {",
    "        elem.style.opacity = '';",
    "      });",
    "    }).catch(() => {",
    "      elem.style.opacity = '';",
    "    });",
    "  }"
  ].join('\n');
  if(!source.includes(fadeInMarker)) throw new Error('Font fade-in function anchor changed upstream.');
  source = source.replace(fadeInMarker,fadeInReplacement);

  const fontsWaitMarker = "      await fontsPromise;";
  const fontsWaitIndex = source.indexOf(fontsWaitMarker);
  const postFontsRafIndex = source.indexOf("      await doubleRaf();", fontsWaitIndex);
  if(fontsWaitIndex < 0 || postFontsRafIndex < 0) throw new Error('Post-font Android animation-frame anchor changed upstream.');
  source = source.slice(0, postFontsRafIndex) +
    "      if(isHoviyatMode) {\n" +
    "        await Promise.race([doubleRaf(), new Promise<void>((resolve) => window.setTimeout(resolve, 300))]);\n" +
    "      } else {\n" +
    "        await doubleRaf();\n" +
    "      }" +
    source.slice(postFontsRafIndex + "      await doubleRaf();".length);

  return source;
});


patch('src/lib/appManagers/appGiftsManager.ts', 'allow HOVIYAT Premium gifts to expose only catalog-backed 3/6/12 month options', (source) => {
  const marker = `  calcDiscount(map.get(6), 2);
  calcDiscount(map.get(12), 4);

  return [
    map.get(3),
    map.get(6),
    map.get(12)
  ];`;
  const replacement = `  const sixMonth = map.get(6);
  const twelveMonth = map.get(12);
  if(sixMonth) calcDiscount(sixMonth, 2);
  if(twelveMonth) calcDiscount(twelveMonth, 4);

  return [map.get(3), sixMonth, twelveMonth]
    .filter((option): option is MyPremiumGiftOption => Boolean(option));`;
  if(!source.includes(marker)) throw new Error('Premium gift option mapper anchor changed upstream.');
  return source.replace(marker,replacement);
});

patch('src/lib/appManagers/appProfileManager.ts', 'treat the Web K NULL_PEER_ID sentinel as absence before requesting profiles or photos', (source) => {
  const profileMarker = `  public getProfileByPeerId(peerId: PeerId, override?: boolean) {
    if(this.appPeersManager.isAnyChat(peerId)) return this.getChatFull(peerId.toChatId(), override);`;
  const profileReplacement = `  public getProfileByPeerId(peerId: PeerId, override?: boolean) {
    if(!peerId) return Promise.resolve(undefined);
    if(this.appPeersManager.isAnyChat(peerId)) return this.getChatFull(peerId.toChatId(), override);`;
  if(!source.includes(profileMarker)) throw new Error('Profile-by-peer null sentinel guard anchor changed upstream.');
  source = source.replace(profileMarker, profileReplacement);

  const photoMarker = `  public async getFullPhoto(peerId: PeerId) {
    const profile = await this.getProfileByPeerId(peerId);`;
  const photoReplacement = `  public async getFullPhoto(peerId: PeerId) {
    if(!peerId) return undefined;
    const profile = await this.getProfileByPeerId(peerId);`;
  if(!source.includes(photoMarker)) throw new Error('Full-photo null peer guard anchor changed upstream.');
  source = source.replace(photoMarker, photoReplacement);

  const refreshMarker = `  public refreshFullPeer(peerId: PeerId) {
    if(peerId.isUser()) {`;
  const refreshReplacement = `  public refreshFullPeer(peerId: PeerId) {
    if(!peerId) return Promise.resolve(undefined);
    if(peerId.isUser()) {`;
  if(!source.includes(refreshMarker)) throw new Error('Refresh-full-peer null sentinel guard anchor changed upstream.');
  source = source.replace(refreshMarker, refreshReplacement);
  return source;
});

patch('src/lib/calls/rtmpCallsController.ts', 'disable upstream RTMP event worker dependency until HOVIYAT call signaling is implemented', (source) => {
  const marker = "  public construct(managers: TabManagers) {";
  const firstAssignment = "    this.managers = managers;";
  const index = source.indexOf(marker);
  const assignmentIndex = source.indexOf(firstAssignment,index);
  if(index < 0 || assignmentIndex < 0 || assignmentIndex-index > 500) {
    throw new Error('RTMP controller construct anchor changed upstream.');
  }
  const insertAt = assignmentIndex + firstAssignment.length;
  const guard = String.fromCharCode(10) + "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;";
  return source.slice(0,insertAt) + guard + source.slice(insertAt);
});

patch('src/components/connectionStatus.ts', 'skip Telegram MTProto DC status lookup in HOVIYAT mode', (source) => {
  const marker = `  private setConnectionStatus = (overrideStatus?: ConnectionStatus) => {
    const managers = bindManagersToSession(this.managers);`;
  if(!source.includes(marker)) throw new Error('Connection status method anchor changed upstream.');
  const replacement = [
    `  private setConnectionStatus = (overrideStatus?: ConnectionStatus) => {`,
    `    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {`,
    `      // HOVIYAT uses Supabase, not Telegram DC/MTProto connection state.`,
    `      if(this.setFirstConnectionTimeout) {`,
    `        clearTimeout(this.setFirstConnectionTimeout);`,
    `        this.setFirstConnectionTimeout = 0;`,
    `      }`,
    `      this.connecting = false;`,
    `      this.timedOut = false;`,
    `      this.retryAt = undefined;`,
    `      this.setState();`,
    `      return;`,
    `    }`,
    `    const managers = bindManagersToSession(this.managers);`
  ].join('\n');
  return source.replace(marker, replacement);
});

patch('src/pages/bootstrapIm.ts', 'keep optional media assets from blocking the HOVIYAT first paint and allow retry after failed startup', (source) => {
  const guard = "  if(bootstrapped) return;\n  bootstrapped = true;\n\n  await rootScope.managers.appStateManager.pushToState('authState', {_: 'authStateSignedIn'});";
  if(!source.includes(guard)) throw new Error('bootstrapIm idempotency/auth marker changed upstream.');

  const replacement = [
    "  if(bootstrapped) return;",
    "  bootstrapped = true;",
    "",
    "  if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "    const markHoviyatStage = (stage: string) => {",
    "      (window as any).__hoviyatBootStage = stage;",
    "      console.info('[HOVIYAT_BOOT]', stage);",
    "      window.dispatchEvent(new CustomEvent('hoviyat:boot-stage', {detail: stage}));",
    "    };",
    "    try {",
    "      markHoviyatStage('im-state-starting');",
    // authState is initialized only by Supabase workerless bootstrapState; it is protected from client writes.

    "      const pageChatsEl = document.getElementById('page-chats');",
    "      if(pageChatsEl) pageChatsEl.style.display = '';",
    "      blurActiveElement();",
    "",
    "      // Optional assets must never gate the first HOVIYAT paint in Android WebView.",
    "      const recorderImport: Promise<{default: unknown} | null> = isNativeVoiceRecorderSupported() ?",
    "        Promise.resolve(null) :",
    "        import('@vendor/recorder.min.js' as any);",
    "      void recorderImport.then((recorder) => {",
    "        if(recorder) (window as any).Recorder = recorder.default;",
    "      }).catch((error) => console.warn('[HOVIYAT_RECORDER_LOAD_SKIPPED]', error));",
    "      void loadFonts().catch((error) => console.warn('[HOVIYAT_FONT_LOAD_SKIPPED]', error));",
    "      if(!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) {",
    "        void import('@helpers/dom/requestVideoFrameCallbackPolyfill')",
    "          .catch((error) => console.warn('[HOVIYAT_VIDEO_FRAME_POLYFILL_SKIPPED]', error));",
    "      }",
    "",
    "      markHoviyatStage('im-app-import-starting');",
    "      const appDialogsManager = await importAppTopLevel();",
    "      markHoviyatStage('im-app-import-ready');",
    "      appDialogsManager.start();",
    "      markHoviyatStage('im-dialogs-manager-started');",
    "",
    "      // Some Android WebViews can temporarily stop requestAnimationFrame while becoming visible.",
    "      // Do not let a stalled animation frame keep the whole messenger behind its startup screen.",
    "      await Promise.race([",
    "        doubleRaf(),",
    "        new Promise<void>((resolve) => window.setTimeout(resolve, 300))",
    "      ]);",
    "      document.body.classList.remove('has-auth-pages');",
    "      markHoviyatStage('im-ui-ready');",
    "      disposeActiveAuthFlow(1000);",
    "    } catch(error) {",
    "      bootstrapped = false;",
    "      markHoviyatStage('im-bootstrap-failed');",
    "      throw error;",
    "    }",
    "    return;",
    "  }",
    "",
    "  await rootScope.managers.appStateManager.pushToState('authState', {_: 'authStateSignedIn'});"
  ].join('\n');

  source = source.replace(guard, replacement);
  return source;
});

patch('src/components/avatarNew.tsx', 'render the HOVIYAT logo for the official service identity', (source) => {
  const importLine = "import {NULL_PEER_ID, REPLIES_PEER_ID, HIDDEN_PEER_ID} from '@appManagers/constants';";
  if(!source.includes(importLine)) throw new Error('AvatarNew peer constants import anchor changed upstream.');
  source = source.replace(importLine, "import {NULL_PEER_ID, REPLIES_PEER_ID, HIDDEN_PEER_ID, SERVICE_PEER_ID} from '@appManagers/constants';" + String.fromCharCode(10) + "import HOVIYAT_SERVICE_LOGO from '../hoviyat/assets/hoviyat-logo.svg?url';");
  const avatarMarker = '{[media(), abbreviature()].find(Boolean)}';
  if(!source.includes(avatarMarker)) throw new Error('AvatarNew media/initials slot changed upstream.');
  source = source.replace(avatarMarker, `{props.peerId === SERVICE_PEER_ID ? (
        <img
          class="avatar-photo hoviyat-service-avatar"
          src={HOVIYAT_SERVICE_LOGO}
          alt=""
          aria-hidden="true"
          loading="lazy"
        />
      ) : [media(), abbreviature()].find(Boolean)}`);
  if(!source.includes('hoviyat-service-avatar')) throw new Error('HOVIYAT service avatar was not inserted.');
  return source;
});

patch('src/components/chat/topbarPlates.ts', 'remove sponsored-ad plate from chat UI', (source) => {
  const nl = String.fromCharCode(10);
  const lines = source.split(nl);
  const filtered = lines.filter(line =>
    !line.includes("import createChatSponsoredPlate, {ChatSponsoredPlate} from '@components/chat/topbarSponsored';")
  );
  const updated = filtered.map(line => {
    const trimmed = line.trim();
    if(trimmed === 'sponsored: ChatSponsoredPlate,') return '  sponsored: {setPeerId: (peerId: PeerId) => void},';
    if(trimmed === 'const sponsored = createChatSponsoredPlate(topbar, chat, managers);') return '  const sponsored = {setPeerId: (_peerId: PeerId): void => {}}';
    if(trimmed === 'const all = [requests, actions, automation, live, groupCall, translation, removeFee, sponsored].filter(Boolean);') {
      return '  const all = [requests, actions, automation, live, groupCall, translation, removeFee].filter(Boolean);';
    }
    return line;
  });
  source = updated.join(nl);
  if(source.includes('createChatSponsoredPlate') || source.includes('translation, removeFee, sponsored].filter')) {
    throw new Error('Sponsored chat topbar could not be fully removed.');
  }
  if(!source.includes('export type TopbarPlates') || !source.includes('export function createTopbarPlates')) {
    throw new Error('Topbar module structure was not preserved while removing ads.');
  }
  return source;
});

patch('src/lib/appManagers/appMessagesManager.ts', 'disable Telegram sponsored and system messages in HOVIYAT mode', (source) => {
  const sponsoredMarker = 'public async getSponsoredMessage(peerId: PeerId): Promise<MessagesSponsoredMessages> {';
  if(!source.includes(sponsoredMarker)) throw new Error('Sponsored message manager method anchor changed upstream.');
  source = source.replace(sponsoredMarker, sponsoredMarker + String.fromCharCode(10) + "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return {_:'messages.sponsoredMessagesEmpty'};");

  const serviceMarker = 'private onUpdateServiceNotification = (update: Update.updateServiceNotification) => {';
  if(!source.includes(serviceMarker)) throw new Error('Telegram service notification handler anchor changed upstream.');
  source = source.replace(serviceMarker, serviceMarker + String.fromCharCode(10) + "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;");

  return source;
});

patch('src/components/premium/sponsoredToggle.tsx', 'remove Telegram sponsored-ad opt-in setting', () => `export default function SponsoredToggle(_props: any): null { return null; }`);
patch('src/components/popups/aboutAd.tsx', 'remove Telegram ads explainer popup', () => `export default function showAboutAdPopup(..._args: any[]): void {}`);
patch('src/components/popups/sponsored.ts', 'remove Telegram sponsored message popup', () => `export default function showSponsoredPopup(..._args: any[]): void {}`);
patch('src/components/popups/reportAd.tsx', 'remove only sponsored-ad reporting and preserve user/content reports', (source) => {
  const adStart = source.indexOf('export function showAdReport(');
  const nextExport = source.indexOf('export function showMessageReport(', adStart);
  if(adStart < 0 || nextExport < 0) {
    throw new Error('Could not isolate only the sponsored-ad report entry point.');
  }
  source = source.slice(0, adStart)
    + 'export function showAdReport(..._args: any[]): void {}' + String.fromCharCode(10) + String.fromCharCode(10)
    + source.slice(nextExport);

  if(!source.includes('export default function showReportAdPopup(')
    || !source.includes('reportMessages(peerId, mids')
    || !source.includes('appStoriesManager.report(')
    || !source.includes('reportProfilePhoto(')) {
    throw new Error('Non-ad message, peer, story or profile-photo reports were not preserved.');
  }
  if(source.includes('reportSponsoredMessage(')) {
    throw new Error('Sponsored-ad report transport remains enabled.');
  }
  return source;
});

patch('index.html', 'replace Telegram browser branding with HOVIYAT brand', (source) => {
  source = source.replaceAll('{{title}}', 'هویت');
  source = source.replaceAll('{{description}}', 'پیام‌رسان هویت؛ گفت‌وگو، گروه‌ها و کانال‌ها');
  const hoviyatPublicUrl='https://sadra915.github.io/hoviyat-88143/';
  source = source.replaceAll('{{url}}', hoviyatPublicUrl);
  source = source.replaceAll('{{origin}}', hoviyatPublicUrl);
  if(source.includes('{{url}}')||source.includes('{{origin}}')) throw new Error('Unresolved upstream sharing metadata placeholder in HOVIYAT HTML.');
  source = source.replaceAll('https://telegram.org/apps', '/');
  // Replace all canonical/social origin variants, not only the rel=canonical link.
  // The upstream OpenGraph and Twitter URL tags otherwise continue advertising Telegram.
  source = source.replaceAll('https://web.telegram.org/k/', 'https://sadra915.github.io/hoviyat-88143/');
  source = source.replaceAll('https://web.telegram.org/', 'https://sadra915.github.io/hoviyat-88143/');
  source = source.replace('href="https://web.telegram.org/"', 'href="https://sadra915.github.io/hoviyat-88143/"');
  if(source.includes('https://web.telegram.org/')) {
    throw new Error('Upstream canonical/social metadata remained in the HOVIYAT document.');
  }
  source = source.replaceAll('Get the Telegram app', 'بازگشت به هویت');
  source = source.replace('Please update your browser, or use the Telegram app.', 'لطفاً مرورگر را به‌روز کنید یا از نسخهٔ جدید هویت استفاده کنید.');
  source = source.replace('needs JavaScript. Please turn it on, or use the Telegram app.', 'برای اجرای هویت، JavaScript را فعال کنید.');
  source = source.replace('content="#2d89ef"', 'content="#f47721"');
  source = source.replace('content="#ffffff"', 'content="#f47721"');
  source = source.replace('href="assets/img/favicon-16x16.png?v=jw3mK7G9Ry"', 'href="assets/img/hoviyat-logo.svg"');
  source = source.replace('href="assets/img/favicon-32x32.png?v=jw3mK7G9Ry"', 'href="assets/img/hoviyat-logo.svg"');
  source = source.replace('href="assets/img/favicon.ico?v=jw3mK7G9Ry"', 'href="assets/img/hoviyat-logo.svg"');
  source = source.replace('<link rel="apple-touch-icon" sizes="180x180" href="assets/img/apple-touch-icon.png?v=jw3mK7G9Ry">', '<link rel="apple-touch-icon" sizes="180x180" href="assets/img/hoviyat-logo.svg">');
  const startupGuard = [
    '<script id="hoviyat-startup-guard">',
    '(function(){',
    "var cleanupKey='hoviyat:service-worker-cleanup:v1';",
    "var cleanupPromise=Promise.resolve(false);",
    "try{var cleanupUrl=new URL(location.href);if('serviceWorker' in navigator&&!cleanupUrl.searchParams.has('hv-sw-reset')&&!sessionStorage.getItem(cleanupKey)){cleanupPromise=navigator.serviceWorker.getRegistrations().then(function(registrations){var appPath=new URL('./',document.baseURI);var owned=registrations.filter(function(registration){try{var scope=new URL(registration.scope);return scope.origin===appPath.origin&&appPath.pathname.startsWith(scope.pathname);}catch(_){return false;}});if(!owned.length)return false;return Promise.all(owned.map(function(registration){return registration.unregister();})).then(function(){return 'caches' in window?caches.delete('cachedAssets'):false;}).then(function(){try{sessionStorage.setItem(cleanupKey,'1');}catch(_){}var refreshUrl=new URL(location.href);refreshUrl.searchParams.set('hv-sw-reset','1');location.replace(refreshUrl.toString());return true;});}).catch(function(error){console.warn('[HOVIYAT_SW_CLEANUP_SKIPPED]',error);return false;});}}catch(error){console.warn('[HOVIYAT_SW_CLEANUP_SKIPPED]',error);}",
    "window.__hoviyatCacheResetPromise=cleanupPromise;",
    "var stage='html-ready';",
    "function show(kind,detail){",
    "if(document.getElementById('hoviyat-startup-failure'))return;document.getElementById('hoviyat-startup-loading')?.remove();",
    "var panel=document.createElement('section');panel.id='hoviyat-startup-failure';panel.setAttribute('role','alert');",
    "panel.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:22px;background:#17162b;color:#fff;font-family:system-ui,sans-serif;box-sizing:border-box';",
    "var card=document.createElement('div');card.style.cssText='width:min(100%,440px);padding:24px;border-radius:18px;background:#25223c;border:1px solid #ffffff22;box-shadow:0 16px 48px #0006;direction:rtl;text-align:right';",
    "var title=document.createElement('h2');title.textContent='هویت کامل اجرا نشد';title.style.cssText='margin:0 0 12px;font-size:20px';",
    "var message=document.createElement('p');message.textContent='برنامه در مرحله راه‌اندازی متوقف شده است. جزئیات خطا برای عیب‌یابی ثبت شده‌اند.';message.style.cssText='line-height:1.9;margin:0 0 10px';",
    "var detailNode=document.createElement('pre');detailNode.textContent=['مرحله: '+(window.__hoviyatBootStage||stage),kind,String(detail||'بدون جزئیات')].join(String.fromCharCode(10));detailNode.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;direction:ltr;text-align:left;background:#100f20;padding:12px;border-radius:10px;font:12px/1.6 monospace;max-height:34vh;overflow:auto';",
    "var retry=document.createElement('button');retry.type='button';retry.textContent='تلاش دوباره';retry.style.cssText='border:0;border-radius:10px;padding:12px 20px;background:#f47721;color:white;font-size:15px;font-weight:700;margin-top:12px';retry.addEventListener('click',function(){window.location.reload();});",
    "card.append(title,message,detailNode,retry);panel.append(card);document.body.append(panel);",
    "console.error('[HOVIYAT_STARTUP_FAILURE]',kind,detail,window.__hoviyatBootStage||stage);",
    "}",
    "window.addEventListener('hoviyat:boot-stage',function(event){stage=String(event.detail||stage);var label=document.getElementById('hoviyat-startup-stage');if(label)label.textContent='مرحله راه‌اندازی: '+stage;if(stage==='ui-mounted'){document.getElementById('hoviyat-startup-loading')?.remove();document.getElementById('hoviyat-startup-failure')?.remove();}});",
    "window.addEventListener('error',function(event){show('JavaScript',String(event.message||'Script error')+' '+String(event.filename||'')+':'+String(event.lineno||''));});",
    "window.addEventListener('unhandledrejection',function(event){var reason=event.reason;show('Promise',reason&&reason.stack||reason&&reason.message||reason);});",
    "window.setTimeout(function(){if((window.__hoviyatBootStage||'')!=='ui-mounted')show('Startup timeout','رابط اصلی تا ۳۵ ثانیه mount نشد. مرحله آخر: '+(window.__hoviyatBootStage||stage));},35000);",
    '})();',
    '</script>'
  ].join(String.fromCharCode(10));
  const startupLoader = [
    '<div id="hoviyat-startup-loading" role="status" aria-live="polite">',
    '  <div class="hoviyat-startup-card">',
    '    <div class="hoviyat-startup-mark">ه</div>',
    '    <strong>هویت</strong>',
    '    <span>در حال راه‌اندازی پیام‌رسان…</span>',
    '    <small id="hoviyat-startup-stage">مرحله راه‌اندازی: آماده‌سازی صفحه</small>',
    '    <div class="hoviyat-startup-spinner" aria-hidden="true"></div>',
    '  </div>',
    '</div>'
  ].join(String.fromCharCode(10));
  if(!/<body[^>]*>/i.test(source)) throw new Error('HTML body mount anchor missing for startup fallback.');
  source = source.replace(/<body([^>]*)>/i, '<body$1>' + String.fromCharCode(10) + startupLoader);
  const startupTheme = [
    '<style id="hoviyat-brand-theme">',
    ':root{--primary-color:#f47721;--primary-color-rgb:244,119,33;--link-color:#f47721;--brand-color:#f47721}',
    '.hoviyat-service-avatar{width:100%;height:100%;object-fit:contain;background:#f47721;border-radius:50%;padding:10%;box-sizing:border-box}',
    '#hoviyat-startup-loading{position:fixed;inset:0;z-index:2147482000;display:grid;place-items:center;padding:24px;box-sizing:border-box;background:radial-gradient(ellipse at 50% 20%,#2b274d 0%,#15172d 58%,#101322 100%);color:#fff;font-family:system-ui,sans-serif;direction:rtl;text-align:center}',
    '.hoviyat-startup-card{width:min(100%,360px);display:grid;justify-items:center;gap:12px;padding:28px 22px;border:1px solid #ffffff20;border-radius:24px;background:#ffffff0b;box-shadow:0 18px 60px #0005;backdrop-filter:blur(14px)}',
    '.hoviyat-startup-mark{width:58px;height:58px;display:grid;place-items:center;border-radius:20px;background:#f47721;color:#fff;font-size:33px;font-weight:900;box-shadow:0 8px 26px #f4772155}',
    '.hoviyat-startup-card strong{font-size:23px}.hoviyat-startup-card span{font-size:14px;color:#e4e6f4}.hoviyat-startup-card small{max-width:100%;overflow-wrap:anywhere;color:#b8bed2;font-size:11px;direction:ltr}',
    '.hoviyat-startup-spinner{width:25px;height:25px;border:3px solid #ffffff35;border-top-color:#f47721;border-radius:50%;animation:hoviyat-spin .85s linear infinite}',
    '@keyframes hoviyat-spin{to{transform:rotate(360deg)}}',
    '</style>'
  ].join(String.fromCharCode(10));
  source = source.replace('</head>', startupTheme + startupGuard + String.fromCharCode(10) + '  </head>');
  if(!source.includes('id="hoviyat-startup-loading"')) throw new Error('HOVIYAT startup fallback loader was not inserted.');
  return source;
});


patch('src/lang.ts', 'rebrand active English UI copy and remove upstream Telegram destinations', (source) => {
  const appNameMarker = "  'AppName': 'Telegram',";
  if(!source.includes(appNameMarker)) throw new Error('The active English AppName locale marker changed upstream.');
  const lines = source.split(String.fromCharCode(10));
  let rewrittenValues = 0;
  const output = lines.map((line) => {
    if(line.trimStart().startsWith('//')) return line;
    const colon = line.indexOf(": ");
    if(colon < 0) return line;
    const quote = line[colon + 2];
    if(quote !== "'" && quote !== '"') return line;
    const close = line.lastIndexOf(quote);
    if(close <= colon + 2) return line;
    const suffix = line.slice(close + 1).trim();
    if(suffix !== '' && suffix !== ',') return line;
    let value = line.slice(colon + 3, close);
    const before = value;
    value = value.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (whole, label, url) =>
      /telegram\.org|t\.me|telegram\.me|telegram\.dog/i.test(url) ? label : whole
    );
    value = value.replace(/https?:\/\/\S*/gi, (url) =>
      /telegram\.org|t\.me|telegram\.me|telegram\.dog/i.test(url) ? '' : url
    );
    value = value.replace(/t\.me\/[A-Za-z0-9_./-]+/gi, 'HOVIYAT public link');
    value = value.replace(/telegram/gi, 'HOVIYAT');
    const key = line.slice(0, colon).trim().replace(/^'/, '').replace(/'$/, '');
    if(key === 'ChatAutomation.Title') value = 'Chat automation is not available yet.';
    if(key === 'ChatAutomation.ProfileLabel') value = 'Chat automation (unavailable)';
    if(key === 'ChatAutomation.ProfileDescription') value = 'HOVIYAT bot automation is not enabled in this build.';
    if(key === 'ChatAutomation.HeroTitle') value = 'Bot automation is not available yet.';
    if(key === 'ChatAutomation.HeroDescription') value = 'HOVIYAT bot services are not enabled in this build.';
    if(key === 'ChatAutomation.ChooseBot') value = 'HOVIYAT bot services are not available yet.';
    if(key === 'ChatAutomation.BotDescription') value = 'Bot automation is not available in this HOVIYAT build yet.';
    if(key === 'AgeVerification.Text') value = 'Age verification is not available in this HOVIYAT build. Age-gated content remains unavailable until an HOVIYAT verification provider is deployed.';
    if(key === 'AgeVerification.TextGB') value = 'Age verification is not available in this HOVIYAT build. Age-gated content remains unavailable until an HOVIYAT verification provider is deployed.';
    if(key === 'AgeVerification.Action') value = 'Close';
    if(key === 'AgeVerification.Failed') value = 'Age verification is not available in this HOVIYAT build.';
    if(key === 'EditBot.Buttons.Caption') value = 'Bot management is not available in this HOVIYAT build yet.';
    if(key === 'Ads.Reported') value = 'Sponsored advertising is disabled in HOVIYAT.';
    if(key === 'RevenueSharingAdsInfo4SubtitleLearnMore1') value = '';
    if(value !== before) rewrittenValues++;
    return line.slice(0, colon + 3) + value + line.slice(close);
  });
  let updated = output.join(String.fromCharCode(10));
  updated = updated.replace("  'AppName': 'HOVIYAT',", "  'AppName': 'هویت',\n  'HOVIYAT.PhoneDiscovery': 'Let people who have your number find you',\n  'HOVIYAT.PhoneDiscoveryDescription': 'Off by default. Your phone number is not shown to other users.'");
  updated = updated.replace("  'HOVIYAT.PhoneDiscoveryDescription': 'Off by default. Your phone number is not shown to other users.'", [
    "  'HOVIYAT.PhoneDiscoveryDescription': 'Off by default. Your phone number is not shown to other users. Phone numbers are not verified by SMS.',",
    "  'HOVIYAT.SyncPhoneContacts': 'Sync phone contacts',"
  ].join(String.fromCharCode(10)));
  if(rewrittenValues < 20) throw new Error('Expected broad locale branding changes; only ' + rewrittenValues + ' values changed.');
  if(updated.includes('https://telegram.org') || updated.includes('https://t.me/')) {
    throw new Error('A user-facing Telegram destination remains in the locale dictionary.');
  }
  return updated;
});


patch('src/langSign.ts', 'rebrand the dedicated login and recovery copy', (source) => {
  const lines=source.split(String.fromCharCode(10));
  let changed=0;
  const output=lines.map((line)=>{
    if(line.trimStart().startsWith('//')) return line;
    const colon=line.indexOf(": ");
    if(colon<0) return line;
    const quote=line[colon+2];
    if(quote!=="'" && quote!=='"') return line;
    const close=line.lastIndexOf(quote);
    if(close<=colon+2) return line;
    const suffix=line.slice(close+1).trim();
    if(suffix!=='' && suffix!==',') return line;
    const before=line.slice(colon+3,close);
    const after=before.replace(/Telegram/gi,'HOVIYAT').replace(/t\.me\/[A-Za-z0-9_./-]+/gi,'HOVIYAT public link');
    if(after!==before) changed++;
    return line.slice(0,colon+3)+after+line.slice(close);
  });
  const updated=output.join(String.fromCharCode(10));
  if(changed<6) throw new Error('Expected to rebrand login and recovery strings; changed only '+changed);
  if(updated.includes('Telegram') || updated.includes('telegram')) throw new Error('Login dictionary still contains Telegram user-facing copy.');
  return updated;
});


patch('src/lib/langPack.ts', 'rebrand downloaded locale strings at the final display formatter', (source) => {
  const marker = '    const result = superFormatter(input, args);';
  if(!source.includes(marker)) throw new Error('The active language formatter changed upstream.');
  const replacement = [
    "    // HOVIYAT: downloaded translation packs must use our product identity too.",
    "    if(typeof input === 'string') {",
    "      input = input",
    "        .replace(/\\[([^\\]]+)\\]\\((?:https?:\\/\\/)?(?:telegram\\.org|t\\.me|telegram\\.me|telegram\\.dog)[^)]*\\)/gi, '$1')",
    "        .replace(/https?:\\/\\/(?:telegram\\.org|t\\.me|telegram\\.me|telegram\\.dog)\\S*/gi, '')",
    "        .replace(/تلگرام|تليجرام|تلغرام|تيليجرام|تليغرام/gi, 'هویت')",
    "        .replace(/Телеграм/gi, 'HOVIYAT')",
    "        .replace(/\\bTelegram\\b/gi, 'HOVIYAT');",
    "    }"
  ].join(String.fromCharCode(10)) + String.fromCharCode(10) + marker;
  return source.replace(marker, replacement);
});


patch('src/components/popups/ageVerification.tsx', 'do not redirect age verification to TelegramAge bot', (source) => {
  const variable = '  let switchedToWebApp = false;\n';
  if(!source.includes(variable)) throw new Error('Age verification state marker changed upstream.');
  source=source.replace(variable,'');
  const start=source.indexOf('  const handleVerify = async() => {');
  const end=source.indexOf('\n  };',start);
  if(start<0||end<0) throw new Error('Age verification handler anchor missing.');
  source=source.slice(0,start)+[
    '  const handleVerify = async() => {',
    '    options.onVerify(false);',
    '    setShow(false);',
    '  };'
  ].join('\n')+source.slice(end+5);
  const closeMarker='onClose={() => !switchedToWebApp && options.onClose?.()}';
  if(!source.includes(closeMarker)) throw new Error('Age verification close handler changed upstream.');
  return source.replace(closeMarker,'onClose={() => options.onClose?.()}');
});


patch('src/components/sidebarLeft/tabs/privacyAndSecurity.tsx', 'add explicit opt-in HOVIYAT phone discoverability privacy control', (source) => {
  const marker = [
    "        renderComponent({",
    "          element: privacyContent,"
  ].join('\n');
  if(!source.includes(marker)) throw new Error('Privacy settings render anchor changed upstream.');
  const setup = [
    "        const phoneDiscoverySignal = createSignal(false);",
    "        let updatePhoneDiscoverability: (enabled: boolean) => Promise<void> = async() => {};",
    "        if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "          try {",
    "            const {hoviyatSupabase} = await import('../../../hoviyat/supabaseClient');",
    "            const {data, error} = await hoviyatSupabase.rpc('get_my_phone_discoverability');",
    "            if(error) throw error;",
    "            phoneDiscoverySignal[1](Boolean(data));",
    "            updatePhoneDiscoverability = async(enabled: boolean) => {",
    "              const previous = phoneDiscoverySignal[0]();",
    "              phoneDiscoverySignal[1](enabled);",
    "              const {error: saveError} = await hoviyatSupabase.rpc('set_my_phone_discoverability', {p_enabled: enabled});",
    "              if(saveError) {",
    "                phoneDiscoverySignal[1](previous);",
    "                toastError(saveError as unknown as ApiError, 'HOVIYAT phone discoverability save error');",
    "              }",
    "            };",
    "          } catch(error) {",
    "            toastError(error as unknown as ApiError, 'HOVIYAT phone discoverability load error');",
    "          }",
    "        }",
    ""
  ].join('\n');
  source = source.replace(marker, setup + marker);
  const component = [
    "          Component: () => (",
    "            <For each={rows}>{(row) => (",
    "              <Row clickable={row.clickable}>",
    "                <Row.Title>{row.title}</Row.Title>",
    "                <Row.Subtitle>{rowsByKeys[row.key][0]()}</Row.Subtitle>",
    "              </Row>",
    "            )}</For>",
    "          ),"
  ].join('\n');
  const replacement = [
    "          Component: () => (",
    "            <>",
    "              <Show when={import.meta.env.VITE_HOVIYAT_MODE === 'true'}>",
    "                <Row>",
    "                  <Row.CheckboxFieldToggle>",
    "                    <CheckboxFieldTsx signal={phoneDiscoverySignal} toggle onChange={updatePhoneDiscoverability} />",
    "                  </Row.CheckboxFieldToggle>",
    "                  <Row.Title>{i18n('HOVIYAT.PhoneDiscovery')}</Row.Title>",
    "                  <Row.Subtitle>{i18n('HOVIYAT.PhoneDiscoveryDescription')}</Row.Subtitle>",
    "                </Row>",
    "              </Show>",
    "              <For each={rows}>{(row) => (",
    "                <Row clickable={row.clickable}>",
    "                  <Row.Title>{row.title}</Row.Title>",
    "                  <Row.Subtitle>{rowsByKeys[row.key][0]()}</Row.Subtitle>",
    "                </Row>",
    "              )}</For>",
    "            </>",
    "          ),"
  ].join('\n');
  if(!source.includes(component)) throw new Error('Privacy settings list component anchor changed upstream.');
  source = source.replace(component, replacement);
  if(!source.includes('get_my_phone_discoverability') || !source.includes('set_my_phone_discoverability')
    || !source.includes('HOVIYAT.PhoneDiscovery')) {
    throw new Error('HOVIYAT phone discoverability privacy row was not installed.');
  }
  return source;
});



patch('src/components/sidebarLeft/tabs/privacyAndSecurity.tsx', 'hide unsupported Telegram-only security/settings controls in HOVIYAT', (source) => {
  const sub = "      const SUBTITLE: LangPackKey = 'Loading';";
  if(!source.includes(sub)) throw new Error('Privacy settings build anchor changed upstream.');
  source = source.replace(sub, sub + "\n      const isHoviyatMode = import.meta.env.VITE_HOVIYAT_MODE === 'true';\n      if(isHoviyatMode) setNewChatsHidden(true);");

  source = source.replace(
    "const [websitesHidden, setWebsitesHidden] = createSignal(false);",
    "const [websitesHidden, setWebsitesHidden] = createSignal(import.meta.env.VITE_HOVIYAT_MODE === 'true');"
  );
  source = source.replace(
    "const [passkeysHidden, setPasskeysHidden] = createSignal(false);",
    [
      "const [passkeysHidden, setPasskeysHidden] = createSignal(import.meta.env.VITE_HOVIYAT_MODE === 'true');",
      "const screenshotShieldSignal = createSignal(false);",
      "const [screenshotShieldSubtitle, setScreenshotShieldSubtitle] = createSignal<JSX.Element>('در حال بررسی وضعیت محافظت…');",
      "let screenshotShieldSaving = false;",
      "const updateHoviyatScreenshotShield = async(enabled: boolean) => {",
      "  if(screenshotShieldSaving) return;",
      "  screenshotShieldSaving = true;",
      "  try {",
      "    const {setScreenshotShield} = await import('../../../hoviyat/deviceSecurity');",
      "    const state = await setScreenshotShield(enabled);",
      "    screenshotShieldSignal[1](state.enabled);",
      "    setScreenshotShieldSubtitle(state.nativeProtected ? 'محافظت سطح اندروید فعال است؛ اسکرین‌شات و ضبط صفحه مسدود می‌شوند.' : 'وب: فقط پوشاندن صفحه هنگام خروج؛ جلوگیری از عکس‌برداری تضمین نمی‌شود.');",
      "  } catch(error) {",
      "    screenshotShieldSignal[1](!enabled);",
      "    toastError(error as unknown as ApiError, 'HOVIYAT screenshot shield save error');",
      "  } finally { screenshotShieldSaving = false; }",
      "};",
      "const loadHoviyatScreenshotShield = async() => {",
      "  try {",
      "    const {getScreenshotShieldState} = await import('../../../hoviyat/deviceSecurity');",
      "    const state = await getScreenshotShieldState();",
      "    screenshotShieldSignal[1](state.enabled);",
      "    setScreenshotShieldSubtitle(state.nativeProtected ? 'محافظت سطح سیستم عامل فعال است.' : 'وب: فقط پوشاندن صفحه در پس‌زمینه؛ جلوگیری قطعی از عکس‌برداری ممکن نیست.');",
      "  } catch(error) {",
      "    screenshotShieldSignal[1](true);",
      "    setScreenshotShieldSubtitle('وضعیت تنظیمات دریافت نشد؛ محافظت هنگام راه‌اندازی به‌صورت fail-closed اعمال شده است.');",
      "    toastError(error as unknown as ApiError, 'HOVIYAT screenshot shield load error');",
      "  }",
      "};"
    ].join('\n')
  );

  const websitesCall = "        promises.push(updateActiveWebsites(p.webAuthorizations));";
  if(!source.includes(websitesCall)) throw new Error('Web session list request anchor changed upstream.');
  source = source.replace(websitesCall, "        if(!isHoviyatMode) promises.push(updateActiveWebsites(p.webAuthorizations));");

  const passkeysCall = "        updatePasskeys();";
  if(!source.includes(passkeysCall)) throw new Error('Passkey list request anchor changed upstream.');
  source = source.replace(passkeysCall, "        if(!isHoviyatMode) updatePasskeys();");

  const sessionsEnd = [
    '          middleware: tab.middlewareHelper.get()',
    '        });',
    '',
    '        const setBlockedCount = (count: number) => {'
  ].join('\n');
  if(!source.includes(sessionsEnd)) throw new Error('Security settings sessions render end anchor changed upstream.');
  source = source.replace(sessionsEnd, sessionsEnd.replace('        const setBlockedCount', '        if(isHoviyatMode) void loadHoviyatScreenshotShield();\n\n        const setBlockedCount'));

  const passwordCall = "        tab.managers.passwordManager.getState().then(applyPasswordState);";
  if(!source.includes(passwordCall)) throw new Error('Telegram 2FA password state request anchor changed upstream.');
  source = source.replace(passwordCall, "        if(!isHoviyatMode) tab.managers.passwordManager.getState().then(applyPasswordState);");

  const passkeyRow = "                <Row.Icon icon=\"faceid_filled\" />\n                <Row.Title>{i18n('Privacy.Passkeys')}</Row.Title>\n                <Row.Subtitle>{passkeysSubtitle()}</Row.Subtitle>\n              </Row>";
  if(!source.includes(passkeyRow)) throw new Error('Passkey row insertion anchor changed upstream.');
  source = source.replace(passkeyRow, passkeyRow + '\n' + "              <Show when={isHoviyatMode}>\n                <Row>\n                  <Row.CheckboxFieldToggle>\n                    <CheckboxFieldTsx signal={screenshotShieldSignal} toggle onChange={updateHoviyatScreenshotShield} />\n                  </Row.CheckboxFieldToggle>\n                  <Row.Title>محافظت از تصویر صفحه</Row.Title>\n                  <Row.Subtitle>{screenshotShieldSubtitle()}</Row.Subtitle>\n                </Row>\n              </Show>");

  const twoFactorRow = "              <Row clickable={() => {\n                if(twoFactorFrozen()) return;";
  if(!source.includes(twoFactorRow)) throw new Error('Two-factor row anchor changed upstream.');
  source = source.replace(twoFactorRow, "              <Row classList={{hide: isHoviyatMode}} clickable={() => {\n                if(twoFactorFrozen()) return;");

  const callRow = "        addRow('inputPrivacyKeyPhoneCall', i18n('WhoCanCallMe'), () => {";
  if(!source.includes(callRow)) throw new Error('Call privacy row anchor changed upstream.');
  source = source.replace(callRow, "        if(!isHoviyatMode) addRow('inputPrivacyKeyPhoneCall', i18n('WhoCanCallMe'), () => {");

  for(const key of ['inputPrivacyKeyBirthday','inputPrivacyKeyStarGiftsAutoSave','inputPrivacyKeySavedMusic']) {
    const line=source.split('\n').find(value=>value.trimStart().startsWith("addRow('"+key+"',"));
    if(!line) throw new Error('Unsupported privacy row anchor missing: '+key);
    source=source.replace(line,line.replace("addRow(","if(!isHoviyatMode) addRow("));
  }

  const premium="const isPremiumFeaturesHidden = await apiManagerProxy.isPremiumFeaturesHidden();";
  if(!source.includes(premium)) throw new Error('Premium privacy controls anchor changed upstream.');
  source=source.replace(premium,"const isPremiumFeaturesHidden = isHoviyatMode || await apiManagerProxy.isPremiumFeaturesHidden();");

  const contactSection='<Section name="Contacts" caption="SuggestContactsInfo">';
  if(!source.includes(contactSection)) throw new Error('Top peers settings section anchor changed upstream.');
  source=source.replace(contactSection,`<Section name="Contacts" caption="SuggestContactsInfo" classList={{hide: import.meta.env.VITE_HOVIYAT_MODE === 'true'}}>`);

  const accountSection='<Section name="DeleteAccountTitle" caption="DeleteAccountHelp">';
  if(!source.includes(accountSection)) throw new Error('Account deletion TTL section anchor changed upstream.');
  source=source.replace(accountSection,`<Section name="DeleteAccountTitle" caption="DeleteAccountHelp" classList={{hide: import.meta.env.VITE_HOVIYAT_MODE === 'true'}}>`);

  for(const [label,call] of [
    ['web authorizations',"if(!isHoviyatMode) promises.push(updateActiveWebsites(p.webAuthorizations));"],
    ['passkeys',"if(!isHoviyatMode) updatePasskeys();"],
    ['Telegram two-step password state',"if(!isHoviyatMode) tab.managers.passwordManager.getState().then(applyPasswordState);"]
  ]) {
    if(!source.includes(call)) throw new Error('Unsupported security manager is not guarded in HOVIYAT mode: '+label);
  }
  return source;
});



patch('src/lib/rootScope.ts', 'keep HOVIYAT root-scope events local and never forward to the disabled MTProto worker', (source) => {
  const marker = "      super.dispatchEvent(e, ...args);";
  if(!source.includes(marker)) throw new Error('RootScope dispatch override anchor changed upstream.');
  const forwarded = [
    marker,
    "      if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;",
    "      (async() => {",
    "        const accountNumber = this.managers ? await this.managers.apiManager.getAccountNumber() : undefined;",
    "        MTProtoMessagePort.getInstance().invokeVoid('event', {",
    "          name: e as string,",
    "          args,",
    "          accountNumber",
    "        });",
    "      })();"
  ].join('\n');
  const original = [
    marker,
    "      (async() => {",
    "        const accountNumber = this.managers ? await this.managers.apiManager.getAccountNumber() : undefined;"
  ].join('\n');
  if(!source.includes(original)) throw new Error('RootScope MTProto event forwarding block changed upstream.');
  source = source.replace(original, [
    marker,
    "      if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;",
    "      (async() => {",
    "        const accountNumber = this.managers ? await this.managers.apiManager.getAccountNumber() : undefined;"
  ].join('\n'));

  const accountMarker = "    super.dispatchEvent(name, ...args);\n    MTProtoMessagePort.getInstance().invokeVoid('event', {name, args, accountNumber});";
  if(!source.includes(accountMarker)) throw new Error('RootScope per-account MTProto event forwarding block changed upstream.');
  source = source.replace(accountMarker, [
    "    super.dispatchEvent(name, ...args);",
    "    if(import.meta.env.VITE_HOVIYAT_MODE !== 'true') {",
    "      MTProtoMessagePort.getInstance().invokeVoid('event', {name, args, accountNumber});",
    "    }"
  ].join('\n'));
  if(!source.includes("if(import.meta.env.VITE_HOVIYAT_MODE === 'true') return;")
    || !source.includes("if(import.meta.env.VITE_HOVIYAT_MODE !== 'true') {")) {
    throw new Error('HOVIYAT local event-only RootScope mode was not installed.');
  }
  return source;
});


patch('src/components/sidebarLeft/tabs/settings.tsx', 'preserve original Web K Mini App UI and route Premium/Stars through HOVIYAT commerce', (source) => {
  const marker = "import {isWalletAvailable, isWalletReleased} from '@lib/wallet/release';";
  if(!source.includes(marker)) throw new Error('Settings imports anchor changed upstream.');
  source = source.replace(marker, marker + "\nimport {openHoviyatPremium} from '@/hoviyat/premiumUi';");

  const profileRow = "          <Row clickable={onDevicesClick}>";
  if(!source.includes(profileRow)) throw new Error('Settings devices row anchor changed upstream.');
  const premiumAction = "<Row clickable={() => hotReloadGuard.showPremiumPopup()}>";
  if(!source.includes(premiumAction)) throw new Error('Settings Premium row anchor changed upstream.');
  source = source.replace(premiumAction, "<Row clickable={() => void openHoviyatPremium()}>");

  const starsAction = "<Row clickable={() => hotReloadGuard.showStarsPopup()}>";
  if(!source.includes(starsAction)) throw new Error('Settings Stars row anchor changed upstream.');
  source = source.replace(starsAction, "<Row clickable={() => void import('@/hoviyat/premiumUi').then(({openHoviyatPremium}) => openHoviyatPremium())}>");

  if(source.includes("hotReloadGuard.showPremiumPopup()") || source.includes("hotReloadGuard.showStarsPopup()")) {
    throw new Error('A settings row still opens a Telegram-owned Premium/Stars popup in HOVIYAT mode.');
  }
  return source;
});

patch('src/components/sidebarLeft/tabs/session.tsx', 'hide call and secret-chat toggles without HOVIYAT native service infrastructure', (source) => {
  const component = "  const authorization = () => tab.payload.authorization;";
  if(!source.includes(component)) throw new Error('Session tab authorization anchor changed upstream.');
  source = source.replace(component, component + "\n  const isHoviyatMode = import.meta.env.VITE_HOVIYAT_MODE === 'true';");

  const open = '      <Section name="AuthSessions.View.AcceptTitle">';
  const close = [
    "      </Section>",
    "",
    "      <Show when={canTerminate()}>"
  ].join('\n');
  if(!source.includes(open) || !source.includes(close)) {
    throw new Error('Session call/secret-chat settings section changed upstream.');
  }
  source = source.replace(open, "      <Show when={!isHoviyatMode}>\n" + open);
  source = source.replace(close, "      </Section>\n      </Show>\n\n      <Show when={canTerminate()}>");
  if(!source.includes('<Show when={!isHoviyatMode}>') || !source.includes('AuthSessions.View.AcceptIncomingCalls')) {
    throw new Error('HOVIYAT session transport controls were not safely gated.');
  }
  return source;
});

patch('src/components/sidebarLeft/tabs/contacts.tsx', 'request Android phonebook access only after an explicit sync tap', (source) => {
  const marker = "import ContactsList from '@components/sidebarLeft/contactsList';";
  if(!source.includes(marker)) throw new Error('Contacts tab import anchor changed upstream.');
  source = source.replace(marker, marker + "\nimport toastError from '@components/toastError';");
  const header = "    tab.header.append(sortButton);";
  if(!source.includes(header)) throw new Error('Contacts header sort button anchor changed upstream.');
  source = source.replace(header, [
    header,
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true' && (window as any).Capacitor?.isNativePlatform?.()) {",
    "      const syncButton = ButtonIcon('refresh sidebar-header-right', {noRipple: true, ariaLabel: 'HOVIYAT.SyncPhoneContacts'});",
    "      attachClickEvent(syncButton, () => {",
    "        if(syncButton.disabled) return;",
    "        syncButton.disabled = true;",
    "        (tab.managers.appUsersManager as any).syncPhoneContacts()",
    "          .then(() => window.dispatchEvent(new Event('hoviyat_contacts_updated')))",
    "          .catch((error: unknown) => toastError(error as ApiError, 'HOVIYAT contacts sync error'))",
    "          .finally(() => syncButton.disabled = false);",
    "      }, {listenerSetter: tab.listenerSetter});",
    "      tab.header.append(syncButton);",
    "    }"
  ].join('\n'));
  if(!source.includes('syncPhoneContacts()') || !source.includes('hoviyat_contacts_updated')) {
    throw new Error('Explicit phonebook sync control was not inserted.');
  }
  return source;
});

patch('src/components/sidebarLeft/contactsList.tsx', 'reload contacts after explicit HOVIYAT phonebook matching', (source) => {
  const marker = "  createEffect(on(() => props.query, () => load()));";
  if(!source.includes(marker)) throw new Error('Contacts list reactive reload anchor changed upstream.');
  return source.replace(marker, [
    "  listenerSetter.add(window)('hoviyat_contacts_updated', () => load(true));",
    marker
  ].join('\n'));
});

patch('src/components/sidebarLeft/tabs/chatAutomation.tsx', 'disable upstream bot automation UI until HOVIYAT bot backend exists', (source) => {
  const marker='export default function ChatAutomationTab() {';
  if(!source.includes(marker)) throw new Error('Chat automation tab entry point changed upstream.');
  const injected = [
    marker,
    "  if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "    return <div class=\"hoviyat-feature-disabled\" style=\"padding:24px;\">{i18n('ChatAutomation.BotDescription')}</div>;",
    "  }"
  ].join('\n');
  source=source.replace(marker,injected);
  const link="  learnMoreAnchor.href = 'https://telegram.org';";
  if(!source.includes(link)) throw new Error('Chat automation external link changed upstream.');
  source=source.replace(link, [
    "  learnMoreAnchor.href = '#';",
    "  learnMoreAnchor.hidden = true;",
    "  learnMoreAnchor.addEventListener('click', (event) => event.preventDefault());"
  ].join('\n'));
  return source;
});


patch('src/helpers/updateColumnWidths.ts', 'remove fixed 8px top/bottom outer gutter in HOVIYAT handheld layout', (source) => {
  const marker = 'const PAGE_CHATS_PADDING_CHAT_HANDHELD = 8;';
  if(!source.includes(marker)) throw new Error('Handheld chat padding constant changed upstream.');
  return source.replace(marker, 'const PAGE_CHATS_PADDING_CHAT_HANDHELD = 0;');
});

patch('src/index.ts', 'track the Android WebView visual viewport to prevent permanent top/bottom gaps', (source) => {
  const viewportMode = 'let setViewportVH = false/* , hasFocus = false */;';
  if(!source.includes(viewportMode)) throw new Error('Viewport mode initializer changed upstream.');
  source = source.replace(
    viewportMode,
    "let setViewportVH = import.meta.env.VITE_HOVIYAT_MODE === 'true' && /Android/i.test(navigator.userAgent);"
  );

  const bindMarker = [
    "    win.addEventListener('resize', setVH);",
    "    setVH();"
  ].join('\n');
  if(!source.includes(bindMarker)) throw new Error('Viewport resize binding anchor changed upstream.');
  source = source.replace(
    bindMarker,
    [
      "    win.addEventListener('resize', setVH);",
      "    if(setViewportVH && w !== win && 'addEventListener' in w) {",
      "      (w as VisualViewport).addEventListener('resize', setVH);",
      "    }",
      "    setVH();"
    ].join('\n')
  );
  return source;
});



patch('src/components/sidebarLeft/tabs/background.tsx', 'use private HOVIYAT Storage for the existing Telegram wallpaper upload flow', (source) => {
  const importMarker = "import ChatBackgroundStore from '@lib/chatBackgroundStore';";
  if(!source.includes(importMarker)) throw new Error('Chat background store import anchor changed upstream.');
  source = source.replace(importMarker, importMarker + "\nimport {prepareHoviyatWallPaperUpload} from '../../../hoviyat/themesManager';");

  const uploadCall = '    const wallPaper = await managers.appDocsManager.prepareWallPaperUpload(file);';
  if(!source.includes(uploadCall)) throw new Error('Wallpaper preparation call anchor changed upstream.');
  source = source.replace(uploadCall, [
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "      const wallPaper = await prepareHoviyatWallPaperUpload(file);",
    "      return {wallPaper, file};",
    "    }",
    uploadCall
  ].join('\n'));

  const noDocument = '      if(!doc) {\n        onReady();\n        return;\n      }';
  if(!source.includes(noDocument)) throw new Error('Wallpaper no-document render anchor changed upstream.');
  source = source.replace(noDocument, [
    "      if(!doc) {",
    "        onReady((wallPaper as any).hoviyat_url);",
    "        return;",
    "      }"
  ].join('\n'));
  return source;
});

patch('src/components/popups/chatWallPaperPreview.tsx', 'clean up cancelled HOVIYAT wallpaper uploads through Storage', (source) => {
  const importMarker = "import ChatBackgroundStore from '@lib/chatBackgroundStore';";
  if(!source.includes(importMarker)) throw new Error('Wallpaper preview storage import anchor changed upstream.');
  source = source.replace(importMarker, importMarker + "\nimport {discardHoviyatWallPaperUpload} from '../../hoviyat/themesManager';");

  const discardCall = '  managers.appDocsManager.discardWallPaperUpload(wallPaper.id).catch(noop);';
  if(!source.includes(discardCall)) throw new Error('Wallpaper discard call anchor changed upstream.');
  source = source.replace(discardCall, [
    "  if((wallPaper as any).hoviyat_asset_id) {",
    "    discardHoviyatWallPaperUpload(wallPaper).catch(noop);",
    "  } else {",
    discardCall,
    "  }"
  ].join('\n'));
  return source;
});


patch('src/components/popups/stars.tsx', 'use HOVIYAT Stars ledger and top-up requests inside the native Stars popup', (source) => {
  const importMarker = "import wrapLocalSticker from '@components/wrappers/localSticker';";
  if(!source.includes(importMarker)) throw new Error('Stars local sticker import anchor changed upstream.');
  source = source.replace(importMarker, importMarker + "\nimport {hoviyatSupabase} from '../../hoviyat/supabaseClient';");

  const clickAnchor = "                  busy = true;\n\n                  const purpose: InputStorePaymentPurpose =";
  if(!source.includes(clickAnchor)) throw new Error('Stars purchase click anchor changed upstream.');
  const hoviyatBranch = [
    "                  busy = true;",
    "                  if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "                    try {",
    "                      if(options.giftPeerId) {",
    "                        const recipientUuid = await (managers.appUsersManager as any).getHoviyatUserUuid(Number(options.giftPeerId));",
    "                        const {error} = await hoviyatSupabase.rpc('transfer_hoviyat_stars', {",
    "                          p_recipient_id: recipientUuid,",
    "                          p_amount: Number(option.stars),",
    "                          p_note: 'هدیه استارز از پنجره Stars هویت',",
    "                          p_operation_id: crypto.randomUUID()",
    "                        });",
    "                        if(error) throw error;",
    "                        toastNew({langPackKey: 'HOVIYAT.StarsSent'});",
    "                        options.onTopup?.(Number(option.stars));",
    "                      } else {",
    "                        const packageKey = String((option as any).hoviyat_package_key || option.store_product || '');",
    "                        if(!packageKey) throw new Error('HOVIYAT_STARS_PACKAGE_KEY_MISSING');",
    "                        const {error} = await hoviyatSupabase.rpc('create_hoviyat_stars_topup_request', {",
    "                          p_package_key: packageKey,",
    "                          p_note: 'درخواست شارژ از پنجره Stars هویت'",
    "                        });",
    "                        if(error) throw error;",
    "                        toastNew({langPackKey: 'HOVIYAT.StarsTopupRequested'});",
    "                      }",
    "                    } catch(error) {",
    "                      console.warn('[HOVIYAT] Stars operation failed:', error);",
    "                      toastNew({langPackKey: 'Error.AnError'});",
    "                    } finally {",
    "                      busy = false;",
    "                    }",
    "                    return;",
    "                  }",
    "",
    "                  const purpose: InputStorePaymentPurpose ="
  ].join('\n');
  source = source.replace(clickAnchor, hoviyatBranch);

  const priceLine = "{paymentsWrapCurrencyAmount(option.amount, option.currency)}";
  if(!source.includes(priceLine)) throw new Error('Stars package price display anchor changed upstream.');
  source = source.replace(priceLine, "{(option as any).hoviyat_price_label || paymentsWrapCurrencyAmount(option.amount, option.currency)}");
  return source;
});

patch('src/components/popups/sendGift.tsx', 'send Star Gifts and Premium Gifts through the HOVIYAT economy ledger', (source) => {
  const importMarker = "import rootScope from '@lib/rootScope';";
  if(!source.includes(importMarker)) throw new Error('Send Gift root scope import anchor changed upstream.');
  source = source.replace(importMarker, importMarker + "\nimport {hoviyatSupabase} from '../../hoviyat/supabaseClient';");

  const submitAnchor = "    setSending(true);\n    let invoice: InputInvoice;";
  if(!source.includes(submitAnchor)) throw new Error('Send Gift submit anchor changed upstream.');
  const submitReplacement = [
    "    setSending(true);",
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "      try {",
    "        const recipientUuid = await (managers.appUsersManager as any).getHoviyatUserUuid(Number(props.peerId));",
    "        const note = String((textWithEntities() as any)?.text || '').slice(0,240) || (props.chosenGift.type === 'premium' ? 'هدیه پرمیوم هویت' : '');",
    "        if(props.chosenGift.type === 'stargift') {",
    "          const gift = props.chosenGift.raw as any;",
    "          const giftKey = String(gift.hoviyat_gift_key || '');",
    "          if(!giftKey) throw new Error('HOVIYAT_GIFT_KEY_MISSING');",
    "          const {error} = await hoviyatSupabase.rpc('send_hoviyat_gift', {",
    "            p_recipient_id: recipientUuid,",
    "            p_gift_key: giftKey,",
    "            p_note: note,",
    "            p_operation_id: crypto.randomUUID()",
    "          });",
    "          if(error) throw error;",
    "          rootScope.dispatchEvent('history_reload', props.peerId as any);",
    "          toastNew({langPackKey: 'HOVIYAT.GiftSent'});",
    "        } else {",
    "          const planKey = String((props.chosenGift.raw as any).hoviyat_plan_key || '');",
    "          if(!planKey) throw new Error('HOVIYAT_PREMIUM_PLAN_MISSING');",
    "          const {error} = await hoviyatSupabase.rpc('gift_hoviyat_premium', {",
    "            p_recipient_id: recipientUuid,",
    "            p_plan_key: planKey,",
    "            p_note: note,",
    "            p_operation_id: crypto.randomUUID()",
    "          });",
    "          if(error) throw error;",
    "          rootScope.dispatchEvent('history_reload', props.peerId as any);",
    "          toastNew({langPackKey: 'HOVIYAT.PremiumGiftSent'});",
    "        }",
    "        props.onClose();",
    "      } catch(error) {",
    "        console.warn('[HOVIYAT] Gift send failed:', error);",
    "        setSending(false);",
    "        toastNew({langPackKey: 'Error.AnError'});",
    "      }",
    "      return;",
    "    }",
    "    let invoice: InputInvoice;"
  ].join('\n');
  source = source.replace(submitAnchor, submitReplacement);
  return source;
});

patch('src/components/stargifts/stargiftsGrid.tsx', 'play the original bundled Telegram Lottie gift assets for HOVIYAT catalog gifts', (source) => {
  const importMarker = "import styles from '@components/stargifts/stargiftsGrid.module.scss';";
  if(!source.includes(importMarker)) throw new Error('Star gifts grid styles import anchor changed upstream.');
  source = source.replace(importMarker, importMarker + "\nimport wrapLocalSticker from '@components/wrappers/localSticker';");

  const renderCall = "    props.renderer.renderSticker(props.item.sticker, stickerRef);\n    props.renderer.observeAnimated(stickerRef);";
  if(!source.includes(renderCall)) throw new Error('Star gift sticker render anchor changed upstream.');
  source = source.replace(renderCall, [
    "    const hoviyatAsset = (props.item as any).hoviyat_animation_asset as string | undefined;",
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true' && hoviyatAsset) {",
    "      void wrapLocalSticker({",
    "        container: stickerRef,",
    "        assetName: hoviyatAsset as any,",
    "        width: 120,",
    "        height: 120,",
    "        loop: false,",
    "        autoplay: true",
    "      }).catch(() => { stickerRef.textContent = String((props.item as any).hoviyat_emoji || '🎁'); });",
    "    } else {",
    "      props.renderer.renderSticker(props.item.sticker, stickerRef);",
    "      props.renderer.observeAnimated(stickerRef);",
    "    }"
  ].join('\n'));
  return source;
});

patch('src/components/chat/bubbles/starGift.tsx', 'render HOVIYAT gifts with the bundled animated Star Gift visual in the native service bubble', (source) => {
  const importMarker = "import {createMemo} from 'solid-js';";
  if(!source.includes(importMarker)) throw new Error('Star Gift bubble Solid import anchor changed upstream.');
  source = source.replace(importMarker, importMarker.replace('createMemo','createMemo, onMount') + "\nimport wrapLocalSticker from '@components/wrappers/localSticker';");

  const stickerBlock = [
    "      <StickerTsx",
    "        class={/* @once */ styles.sticker}",
    "        sticker={props.gift.sticker}",
    "        width={120}",
    "        height={120}",
    "        extraOptions={props.wrapStickerOptions}",
    "      />"
  ].join('\n');
  if(!source.includes(stickerBlock)) throw new Error('Star Gift bubble sticker block changed upstream.');
  const newBlock = [
    "      {(props.gift as any).hoviyat_animation_asset ? (",
    "        <HoviyatStarGiftAnimation gift={props.gift as any} />",
    "      ) : (",
    stickerBlock,
    "      )}"
  ].join('\n');
  source = source.replace(stickerBlock,newBlock);

  const functionMarker = "export function StarGiftBubble(props: {";
  if(!source.includes(functionMarker)) throw new Error('Star Gift bubble component anchor missing.');
  const helper = [
    "function HoviyatStarGiftAnimation(props: {gift: any}) {",
    "  let container!: HTMLDivElement;",
    "  onMount(() => {",
    "    void wrapLocalSticker({",
    "      container,",
    "      assetName: props.gift.hoviyat_animation_asset as any,",
    "      width: 120,",
    "      height: 120,",
    "      loop: false,",
    "      autoplay: true",
    "    }).catch(() => { container.textContent = String(props.gift.hoviyat_emoji || '🎁'); });",
    "  });",
    "  return <div ref={container} class={styles.sticker} aria-label={String(props.gift.hoviyat_emoji || 'هدیه هویت')} />;",
    "}",
    ""
  ].join('\n');
  source = source.replace(functionMarker,helper+functionMarker);
  return source;
});

patch('src/components/popups/premium.tsx', 'create HOVIYAT Premium requests for HOVIYAT-only manual administrator review', (source) => {
  const importMarker = "import rootScope from '@lib/rootScope';";
  if(!source.includes(importMarker)) throw new Error('Premium popup root scope import anchor changed upstream.');
  source = source.replace(importMarker, importMarker + "\nimport {toastNew} from '@components/toast';");

  const acceptedCall = "    data.managers.appPaymentsManager.reportPremiumPromoAccepted();\n    props.close(() => {";
  if(!source.includes(acceptedCall)) throw new Error('Premium purchase action anchor changed upstream.');
  source = source.replace(acceptedCall, [
    "    data.managers.appPaymentsManager.reportPremiumPromoAccepted();",
    "    if(import.meta.env.VITE_HOVIYAT_MODE === 'true') {",
    "      const selected = option();",
    "      const planKey = String((selected as any)?.hoviyat_plan_key || '');",
    "      void (data.managers.appPaymentsManager as any).createPremiumPurchaseRequest(planKey).then((requestId: string) => {",
    "        props.close();",
    "        toastNew({langPackKey: 'HOVIYAT.PremiumRequestCreated'});",
    "        console.info('[HOVIYAT] Premium request awaiting administrator review:', requestId);",
    "      }).catch((error: unknown) => {",
    "        buying = false;",
    "        console.warn('[HOVIYAT] Premium request failed:', error);",
    "        toastNew({langPackKey: 'Error.AnError'});",
    "      });",
    "      return;",
    "    }",
    "    props.close(() => {"
  ].join('\n'));
  const legacyTelegramPayment = [
    "    props.close(() => {",
    "      const {premium_bot_username, premium_invoice_slug} = data.appConfig;",
    "      const selected = option();",
    "      if(selected?.bot_url) {",
    "        hotReloadGuard.appImManager.openUrl(selected.bot_url);",
    "      } else if(premium_bot_username) {",
    "        // * a period with no link of its own goes through the Premium bot, told where the user came from",
    "        hotReloadGuard.appImManager.openUsername({userName: premium_bot_username, startParam: props.source});",
    "      } else if(premium_invoice_slug) {",
    "        hotReloadGuard.appImManager.openUrl('https://t.me/$' + premium_invoice_slug);",
    "      }",
    "    });"
  ].join('\n');
  if(!source.includes(legacyTelegramPayment)) throw new Error('Upstream Premium Telegram payment fallback changed.');
  source = source.replace(legacyTelegramPayment, [
    "    props.close();",
    "    buying = false;"
  ].join('\n'));
  return source;
});

patch('src/components/sidebarLeft/tabs/settings.tsx', 'expose the first-party HOVIYAT Mini App catalogue from the original Settings page', (source) => {
  const importMarker = "import styles from '@components/sidebarLeft/tabs/settings.module.scss';";
  if(!source.includes(importMarker)) throw new Error('Settings styles import anchor changed upstream.');
  if(!source.includes("import {openHoviyatMiniApps}")) {
    source = source.replace(importMarker, importMarker + "\nimport {openHoviyatMiniApps} from '../../../hoviyat/miniAppsUi';");
  }
  if(source.includes("Row.Title>{i18n('HOVIYAT.MiniApps')}")) return source;

  const rowAnchor = "          <Row clickable={onDevicesClick}>";
  if(!source.includes(rowAnchor)) throw new Error('Settings device row anchor changed upstream.');
  source = source.replace(rowAnchor, [
    "          <Row clickable={() => { void openHoviyatMiniApps(); }}>",
    "            <Row.Icon icon=\"apps\" />",
    "            <Row.Title>{i18n('HOVIYAT.MiniApps')}</Row.Title>",
    "          </Row>",
    rowAnchor
  ].join('\n'));
  return source;
});


patch('src/components/sidebarLeft/tabs/settings.tsx', 'add the official HOVIYAT news and features center to original Settings', (source) => {
  const importMarker = "import styles from '@components/sidebarLeft/tabs/settings.module.scss';";
  if(!source.includes(importMarker)) throw new Error('Settings styles import anchor changed upstream.');
  if(!source.includes("import {openHoviyatNewsCenter}")) {
    source = source.replace(importMarker, importMarker + "\nimport {openHoviyatNewsCenter} from '../../../hoviyat/newsCenterUi';");
  }
  const rowAnchor = "          <Row clickable={onDevicesClick}>";
  if(!source.includes(rowAnchor)) throw new Error('Settings device row anchor changed upstream.');
  source = source.replace(rowAnchor, [
    "          <Row clickable={() => { void openHoviyatNewsCenter(); }}>",
    "            <Row.Icon icon=\"apps\" />",
    "            <Row.Title>{i18n('HOVIYAT.NewsCenter')}</Row.Title>",
    "          </Row>",
    rowAnchor
  ].join('\n'));
  return source;
});

patch('src/components/sidebarLeft/tabs/settings.tsx', 'expose the HOVIYAT Stories center in original Web K Settings', (source) => {
  const importMarker = "import styles from '@components/sidebarLeft/tabs/settings.module.scss';";
  if(!source.includes(importMarker)) throw new Error('Settings styles import anchor changed upstream.');
  if(!source.includes("import {openHoviyatStoriesCenter}")) {
    source = source.replace(importMarker, importMarker + "\nimport {openHoviyatStoriesCenter} from '../../../hoviyat/storiesUi';");
  }
  if(source.includes("Row.Title>{i18n('HOVIYAT.StoriesCenter')}")) return source;
  const rowAnchor = "          <Row clickable={onDevicesClick}>";
  if(!source.includes(rowAnchor)) throw new Error('Settings device row anchor changed upstream.');
  source = source.replace(rowAnchor, [
    "          <Row clickable={() => { void openHoviyatStoriesCenter().catch(error => console.error('[HOVIYAT] Stories:', error)); }}>",
    "            <Row.Icon icon=\"apps\" />",
    "            <Row.Title>استوری‌های هویت</Row.Title>",
    "          </Row>",
    rowAnchor
  ].join('\n'));
  return source;
});

patch('src/components/sidebarLeft/tabs/settings.tsx', 'expose the HOVIYAT Secret Chat center in original Web K Settings', (source) => {
  const importMarker = "import styles from '@components/sidebarLeft/tabs/settings.module.scss';";
  if(!source.includes(importMarker)) throw new Error('Settings styles import anchor changed upstream.');
  if(!source.includes("import {openHoviyatSecretChatCenter}")) {
    source = source.replace(importMarker, importMarker + "\nimport {openHoviyatSecretChatCenter} from '../../../hoviyat/secretChatUi';");
  }
  if(source.includes("Row.Title>{i18n('HOVIYAT.SecretChats')}")) return source;
  const rowAnchor = "          <Row clickable={onDevicesClick}>";
  if(!source.includes(rowAnchor)) throw new Error('Settings device row anchor changed upstream.');
  source = source.replace(rowAnchor, [
    "          <Row clickable={() => { void openHoviyatSecretChatCenter().catch(error => console.error('[HOVIYAT] Secret Chat:', error)); }}>",
    "            <Row.Icon icon=\"lock_filled\" />",
    "            <Row.Title>{i18n('HOVIYAT.SecretChats')}</Row.Title>",
    "          </Row>",
    rowAnchor
  ].join('\n'));
  return source;
});

patch('src/components/chat/bubbles.ts', 'render private HOVIYAT Storage media in the original message bubbles', (source) => {
  const importMarker = "import wrapUnsupportedMessagePlate from '@components/chat/bubbleParts/unsupportedMessagePlate';";
  if(!source.includes(importMarker)) throw new Error('Unsupported media bubble import marker changed upstream.');
  source = source.replace(importMarker, importMarker + "\nimport {createHoviyatMediaAttachment} from '@/hoviyat/mediaAttachment';");

  const unsupportedMarker = "const isUnsupportedMessage = (message: Message.message) => message.media?._ === 'messageMediaUnsupported' && !message.rich_message;";
  if(!source.includes(unsupportedMarker)) throw new Error('Unsupported media predicate marker changed upstream.');
  source = source.replace(unsupportedMarker, [
    "const isHoviyatMediaMessage = (message: Message.message) => import.meta.env.VITE_HOVIYAT_MODE === 'true' &&",
    "  Boolean((message as any).hoviyat_media_url) && ['image','video','document'].includes(String((message as any).hoviyat_media_type));",
    "const isUnsupportedMessage = (message: Message.message) => message.media?._ === 'messageMediaUnsupported' && !message.rich_message && !isHoviyatMediaMessage(message);"
  ].join("\n"));

  const branchMarker = [
    "          if(isUnsupported) {",
    "            bubble.classList.add('is-unsupported');",
    "            context.isStandaloneMedia = true;",
    "            context.canHaveTail = false;",
    "            messageDiv.before(wrapUnsupportedMessagePlate());",
    "            break;",
    "          }"
  ].join("\n");
  const branchReplacement = [
    "          if(isUnsupported || isHoviyatMediaMessage(message as Message.message)) {",
    "            const isHoviyatMedia = isHoviyatMediaMessage(message as Message.message);",
    "            if(isHoviyatMedia) bubble.classList.add('hoviyat-media-message');",
    "            else bubble.classList.add('is-unsupported');",
    "            context.isStandaloneMedia = true;",
    "            context.mediaRequiresMessageDiv = true;",
    "            context.canHaveTail = false;",
    "            messageDiv.before(isHoviyatMedia ? createHoviyatMediaAttachment(message) : wrapUnsupportedMessagePlate());",
    "            break;",
    "          }"
  ].join("\n");
  if(!source.includes(branchMarker)) throw new Error('Unsupported media rendering branch changed upstream.');
  source = source.replace(branchMarker, branchReplacement);
  return source;
});

patch('src/lang.ts', 'add HOVIYAT economy toast strings while keeping the original language dictionary', (source) => {
  const marker = "'AppName': 'هویت',";
  if(!source.includes(marker)) throw new Error('HOVIYAT AppName locale marker changed upstream.');
  return source.replace(marker, [
    marker,
    "  'HOVIYAT.StarsSent': 'استارز با موفقیت ارسال شد.',",
    "  'HOVIYAT.MiniApps': 'مینی‌اپ‌های هویت',",
    "  'HOVIYAT.NewsCenter': 'اخبار و قابلیت‌های هویت',",
    "  'HOVIYAT.SecretChats': 'گفتگوهای مخفی رمزنگاری‌شده',",
    "  'HOVIYAT.StarsTopupRequested': 'درخواست شارژ ثبت شد و پس از تأیید مدیریت به موجودی اضافه می‌شود.',",
    "  'HOVIYAT.GiftSent': 'هدیه با موفقیت ارسال شد.',",
    "  'HOVIYAT.PremiumGiftSent': 'هدیه پرمیوم برای کاربر ثبت شد.',",
    "  'HOVIYAT.PremiumRequestCreated': 'درخواست پرمیوم ثبت شد و پس از بررسی مدیریت هویت نتیجه اعلام می‌شود.',",
  ].join('\n'));
});

patch('src/components/sidebarLeft/tabs/activeWebSessions.tsx', 'render HOVIYAT device sessions instead of Telegram bot web authorizations', (source) => {
  const component = `import {Component, createSignal, For, Show} from 'solid-js';
import Button from '@components/buttonTsx';
import Section from '@components/section';
import {formatDateAccordingToTodayNew} from '@helpers/date';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import type {AppActiveWebSessionsTab} from '@components/solidJsTabs/tabs';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';

type HoviyatAuthorization = {
  hash: string|number;
  device_model: string;
  platform: string;
  system_version: string;
  app_version: string;
  date_created: number;
  date_active: number;
  pFlags?: {current?:boolean;unconfirmed?:boolean};
};

const ActiveWebSessions: Component = () => {
  const [tab] = useSuperTab<typeof AppActiveWebSessionsTab>();
  const {Row, confirmationPopup, toastNew} = useHotReloadGuard();
  const [sessions,setSessions] = createSignal<HoviyatAuthorization[]>(
    Array.isArray(tab.payload)?tab.payload as unknown as HoviyatAuthorization[]:[]
  );
  const otherSessions = () => sessions().filter(session=>!session.pFlags?.current);

  const disconnectAll = async() => {
    try {
      await confirmationPopup({
        descriptionLangKey:'AreYouSureWebSessions',
        button:{langKey:'Disconnect',isDanger:true}
      });
    } catch { return; }
    try {
      await tab.managers.appSeamlessLoginManager.resetWebAuthorizations();
      tab.close();
    } catch(error) {
      console.warn('[HOVIYAT] Failed to revoke other device sessions:',error);
      toastNew({langPackKey:'Error.AnError'});
    }
  };

  const disconnect = async(session:HoviyatAuthorization) => {
    if(session.pFlags?.current) return;
    try {
      await confirmationPopup({
        descriptionLangKey:'TerminateWebSessionText',
        button:{langKey:'Disconnect',isDanger:true}
      });
    } catch { return; }
    try {
      const revoked=await tab.managers.appSeamlessLoginManager.resetWebAuthorization(session.hash);
      if(!revoked) throw new Error('HOVIYAT_DEVICE_SESSION_NOT_REVOKED');
      setSessions(current=>current.filter(item=>item.hash!==session.hash));
    } catch(error) {
      console.warn('[HOVIYAT] Failed to revoke device session:',error);
      toastNew({langPackKey:'Error.AnError'});
    }
  };

  const SessionRow = (props:{session:HoviyatAuthorization}) => {
    const session=()=>props.session;
    return (
      <Row class="session-row" clickable={()=>disconnect(session())} role="button" tabIndex={0}>
        <Row.Media size="big">
          <span aria-hidden="true" class="session-device-glyph">▣</span>
        </Row.Media>
        <Row.Title titleRight={formatDateAccordingToTodayNew(
          new Date(Math.max(session().date_active,session().date_created)*1000)
        )}>
          {session().device_model||'دستگاه هویت'}
        </Row.Title>
        <Row.Midtitle>{[session().platform,session().app_version].filter(Boolean).join(' · ')}</Row.Midtitle>
        <Row.Subtitle>{session().system_version||'نشست دستگاه هویت'}</Row.Subtitle>
      </Row>
    );
  };

  return (
    <>
      <Section caption="ClearOtherWebSessionsHelp">
        <Button
          class="btn-primary btn-transparent danger"
          icon="stop"
          text="TerminateAllWebSessions"
          onClick={disconnectAll}
          disabled={!otherSessions().length}
        />
      </Section>
      <Show when={otherSessions().length} fallback={
        <Section name="OtherWebSessions">
          <div class="session-empty-state">نشست فعال دیگری برای حساب هویت پیدا نشد.</div>
        </Section>
      }>
        <Section name="OtherWebSessions" caption="TerminateWebSessionInfo">
          <For each={otherSessions()}>
            {(session)=><SessionRow session={session}/>}
          </For>
        </Section>
      </Show>
    </>
  );
};

export default ActiveWebSessions;
`;
  if(source===component) return source;
  return component;
});

patch('src/components/sidebarLeft/tabs/privacyAndSecurity.tsx', 'remove Telegram-only password/passkey/payment/draft actions from HOVIYAT Security settings', (source) => {
  const removeBlock=(start:string,end:string,label:string) => {
    const a=source.indexOf(start);
    if(a<0) throw new Error('Privacy settings anchor missing: '+label);
    const b=source.indexOf(end,a);
    if(b<0) throw new Error('Privacy settings end anchor missing: '+label);
    source=source.slice(0,a)+source.slice(b);
  };

  // These are Telegram-account features, not HOVIYAT authentication methods.
  // Never invoke Telegram password/passkey APIs or leave rejected promises on page mount.
  removeBlock(
    '        const refreshPasswordState = async() => {',
    '        let websites: WebAuthorization[];',
    'Telegram password manager bootstrap'
  );
  removeBlock(
    '        let passkeys: Passkey[];',
    '        let autoDeletePeriod: number;',
    'Telegram passkey local state'
  );
  removeBlock(
    '        const openPasskeysTab = () => {',
    '        const updateActiveWebsites =',
    'Telegram passkey navigation'
  );
  removeBlock(
    '        const updatePasskeys = () => {',
    '        renderComponent({',
    'Telegram passkey network bootstrap'
  );

  // The account password and passkey rows must not be visible in HOVIYAT.
  const passwordRowStart='              <Row clickable={() => {\n                if(twoFactorFrozen()) return;';
  const passwordRowEnd='              </Row>\n              <Show when={!emailHidden()}>';
  if(source.includes(passwordRowStart)) {
    const a=source.indexOf(passwordRowStart);
    const b=source.indexOf(passwordRowEnd,a);
    if(b<0) throw new Error('Two-step verification row end anchor changed.');
    source=source.slice(0,a)+ '              <Show when={import.meta.env.VITE_HOVIYAT_MODE !== \'true\'}>\n'+
      source.slice(a,b+('              </Row>\n').length)+
      '              </Show>\n'+source.slice(b+('              </Row>\n').length);
  } else if(!source.includes('VITE_HOVIYAT_MODE !== \'true\'}>')) {
    throw new Error('Two-step verification row anchor changed.');
  }

  const passkeyStart='              <Row\n                classList={{hide: passkeysHidden()}}';
  const passkeyEnd='              </Row>\n            </>';
  if(source.includes(passkeyStart)) {
    const a=source.indexOf(passkeyStart);
    const b=source.indexOf(passkeyEnd,a);
    if(b<0) throw new Error('Passkey row end anchor changed.');
    source=source.slice(0,a)+source.slice(b+('              </Row>\n').length);
  }

  const passwordStateBlock='        const applyPasswordState = (state: AccountPassword) => {';
  if(source.includes(passwordStateBlock)) {
    removeBlock(passwordStateBlock,'        const setPasscodeEnabledState =','Telegram password state loader');
  }
  source=source.replace(
    '        tab.managers.passwordManager.getState().then(applyPasswordState);\n',
    ''
  );
  if(source.includes('passwordManager.getState()')) throw new Error('Telegram password-manager call remains in HOVIYAT Security settings.');
  source=source.replace('        updatePasskeys();\n','');
  if(source.includes('getPasskeys()')||source.includes('showPasskeyPopup(')) throw new Error('Telegram passkey call remains in HOVIYAT Security settings.');

  // The HOVIYAT account backend does not offer these Telegram-specific data controls.
  // Hide their entire action surfaces; do not show controls that always reject.
  source=source.replace(
    '<Section name="PrivacyPayments" caption="PrivacyPaymentsClearInfo">',
    '<Section classList={{hide: import.meta.env.VITE_HOVIYAT_MODE === \'true\'}} name="PrivacyPayments" caption="PrivacyPaymentsClearInfo">'
  );
  source=source.replace(
    '<Section name="FilterChats">',
    '<Section classList={{hide: import.meta.env.VITE_HOVIYAT_MODE === \'true\'}} name="FilterChats">'
  );
  source=source.replace(
    '<Section name="Contacts" caption="SuggestContactsInfo">',
    '<Section classList={{hide: import.meta.env.VITE_HOVIYAT_MODE === \'true\'}} name="Contacts" caption="SuggestContactsInfo">'
  );
  source=source.replace(
    '<Section name="DeleteAccountTitle" caption="DeleteAccountHelp">',
    '<Section classList={{hide: import.meta.env.VITE_HOVIYAT_MODE === \'true\'}} name="DeleteAccountTitle" caption="DeleteAccountHelp">'
  );

  // These async probes target unsupported Telegram features and must not run.
  source=source.replace(
    '      promises.push(tab.managers.appUsersManager.isTopPeersEnabled().then(topPeersSignal[1], noop));\n',
    ''
  );
  source=source.replace(
    '      tab.managers.appAccountManager.getAccountTTL().then(accountTTLSignal[1], noop);\n',
    ''
  );

  // The hidden surfaces above also guard their click handlers; retain a fail-fast
  // assertion so upstream changes cannot silently re-enable them in HOVIYAT.
  if(source.includes('appPaymentsManager.clearSavedInfo') && !source.includes("name=\"PrivacyPayments\"")) {
    throw new Error('HOVIYAT clear-payment action lost its guard.');
  }
  if(source.includes('appDraftsManager.clearAllDrafts') && !source.includes("name=\"FilterChats\"")) {
    throw new Error('HOVIYAT draft-clear action lost its guard.');
  }

  return source;
});

const hoviyatLogo = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" role="img" aria-label="هویت">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f47721"/><stop offset="1" stop-color="#ee5a12"/></linearGradient></defs>
  <rect width="512" height="512" rx="128" fill="url(#g)"/>
  <circle cx="256" cy="256" r="190" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="8"/>
  <text x="256" y="360" text-anchor="middle" font-family="Vazirmatn,Tahoma,Arial,sans-serif" font-size="300" font-weight="900" fill="#fff">ه</text>
</svg>`;
for(const file of [
  'assets/icons/logo.svg',
  'assets/icons/loginlogodesktop.svg',
  'assets/icons/loginlogomobile.svg',
  'public/assets/img/logo.svg',
  'public/assets/img/hoviyat-logo.svg',
  'public/assets/img/logo_512.svg',
  'public/assets/img/logo_filled.svg',
  'public/assets/img/logo_padded.svg',
  'public/assets/img/logo_plain.svg',
  'public/assets/img/safari-pinned-tab.svg',
  'public/assets/img/masked.svg',
  'public/assets/img/masked copy.svg',
  'src/hoviyat/assets/hoviyat-logo.svg'
]) {
  const full = path.join(sourceRoot,file);
  fs.mkdirSync(path.dirname(full),{recursive:true});
  fs.writeFileSync(full,hoviyatLogo,'utf8');
}

// Replace every installable Web K identity surface too: browser tabs, Android/iOS
// installed-app manifests, and legacy Windows tiles. The old root PWA icon files
// were preserved in the repository archive and are HOVIYAT-owned assets.
const legacyIconRoot=path.resolve('archive/legacy-root-pwa/assets/icons');
const hoviyatIconSources=[
  {source:'icon-192.png',target:'hoviyat-icon-192.png'},
  {source:'icon-512.png',target:'hoviyat-icon-512.png'}
];
for(const item of hoviyatIconSources){
  const source=path.join(legacyIconRoot,item.source);
  const target=path.join(sourceRoot,'public/assets/img',item.target);
  if(!fs.existsSync(source)||fs.statSync(source).size<1000){
    throw new Error('Archived HOVIYAT icon source is missing or invalid: '+source);
  }
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(source,target);
}
// Replace common upstream logo raster filenames as well. Some browsers,
// shortcut flows and UI modules request these names directly rather than
// discovering the Web Manifest.
const hoviyatRasterAssets=[
  ['icon-192.png','favicon-16x16.png'],
  ['icon-192.png','favicon-32x32.png'],
  ['icon-192.png','favicon-194x194.png'],
  ['icon-192.png','android-chrome-36x36.png'],
  ['icon-192.png','android-chrome-48x48.png'],
  ['icon-192.png','android-chrome-72x72.png'],
  ['icon-192.png','android-chrome-96x96.png'],
  ['icon-192.png','android-chrome-144x144.png'],
  ['icon-192.png','android-chrome-192x192.png'],
  ['icon-512.png','android-chrome-256x256.png'],
  ['icon-512.png','android-chrome-384x384.png'],
  ['icon-512.png','android-chrome-512x512.png'],
  ['icon-192.png','apple-touch-icon.png'],
  ['icon-192.png','apple-touch-icon-precomposed.png'],
  ['icon-192.png','icon_square_192.png'],
  ['icon-512.png','icon_square_384.png'],
  ['icon-512.png','icon_square_512.png'],
  ['icon-512.png','logo_512.png'],
  ['icon-512.png','logo_filled_rounded.png'],
  ['icon-192.png','mstile-70x70.png'],
  ['icon-192.png','mstile-144x144.png'],
  ['icon-192.png','mstile-150x150.png'],
  ['icon-512.png','mstile-310x150.png'],
  ['icon-512.png','mstile-310x310.png']
];
for(const [sourceName,targetName] of hoviyatRasterAssets){
  const from=path.join(legacyIconRoot,sourceName);
  const to=path.join(sourceRoot,'public/assets/img',targetName);
  fs.copyFileSync(from,to);
}
function rewriteHoviyatManifest(relativePath,apple=false){
  const full=path.join(sourceRoot,relativePath);
  if(!fs.existsSync(full)) throw new Error('Required Web K manifest is missing: '+relativePath);
  const manifest=JSON.parse(fs.readFileSync(full,'utf8'));
  manifest.name='هویت';
  manifest.short_name='هویت';
  manifest.id='./';
  manifest.start_url='./';
  manifest.scope='./';
  manifest.description='پیام‌رسان هویت؛ گفت‌وگو، گروه‌ها و کانال‌ها';
  manifest.theme_color='#f47721';
  manifest.background_color='#171827';
  delete manifest.scope_extensions;
  delete manifest.gcm_sender_id;
  manifest.icons=apple?[
    {src:'assets/img/hoviyat-icon-192.png',sizes:'192x192',type:'image/png'},
    {src:'assets/img/hoviyat-icon-512.png',sizes:'512x512',type:'image/png'}
  ]:[
    {src:'assets/img/hoviyat-icon-192.png',sizes:'192x192',type:'image/png'},
    {src:'assets/img/hoviyat-icon-512.png',sizes:'512x512',type:'image/png',purpose:'any maskable'}
  ];
  const output=JSON.stringify(manifest,null,2)+'\n';
  if(/telegram|t\.me|telegram\.me/i.test(output)){
    throw new Error('Legacy Telegram branding/origin remains in '+relativePath);
  }
  fs.writeFileSync(full,output,'utf8');
}
rewriteHoviyatManifest('public/site.webmanifest');
rewriteHoviyatManifest('public/site_apple.webmanifest',true);

const browserConfigPath=path.join(sourceRoot,'public/browserconfig.xml');
if(!fs.existsSync(browserConfigPath)) throw new Error('Web K browserconfig.xml is missing.');
let browserConfig=fs.readFileSync(browserConfigPath,'utf8');
browserConfig=browserConfig.replace(/src="[^"]+"/g,'src="assets/img/hoviyat-icon-512.png"')
  .replace(/<TileColor>[^<]*<\/TileColor>/,'<TileColor>#f47721</TileColor>');
if(/telegram|t\.me|telegram\.me/i.test(browserConfig)){
  throw new Error('Legacy Telegram origin remains in browserconfig.xml');
}
fs.writeFileSync(browserConfigPath,browserConfig,'utf8');
fs.writeFileSync(path.join(sourceRoot,'public/assets/img/browserconfig.xml'),browserConfig,'utf8');

// Vite's Web K production configuration disables publicDir copying. Use a bundled URL for
// the avatar image and an inline data URL for browser/Apple favicons so no external logo path is broken.
const logoDataUrl = 'data:image/svg+xml,' + encodeURIComponent(hoviyatLogo);
const indexPath = path.join(sourceRoot,'index.html');
let brandedIndex = fs.readFileSync(indexPath,'utf8');
brandedIndex = brandedIndex.replaceAll('href="assets/img/hoviyat-logo.svg"', 'href="' + logoDataUrl + '"');
brandedIndex=brandedIndex.replaceAll('assets/img/android-chrome-192x192.png?v=jw3mK7G9Ry','assets/img/hoviyat-icon-192.png');
brandedIndex=brandedIndex.replace(/<link rel="apple-touch-icon"[^>]*>/i,'<link rel="apple-touch-icon" sizes="180x180" href="assets/img/hoviyat-icon-192.png">');
const telegramLogoPath=/<path id="logo"[^>]*\/>/;
if(!telegramLogoPath.test(brandedIndex)) throw new Error('The upstream inline SVG logo was not found for HOVIYAT replacement.');
brandedIndex=brandedIndex.replace(telegramLogoPath,'<g id="logo"><circle cx="80" cy="80" r="80" fill="#f47721"/><text x="80" y="118" text-anchor="middle" font-family="Vazirmatn,Tahoma,Arial,sans-serif" font-size="112" font-weight="900" fill="#fff">ه</text></g>');
if(brandedIndex.includes('assets/img/android-chrome-192x192.png')||telegramLogoPath.test(brandedIndex)){
  throw new Error('A legacy Telegram logo asset remains in the HOVIYAT HTML document.');
}
brandedIndex = brandedIndex.replace(/<meta name="msapplication-TileImage"[^>]*>/i, '<meta name="msapplication-TileImage" content="assets/img/hoviyat-icon-512.png">');
brandedIndex = brandedIndex.replace(/<meta name="msapplication-config"[^>]*>/i, '<meta name="msapplication-config" content="assets/img/browserconfig.xml">');
fs.writeFileSync(indexPath,brandedIndex,'utf8');
console.log('[HOVIYAT] HOVIYAT SVG is bundled and favicon paths are self-contained.');

console.log('[HOVIYAT] Adapter copied and worker/auth boundary patched.');
