#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const sourceRoot=path.resolve(process.argv[2]||'');
if(!process.argv[2]||!fs.existsSync(path.join(sourceRoot,'src/lib/appManagers/createManagers.ts'))) {
  throw new Error('Usage: node audit-hoviyat-manager-surface.mjs <pinned-webk-source-root>');
}
const read=(file)=>fs.readFileSync(path.join(sourceRoot,file),'utf8');

function walk(dir,out=[]) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const full=path.join(dir,entry.name);
    if(entry.isDirectory()) walk(full,out);
    else if(/\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}
function extractArray(source,name) {
  const marker='export const '+name+'=';
  const start=source.indexOf(marker);
  if(start<0) return [];
  const open=source.indexOf('[',start);
  if(open<0) return [];
  let depth=0,quote='',escape=false,close=-1;
  for(let i=open;i<source.length;i++) {
    const ch=source[i];
    if(quote) {
      if(escape) {escape=false;continue;}
      if(ch==='\\') {escape=true;continue;}
      if(ch===quote) quote='';
      continue;
    }
    if(ch==="'"||ch==='"') {quote=ch;continue;}
    if(ch==='[') depth++;
    else if(ch===']') {
      depth--;
      if(depth===0) {close=i;break;}
    }
  }
  if(close<0) return [];
  return [...source.slice(open,close).matchAll(/'([^']+)'/g)].map(m=>m[1]);
}
const factory=read('src/lib/appManagers/createManagers.ts');
const object=factory.match(/const managers\s*=\s*\{([\s\S]*?)\n\s*\};/);
if(!object) throw new Error('Cannot parse the upstream manager factory.');
const managers=[...object[1].matchAll(/^\s*([A-Za-z_$][\w$]*)\s*:/gm)].map(m=>m[1]);
const managerSet=new Set(managers);
const bridge=fs.readFileSync(path.resolve(process.cwd(),'telegram-webk/adapter/managerBridge.ts'),'utf8');
const stateStore=fs.readFileSync(path.resolve(process.cwd(),'telegram-webk/adapter/stateStore.ts'),'utf8');

const allowed=new Map();
const managerMethodExports=[
  ['appUsersManager','HOVIYAT_USER_MANAGER_METHODS'],
  ['appPrivacyManager','HOVIYAT_APP_PRIVACY_METHODS'],
  ['appAccountManager','HOVIYAT_APP_ACCOUNT_METHODS'],
  ['appThemesManager','HOVIYAT_APP_THEMES_METHODS'],
  ['appPaymentsManager','HOVIYAT_APP_PAYMENT_METHODS'],
  ['appGiftsManager','HOVIYAT_APP_GIFT_METHODS'],
  ['appBoostsManager','HOVIYAT_APP_BOOST_METHODS'],
  ['appChatInvitesManager','HOVIYAT_APP_CHAT_INVITE_METHODS'],
  ['appProfileManager','HOVIYAT_APP_PROFILE_METHODS'],
  ['appStoriesManager','HOVIYAT_APP_STORIES_METHODS'],
  ['appEmojiManager','HOVIYAT_APP_EMOJI_METHODS'],
  ['appSeamlessLoginManager','HOVIYAT_APP_SEAMLESS_LOGIN_METHODS'],
  ['timeManager','HOVIYAT_TIME_MANAGER_METHODS'],
  ['apiManager','HOVIYAT_APP_API_METHODS']
];
for(const [managerName,exportName] of managerMethodExports) {
  allowed.set(managerName,new Set(extractArray(bridge,exportName)));
}

