#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const source=path.resolve(process.argv[2]||'');
const destination=path.resolve(process.argv[3]||'');
if(!process.argv[2]||!process.argv[3]) {
  throw new Error('Usage: node scripts/restore-webk-public-assets.mjs <source-public-assets> <dist-assets>');
}
if(!fs.existsSync(source)||!fs.statSync(source).isDirectory()) {
  throw new Error('Web K public/assets directory is missing: '+source);
}

const publicRoot=path.dirname(source);
const distRoot=path.dirname(destination);
fs.mkdirSync(destination,{recursive:true});
for(const entry of fs.readdirSync(source,{withFileTypes:true})) {
  fs.cpSync(path.join(source,entry.name),path.join(destination,entry.name),{
    recursive:true,force:true,dereference:true
  });
}

const required=[
  'fonts/tgico.ttf',
  'fonts/tgico.woff',
  'fonts/tgico.svg',
  'img/hoviyat-icon-192.png',
  'img/hoviyat-icon-512.png',
  'img/android-chrome-192x192.png',
  'img/apple-touch-icon.png',
  'img/logo_512.png',
  'img/icon_square_512.png',
  'img/mstile-150x150.png',
  'img/browserconfig.xml'
];
const missing=required.filter(file=>!fs.existsSync(path.join(destination,file))||
  !fs.statSync(path.join(destination,file)).isFile()||
  fs.statSync(path.join(destination,file)).size===0);
if(missing.length) {
  throw new Error('Required Web K/HOVIYAT public assets were not restored: '+missing.join(', '));
}

// Vite is deliberately configured with publicDir disabled for this app. Restore
// installable manifests beside index.html explicitly, or mobile home-screen
// installs will keep the upstream Telegram identity despite the tab favicon.
const manifestNames=['site.webmanifest','site_apple.webmanifest'];
for(const name of manifestNames) {
  const from=path.join(publicRoot,name);
  const to=path.join(distRoot,name);
  if(!fs.existsSync(from)||!fs.statSync(from).isFile()) {
    throw new Error('Required HOVIYAT web manifest is missing: '+from);
  }
  const parsed=JSON.parse(fs.readFileSync(from,'utf8'));
  if(parsed.name!=='هویت'||parsed.short_name!=='هویت') {
    throw new Error(name+' does not carry the HOVIYAT product identity.');
  }
  if(/telegram|t\.me|telegram\.me/i.test(JSON.stringify(parsed))) {
    throw new Error(name+' still contains Telegram branding or Telegram origins.');
  }
  if(!Array.isArray(parsed.icons)||parsed.icons.length<2) {
    throw new Error(name+' must contain HOVIYAT raster icons for installed-app surfaces.');
  }
  for(const icon of parsed.icons) {
    const iconPath=path.resolve(distRoot,decodeURIComponent(String(icon.src||'').split(/[?#]/)[0]));
    if(!iconPath.startsWith(distRoot+path.sep)||!fs.existsSync(iconPath)||
      !fs.statSync(iconPath).isFile()||fs.statSync(iconPath).size<1000) {
      throw new Error(name+' references a missing or invalid app icon: '+String(icon.src));
    }
  }
  fs.copyFileSync(from,to);
}
if(!fs.existsSync(path.join(distRoot,'site.webmanifest'))||
  !fs.existsSync(path.join(distRoot,'site_apple.webmanifest'))) {
  throw new Error('HOVIYAT manifests were not copied beside the Vite index.');
}

let fileCount=0,totalBytes=0;
function scan(directory) {
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
    const full=path.join(directory,entry.name);
    if(entry.isDirectory()) scan(full);
    else if(entry.isFile()) {
      fileCount++;
      totalBytes+=fs.statSync(full).size;
    }
  }
}
scan(destination);
console.log(JSON.stringify({
  HOVIYAT_PUBLIC_ASSETS_RESTORED:true,
  requiredIconFonts:required.slice(0,3),
  HOVIYATInstallManifests:manifestNames,
  copiedFiles:fileCount,
  copiedBytes:totalBytes
},null,2));
