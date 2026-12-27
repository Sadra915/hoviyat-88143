#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const dist=path.resolve(process.argv[2]||'');
if(!dist||!fs.existsSync(path.join(dist,'index.html'))) {
  throw new Error('Vite dist folder or index.html is missing.');
}
const html=fs.readFileSync(path.join(dist,'index.html'),'utf8');
if(!html.includes('<title>هویت</title>')) throw new Error('HOVIYAT page title is missing.');
if(!html.includes('data:image/svg+xml')) throw new Error('The HOVIYAT favicon must be embedded and self-contained.');
if(html.includes('assets/img/hoviyat-logo.svg')) throw new Error('Index still references a public logo path that is not copied by Vite.');

const emojiDirectory=path.join(dist,'assets/img/emoji');
if(!fs.existsSync(path.join(emojiDirectory,'1fae0.png'))||!fs.existsSync(path.join(emojiDirectory,'1f44d.png'))) {
  throw new Error('Original reaction emoji artwork is missing from the offline build.');
}
const emojiPngCount=fs.readdirSync(emojiDirectory).filter(file=>file.endsWith('.png')).length;
if(emojiPngCount<3783) throw new Error('The offline build contains fewer than 3,783 original emoji PNG assets.');

const tgsDirectory=path.join(dist,'assets/tgs');
for(const asset of ['Gift3.json','Gift6.json','Gift12.json','StarReaction.json']) {
  if(!fs.existsSync(path.join(tgsDirectory,asset))||fs.statSync(path.join(tgsDirectory,asset)).size===0) {
    throw new Error('Required original HOVIYAT animation asset is missing: '+asset);
  }
}
const originalTgsAnimations=fs.readdirSync(tgsDirectory).filter(file=>file.endsWith('.json')).length;
if(originalTgsAnimations<53) throw new Error('The offline build contains fewer than 53 original Web K animation JSON assets.');

const entryMatches=[...html.matchAll(/<script[^>]+src=["']([^"']+\.js)["']/g)];
if(!entryMatches.length) throw new Error('No JavaScript entry was found in the Vite index.html.');

const visited=new Set();
const activeBundles=[];
function visitJs(reference) {
  const clean=reference.split('?')[0].replace(/^\.\//,'');
  const full=path.resolve(dist,clean);
  if(!full.startsWith(dist+path.sep)||!fs.existsSync(full)||visited.has(full)) return;
  visited.add(full);
  const source=fs.readFileSync(full,'utf8');
  activeBundles.push({file:path.basename(full),source});
  // Follow static and dynamic relative imports/preload dependency arrays emitted by Vite.
  for(const match of source.matchAll(/["'`](\.\/[A-Za-z0-9_@.+-]+\.js)["'`]/g)) {
    visitJs(match[1]);
  }
}
for(const match of entryMatches) visitJs(match[1]);
if(!activeBundles.length) throw new Error('The active JavaScript entry graph could not be read.');

const joined=activeBundles.map(item=>item.source).join('\n');
if(joined.includes('/assets/img/hoviyat-logo.svg')) {
  throw new Error('The active UI graph still references a missing public HOVIYAT logo URL.');
}
if(joined.includes('createChatSponsoredPlate')) throw new Error('Sponsored chat plate code remains in the active UI graph.');
if(!joined.includes('sponsoredMessagesEmpty')) throw new Error('Sponsored message suppression is missing from the active UI graph.');
if(!joined.includes('record_hoviyat_login_event')||!joined.includes('get_hoviyat_system_messages')) {
  throw new Error('HOVIYAT system login messages are missing from the active UI graph.');
}

const avatarChunk=activeBundles.find(item=>item.source.includes('hoviyat-service-avatar'));
if(!avatarChunk) throw new Error('HOVIYAT service avatar is not reachable from the active app entry.');
const base64Candidates=[...avatarChunk.source.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)].map(match=>match[1]);
const hasHoviyatSvg=base64Candidates.some(candidate=>{
  try {
    const svg=Buffer.from(candidate,'base64').toString('utf8');
    return svg.includes('#f47721')&&svg.includes('ه');
  } catch { return false; }
});
if(!hasHoviyatSvg) {
  throw new Error('The active HOVIYAT service avatar does not contain the bundled orange HOVIYAT SVG.');
}

console.log(JSON.stringify({
  activeJavaScriptChunks:activeBundles.length,
  title:'هویت',
  favicon:'embedded',
  originalEmojiPngs:emojiPngCount,
  originalTgsAnimations,
  serviceAvatar:'bundled orange HOVIYAT SVG',
  sponsoredAds:'removed from active entry graph',
  systemLoginMessages:'connected through Supabase'
},null,2));