function add(manager,methods) {
  if(!allowed.has(manager)) allowed.set(manager,new Set());
  for(const method of methods) allowed.get(manager).add(method);
}
const dialogObjectStart=bridge.indexOf('export const HOVIYAT_DIALOG_MANAGER_METHODS=');
if(dialogObjectStart<0) throw new Error('HOVIYAT_DIALOG_MANAGER_METHODS is missing.');
const dialogObjectEnd=bridge.indexOf('} as const;',dialogObjectStart);
const dialogObject=bridge.slice(dialogObjectStart,dialogObjectEnd);
for(const match of dialogObject.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*\[([^\]]*)\]/g)) {
  add(match[1],[...match[2].matchAll(/'([^']+)'/g)].map(m=>m[1]));
}
const peerMethods=[...bridge.matchAll(/if\(methodName===['"]([^'"]+)['"]\)/g)].map(m=>m[1]);
add('appPeersManager',peerMethods);
const stateMethods=[...stateStore.matchAll(/case\s+'([^']+)'/g)].map(m=>m[1]);
add('appStateManager',stateMethods);
add('rootScope',['getPremium']);

const pairs=new Map();
const callsites=new Map();
const files=walk(path.join(sourceRoot,'src'));
const reference=/\b(?:rootScope\s*\.\s*)?managers\s*(?:\?\.)?\s*\.\s*([A-Za-z_$][\w$]*)\s*(?:\?\.)?\s*\.\s*([A-Za-z_$][\w$]*)/g;
for(const file of files) {
  const content=fs.readFileSync(file,'utf8');
  const relative=path.relative(sourceRoot,file).split(path.sep).join('/');
  for(const match of content.matchAll(reference)) {
    const manager=match[1],method=match[2];
    if(!managerSet.has(manager)) continue;
    if(!pairs.has(manager)) pairs.set(manager,new Set());
    pairs.get(manager).add(method);
    const key=manager+'.'+method;
    if(!callsites.has(key)) callsites.set(key,[]);
    callsites.get(key).push({
      file:relative,
      line:content.slice(0,match.index).split('\n').length,
      uiSurface:/^src\/(?:components|pages)\//.test(relative)
    });
  }
}
const rows=[];
for(const [manager,methods] of [...pairs.entries()].sort(([a],[b])=>a.localeCompare(b))) {
  const allow=allowed.get(manager)||new Set();
  for(const method of [...methods].sort()) rows.push({manager,method,supported:allow.has(method)});
}
const unsupported=rows.filter(row=>!row.supported).map(row=>({
  ...row,
  callsites:callsites.get(row.manager+'.'+row.method)||[]
}));
const unsupportedUiCallsites=unsupported.flatMap(row=>row.callsites
  .filter(location=>location.uiSurface)
  .map(location=>({manager:row.manager,method:row.method,...location})));
const report={
  source:'TelegramOrg/Telegram-web-k',
  sourceCommit:'9d427e76a688569596e495ab43873bf05513c45e',
  sourceFiles:files.length,
  managerObjects:managers.length,
  referencedManagerMethodPairs:rows.length,
  explicitlyAllowlistedPairs:rows.length-unsupported.length,
  unportedPairs:unsupported.length,
  unsupportedUiPairs:unsupported.filter(row=>row.callsites.some(location=>location.uiSurface)).length,
  unsupportedUiCallsites,
  methodsByManager:Object.fromEntries([...pairs.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([manager,methods])=>[manager,[...methods].sort()])),
  unsupportedPairs:unsupported,
  note:'Regex-based static inventory. UI callsites are references in components/pages; review callsite reachability and HOVIYAT visibility before implementing or classifying each method as intentionally unavailable.'
};
const out=path.resolve(process.cwd(),'HOVIYAT_MANAGER_SURFACE_AUDIT.json');
fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
if(process.env.GITHUB_STEP_SUMMARY) {
  const summary=[
    '# HOVIYAT manager coverage inventory',
    '',
    '- Pinned source: '+report.sourceCommit,
    '- UI references: '+rows.length,
    '- Explicitly allowlisted: '+report.explicitlyAllowlistedPairs,
    '- Not yet allowlisted: '+report.unportedPairs,
    '- Unsupported pairs referenced by component/page files: '+report.unsupportedUiPairs,
    '',
    'This is a static inventory, not an assertion that every referenced upstream method is suitable for HOVIYAT.'
  ].join('\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
}
const uiCallsiteSummary=unsupportedUiCallsites
  .map(item=>({
    manager:item.manager,
    method:item.method,
    file:item.file,
    line:item.line
  }))
  .sort((a,b)=>a.file.localeCompare(b.file)||a.line-b.line);
const uniqueUiMethods=[...new Map(uiCallsiteSummary.map(item=>[
  item.manager+'.'+item.method,
  {manager:item.manager,method:item.method,callsites:uiCallsiteSummary.filter(call=>call.manager===item.manager&&call.method===item.method)}
])).values()];
if(process.env.GITHUB_STEP_SUMMARY){
  const detail=[
    '',
    '## Unsupported UI call-site inventory',
    '',
    '- Unsupported UI method pairs: '+uniqueUiMethods.length,
    '- Total UI call-sites: '+uiCallsiteSummary.length,
    '',
    ...uniqueUiMethods.slice(0,120).map(item=>
      '- <code>'+item.manager+'.'+item.method+'</code> — '+item.callsites.map(call=>'<code>'+call.file+':'+call.line+'</code>').join(', ')
    )
  ].join('\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,detail+'\n');
}
console.log(JSON.stringify({
  sourceFiles:report.sourceFiles,
  managerObjects:report.managerObjects,
  referencedManagerMethodPairs:report.referencedManagerMethodPairs,
  explicitlyAllowlistedPairs:report.explicitlyAllowlistedPairs,
  unportedPairs:report.unportedPairs,
  unsupportedUiPairs:report.unsupportedUiPairs,
  unsupportedUiCallsites:uiCallsiteSummary,
  report:out
},null,2));
