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

const entryMatches=[...html.matchAll(/<script[^>]+src=["']([^"']+\.js)["']/g)];
if(!entryMatches.length) throw new Error('No JavaScript entry was found in the Vite index.html.');

const visited=new Set();
const activeBundles=[];
function resolveAsset(reference) {
  const clean=decodeURIComponent(reference.split('?')[0]);
  // Vite may emit root-absolute URLs when built with a GitHub Pages base path.
  const relative=clean.replace(/^\/+/, '').replace(/^hoviyat-88143\//, '');
  return path.resolve(dist,relative);
}
function visitJs(reference) {
  const full=resolveAsset(reference);
  if(!full.startsWith(dist+path.sep)||!fs.existsSync(full)||visited.has(full)) return;
  visited.add(full);
  const source=fs.readFileSync(full,'utf8');
  activeBundles.push({file:path.basename(full),source});
  // Follow relative chunks emitted by Vite.
  for(const match of source.matchAll(/["'`](\.\/[A-Za-z0-9_@.+-]+\.js)["'`]/g)) {
    visitJs(path.posix.join(path.posix.dirname(reference),match[1]));
  }
}
for(const match of entryMatches) visitJs(match[1]);
if(!activeBundles.length) throw new Error('The active JavaScript entry graph could not be read.');

const javascriptFiles=[];
function collectJavaScriptFiles(directory) {
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
    const full=path.join(directory,entry.name);
    if(entry.isDirectory()) collectJavaScriptFiles(full);
    else if(entry.isFile()&&entry.name.endsWith('.js')) javascriptFiles.push(full);
  }
}
collectJavaScriptFiles(dist);

let localModuleReferencesValidated=0;
for(const sourcePath of javascriptFiles) {
  const source=fs.readFileSync(sourcePath,'utf8');
  for(const match of source.matchAll(/(?:import\s*\(|(?:from|import)\s*)["'](\.\/[^"']+\.js)["']/g)) {
    const target=path.resolve(path.dirname(sourcePath),match[1]);
    if(!target.startsWith(dist+path.sep)||!fs.existsSync(target)||!fs.statSync(target).isFile()) {
      throw new Error('A emitted JavaScript module points to a missing local chunk: '+path.relative(dist,sourcePath)+' -> '+match[1]);
    }
    localModuleReferencesValidated++;
  }
}
if(!javascriptFiles.some(file=>path.basename(file).startsWith('deviceSecurity-'))) {
  throw new Error('The device-security lazy chunk is missing from the emitted build.');
}


const joined=activeBundles.map(item=>item.source).join('\n');

const stylesheetMatch=html.match(/<link[^>]+href=["']([^"']+\.css)["'][^>]*>/i);
if(!stylesheetMatch) throw new Error('The emitted Web K stylesheet is missing.');
const stylesheetReference=decodeURIComponent(stylesheetMatch[1].split(/[?#]/)[0]);
const stylesheetPath=path.resolve(dist,stylesheetReference.replace(/^\/+/, '').replace(/^hoviyat-88143\//,''));
if(!stylesheetPath.startsWith(dist+path.sep)||!fs.existsSync(stylesheetPath)) {
  throw new Error('The emitted Web K stylesheet could not be resolved: '+stylesheetReference);
}
const stylesheet=fs.readFileSync(stylesheetPath,'utf8');
const requiredIconFonts=[
  'assets/fonts/tgico.ttf',
  'assets/fonts/tgico.woff',
  'assets/fonts/tgico.svg'
];
for(const asset of requiredIconFonts) {
  if(!fs.existsSync(path.join(dist,asset))||fs.statSync(path.join(dist,asset)).size===0) {
    throw new Error('Telegram icon font is missing from Vite dist: '+asset);
  }
}
if(!html.includes('assets/img/hoviyat-icon-192.png')) {
  throw new Error('Social/Apple icon references in index.html do not use the HOVIYAT icon asset.');
}
if(html.includes('https://telegram.org/')||html.includes('https://web.telegram.org/')) {
  throw new Error('The active HTML document still links to an upstream Telegram destination.');
}
if(html.includes('<path id="logo"')) {
  throw new Error('The upstream Telegram plane SVG remains in the active HTML sprite.');
}
const rasterBrandFiles=[
  'assets/img/hoviyat-icon-192.png',
  'assets/img/hoviyat-icon-512.png',
  'assets/img/android-chrome-192x192.png',
  'assets/img/apple-touch-icon.png',
  'assets/img/logo_512.png',
  'assets/img/logo_filled_rounded.png',
  'assets/img/icon_square_512.png',
  'assets/img/mstile-150x150.png'
];
for(const relative of rasterBrandFiles){
  const full=path.join(dist,relative);
  if(!fs.existsSync(full)||fs.statSync(full).size<1000) {
    throw new Error('A required HOVIYAT raster identity asset is missing or truncated: '+relative);
  }
  const signature=fs.readFileSync(full).subarray(0,8);
  if(signature.toString('hex')!=='89504e470d0a1a0a') {
    throw new Error('A HOVIYAT raster identity asset is not a valid PNG: '+relative);
  }
}
for(const relative of [
  'assets/img/logo.svg',
  'assets/img/logo_filled.svg',
  'assets/img/logo_padded.svg',
  'assets/img/logo_plain.svg',
  'assets/img/safari-pinned-tab.svg'
]){
  const full=path.join(dist,relative);
  if(!fs.existsSync(full)) throw new Error('A required HOVIYAT SVG identity asset is missing: '+relative);
  const svg=fs.readFileSync(full,'utf8');
  if(!svg.includes('aria-label="هویت"')||!svg.includes('#f47721')) {
    throw new Error('A Web K alternate SVG identity asset still has upstream branding: '+relative);
  }
}
const requiredHoviyatManifests=['site.webmanifest','site_apple.webmanifest'];
for(const name of requiredHoviyatManifests){
  const manifestPath=path.join(dist,name);
  if(!fs.existsSync(manifestPath)) throw new Error('HOVIYAT install manifest is missing from dist: '+name);
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  if(manifest.name!=='هویت'||manifest.short_name!=='هویت') {
    throw new Error(name+' still has a non-HOVIYAT installed-app name.');
  }
  if(/telegram|t\.me|telegram\.me/i.test(JSON.stringify(manifest))) {
    throw new Error(name+' still contains Telegram branding or Telegram origins.');
  }
  if(!Array.isArray(manifest.icons)||manifest.icons.length<2) {
    throw new Error(name+' must contain the HOVIYAT installed-app icons.');
  }
  for(const icon of manifest.icons){
    const relative=decodeURIComponent(String(icon.src||'').split(/[?#]/)[0]).replace(/^\/+/,'');
    const target=path.resolve(dist,relative);
    if(!target.startsWith(dist+path.sep)||!fs.existsSync(target)||fs.statSync(target).size<1000) {
      throw new Error(name+' references a missing HOVIYAT app icon: '+String(icon.src));
    }
  }
}
const browserConfigPath=path.join(dist,'assets/img/browserconfig.xml');
if(!fs.existsSync(browserConfigPath)) throw new Error('HOVIYAT browser tile configuration is missing.');
const browserConfig=fs.readFileSync(browserConfigPath,'utf8');
if(/telegram|t\.me|telegram\.me/i.test(browserConfig)||!browserConfig.includes('hoviyat-icon-512.png')) {
  throw new Error('Windows browser tile configuration still references legacy branding.');
}

let cssAssetReferencesValidated=0;
for(const match of stylesheet.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
  const clean=decodeURIComponent(match[1].split(/[?#]/)[0]);
  const relative=clean.replace(/^\/+/, '').replace(/^hoviyat-88143\//,'');
  if(!relative.startsWith('assets/')) continue;
  const target=path.resolve(dist,relative);
  if(!target.startsWith(dist+path.sep)||!fs.existsSync(target)||!fs.statSync(target).isFile()) {
    throw new Error('Web K stylesheet references a missing public asset: '+relative);
  }
  cssAssetReferencesValidated++;
}
if(cssAssetReferencesValidated<3) {
  throw new Error('Too few local Web K static assets were validated; public assets may not have been restored.');
}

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
  emittedJavaScriptFiles:javascriptFiles.length,
  localModuleReferencesValidated,
  title:'هویت',
  favicon:'embedded',
  serviceAvatar:'bundled orange HOVIYAT SVG',
  iconFonts:requiredIconFonts,
  installManifests:requiredHoviyatManifests,
  rasterIdentityAssets:rasterBrandFiles,
  svgIdentityAssets: ['logo.svg','logo_filled.svg','logo_padded.svg','logo_plain.svg','safari-pinned-tab.svg'],
  browserTile:'HOVIYAT icon',
  cssAssetReferencesValidated,
  sponsoredAds:'removed from active entry graph',
  systemLoginMessages:'connected through Supabase'
},null,2));
