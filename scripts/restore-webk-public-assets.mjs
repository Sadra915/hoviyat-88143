#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const source=path.resolve(process.argv[2]||'');
const destination=path.resolve(process.argv[3]||'');
if(!process.argv[2]||!process.argv[3]) {
  throw new Error('Usage: node scripts/restore-webk-public-assets.mjs <source-public-assets> <dist-assets>');
}
if(!fs.existsSync(source)||!fs.statSync(source).isDirectory()) {
  throw new Error('Telegram Web K public/assets directory is missing: '+source);
}

fs.mkdirSync(destination,{recursive:true});
for(const entry of fs.readdirSync(source,{withFileTypes:true})) {
  fs.cpSync(path.join(source,entry.name),path.join(destination,entry.name),{
    recursive:true,force:true,dereference:true
  });
}

const required=[
  'fonts/tgico.ttf',
  'fonts/tgico.woff',
  'fonts/tgico.svg'
];
const missing=required.filter(file=>!fs.existsSync(path.join(destination,file))||
  !fs.statSync(path.join(destination,file)).isFile()||
  fs.statSync(path.join(destination,file)).size===0);
if(missing.length) {
  throw new Error('Telegram icon font assets were not restored: '+missing.join(', '));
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
  requiredIconFonts:required,
  copiedFiles:fileCount,
  copiedBytes:totalBytes
},null,2));
