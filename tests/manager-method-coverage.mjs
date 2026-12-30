import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const adapterRoot=path.join(process.cwd(),'telegram-webk','adapter');
const read=name=>fs.readFileSync(path.join(adapterRoot,name),'utf8');
const bridge=read('managerBridge.ts');

function matchingBlock(source,startIndex,openChar,closeChar){
  const start=source.indexOf(openChar,startIndex);
  assert.notEqual(start,-1,'Expected '+openChar+' after declaration at '+startIndex);
  let depth=0,quote=null,escaped=false;
  for(let i=start;i<source.length;i++){
    const c=source[i];
    if(quote){
      if(escaped) escaped=false;
      else if(c==='\\') escaped=true;
      else if(c===quote) quote=null;
      continue;
    }
    if(c==="'"||c==='"'||c===String.fromCharCode(96)){quote=c;continue;}
    if(c===openChar) depth++;
    else if(c===closeChar){
      depth--;
      if(depth===0) return source.slice(start+1,i);
    }
  }
  throw new Error('Unclosed '+openChar+' block');
}

function stringNames(source){
  return [...source.matchAll(/['"]([A-Za-z_$][\w$]*)['"]/g)].map(match=>match[1]);
}

function exportArray(name){
  const marker='export const '+name+'=';
  const at=bridge.indexOf(marker);
  assert.notEqual(at,-1,'Missing Bridge declaration '+name);
  return stringNames(matchingBlock(bridge,at,'[',']'));
}

function objectArrays(name){
  const marker='export const '+name+'=';
  const at=bridge.indexOf(marker);
  assert.notEqual(at,-1,'Missing Bridge declaration '+name);
  const object=matchingBlock(bridge,at,'{','}');
  const entries={};
  for(const match of object.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*\[([\s\S]*?)\]/g)){
    entries[match[1]]=stringNames(match[2]);
  }
  return entries;
}

function declaresMethod(file,method){
  return file.split(/\r?\n/).some(line=>{
    const trimmed=line.trim();
    return trimmed.startsWith(method+'(')
      || trimmed.startsWith('async '+method+'(')
      || trimmed.startsWith('public '+method+'(')
      || trimmed.startsWith('private '+method+'(')
      || trimmed.startsWith('protected '+method+'(')
      || trimmed.startsWith('async '+method+' (')
      || trimmed.startsWith(method+' (');
  });
}

const mappings=[
  ['HOVIYAT_USER_MANAGER_METHODS','usersManager.ts'],
  ['HOVIYAT_APP_PRIVACY_METHODS','privacyManager.ts'],
  ['HOVIYAT_APP_ACCOUNT_METHODS','accountManager.ts'],
  ['HOVIYAT_APP_THEMES_METHODS','themesManager.ts'],
  ['HOVIYAT_APP_PAYMENT_METHODS','economyManager.ts'],
  ['HOVIYAT_APP_GIFT_METHODS','economyManager.ts'],
  ['HOVIYAT_APP_BOOST_METHODS','economyManager.ts'],
  ['HOVIYAT_APP_PROFILE_METHODS','profileManager.ts'],
  ['HOVIYAT_APP_STORIES_METHODS','storiesManager.ts'],
  ['HOVIYAT_APP_EMOJI_METHODS','emojiManager.ts'],
  ['HOVIYAT_APP_SEAMLESS_LOGIN_METHODS','seamlessLoginManager.ts'],
  ['HOVIYAT_TIME_MANAGER_METHODS','timeManager.ts'],
  ['HOVIYAT_APP_CHAT_INVITE_METHODS','chatInvitesManager.ts'],
  ['HOVIYAT_APP_API_METHODS','economyManager.ts']
];

const missing=[];
let checked=0;
for(const [setName,fileName] of mappings){
  const module=read(fileName);
  for(const method of exportArray(setName)){
    checked++;
    if(!declaresMethod(module,method)) missing.push(setName+'.'+method+' -> '+fileName);
  }
}

const objectMap=objectArrays('HOVIYAT_DIALOG_MANAGER_METHODS');
const dialogModules={
  dialogsStorage:'dialogsManager.ts',
  appMessagesManager:'messagesManager.ts',
  appReactionsManager:'messagesManager.ts',
  appChatsManager:'chatsManager.ts',
  appNotificationsManager:'notificationsManager.ts',
  filtersStorage:'filtersManager.ts'
};
for(const [managerName,fileName] of Object.entries(dialogModules)){
  const module=read(fileName);
  for(const method of objectMap[managerName]||[]){
    checked++;
    if(managerName==='appMessagesManager'&&method==='togglePeerMute') {
      if(!declaresMethod(read('notificationsManager.ts'),method)) missing.push(managerName+'.'+method+' -> notificationsManager.ts');
      continue;
    }
    if(!declaresMethod(module,method)) missing.push(managerName+'.'+method+' -> '+fileName);
  }
}

const peerMethods=[
  'getPeer','getPeerId','getPeerString','getPeerActiveUsernames','getPeerSearchText','getPeerUsername',
  'getPeerPhoto','getPeerRestrictions','isAnyGroup','isBot','isBroadcast','isBroadcastGroup','isChannel',
  'isContact','isForum','isLikeGroup','isMegagroup','isMonoforum','isPeerRestricted','isSavedDialog',
  'noForwards','getDialogType','canManageDirectMessages','canPinMessage','getPeerMigratedTo','peerId'
];
for(const method of peerMethods){
  checked++;
  if(!bridge.includes("methodName==='"+method+"'")) missing.push('appPeersManager.'+method+' -> managerBridge.ts');
}

const filterMethods=[
  'getDialogFiltersToStart','getDialogFilters','getFilter','getFilters','syncDialogFilters','getSuggestedDialogsFilters',
  'testDialogForFilter','saveDialogFilter','createDialogFilter','updateDialogFilter','updateDialogFiltersOrder',
  'getOutputDialogFilter','toggleDialogPin','toggleDialogsPin','reorderPinnedDialogs','isFilterIdAvailable'
];
const filterModule=read('filtersManager.ts');
for(const method of filterMethods){
  checked++;
  if(!declaresMethod(filterModule,method)) missing.push('filtersStorage.'+method+' -> filtersManager.ts');
}
assert.deepEqual(missing,[],'Declared manager methods without an adapter implementation:\n'+missing.join('\n'));
console.log('HOVIYAT MANAGER METHOD COVERAGE PASS ('+checked+' bridge methods checked)');
