#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const dist=path.resolve(process.argv[2]||'');
if(!dist||!fs.existsSync(path.join(dist,'index.html'))) {
  throw new Error('Vite dist folder or index.html is missing.');
}
const files=[];
function walk(dir) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const full=path.join(dir,entry.name);
    if(entry.isDirectory()) walk(full);
    else files.push(full);
  }
}
walk(dist);
const html=fs.readFileSync(path.join(dist,'index.html'),'utf8');
if(!html.includes('<title>هویت</title>')) throw new Error('HOVIYAT page title is missing.');
if(!html.includes('data:image/svg+xml')) throw new Error('The HOVIYAT favicon must be embedded and self-contained.');
if(html.includes('assets/img/hoviyat-logo.svg')) throw new Error('Index still references a public logo path that is not copied by Vite.');
const bundles=files.filter(file=>/\.(?:js|css)$/.test(file)).map(file=>fs.readFileSync(file,'utf8'));
const joined=bundles.join('\n');
if(!joined.includes('data:image/svg+xml')&&!joined.includes('hoviyat-logo')) {
  throw new Error('Bundled HOVIYAT service avatar logo is missing from emitted assets.');
}
if(joined.includes('createChatSponsoredPlate')) throw new Error('Sponsored chat plate code remains in the output.');
if(!joined.includes('sponsoredMessagesEmpty')) throw new Error('Sponsored message suppression is missing from the output.');
if(!joined.includes('record_hoviyat_login_event')||!joined.includes('get_hoviyat_system_messages')) {
  throw new Error('HOVIYAT system login messages are missing from the output.');
}
console.log(JSON.stringify({
  files:files.length,
  jsCssBundles:bundles.length,
  title:'هویت',
  favicon:'embedded',
  hoviyatLogo:'bundled',
  sponsoredAds:'removed',
  systemLoginMessages:'connected'
},null,2));
