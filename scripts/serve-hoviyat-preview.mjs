#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const dist=path.resolve(process.argv[2]||'');
const rawBase=String(process.argv[3]||'/hoviyat-88143/');
const port=Number(process.argv[4]||4173);
const host=String(process.argv[5]||'127.0.0.1');
if(!process.argv[2]||!fs.existsSync(path.join(dist,'index.html'))) {
  throw new Error('Usage: node serve-hoviyat-preview.mjs <dist> <base-path> [port] [host]');
}
if(!Number.isInteger(port)||port<1||port>65535) throw new Error('Invalid port.');
const baseSegments=rawBase.split('/').filter(Boolean);
const base=baseSegments.length?'/'+baseSegments.join('/')+'/':'/';
const mime={
  '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8','.map':'application/json; charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
  '.gif':'image/gif','.webp':'image/webp','.avif':'image/avif','.ico':'image/x-icon',
  '.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf',
  '.wasm':'application/wasm','.webmanifest':'application/manifest+json',
  '.mp4':'video/mp4','.webm':'video/webm','.mp3':'audio/mpeg','.ogg':'audio/ogg',
  '.txt':'text/plain; charset=utf-8','.bin':'application/octet-stream'
};

function safeFileFor(urlPath) {
  let decoded;
  try { decoded=decodeURIComponent(urlPath); }
  catch { return null; }
  if(decoded.includes('\0')||decoded.includes('\\')) return null;
  if(!decoded.startsWith(base)) return null;
  const relative=decoded.slice(base.length);
  const target=path.resolve(dist,relative||'index.html');
  if(target!==dist&&!target.startsWith(dist+path.sep)) return null;
  return target;
}

const server=http.createServer((request,response)=>{
  const url=new URL(request.url||'/', 'http://'+(request.headers.host||'localhost'));
  if(request.method!=='GET'&&request.method!=='HEAD') {
    response.writeHead(405,{'Allow':'GET, HEAD','Cache-Control':'no-store'}).end();
    return;
  }
  const file=safeFileFor(url.pathname);
  if(!file) {
    response.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}).end('Not found');
    return;
  }
  let stat;
  try { stat=fs.statSync(file); }
  catch {
    response.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}).end('Not found: '+url.pathname);
    return;
  }
  const resolved=stat.isDirectory()?path.join(file,'index.html'):file;
  let finalStat;
  try { finalStat=fs.statSync(resolved); }
  catch {
    response.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}).end('Not found');
    return;
  }
  if(!finalStat.isFile()) {
    response.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}).end('Not found');
    return;
  }
  response.writeHead(200,{
    'Content-Type':mime[path.extname(resolved).toLowerCase()]||'application/octet-stream',
    'Content-Length':String(finalStat.size),
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff'
  });
  if(request.method==='HEAD') { response.end(); return; }
  fs.createReadStream(resolved).pipe(response);
});
server.listen(port,host,()=>{
  console.log('[HOVIYAT_STATIC_PREVIEW_READY] http://'+host+':'+port+base);
});
server.on('error',error=>{
  console.error('[HOVIYAT_STATIC_PREVIEW_ERROR]',error);
  process.exitCode=1;
});
