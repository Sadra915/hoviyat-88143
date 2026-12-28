import {hoviyatSupabase,HOVIYAT_SUPABASE_URL} from './supabaseClient';

type HoviyatMediaMessage={
  hoviyat_media_url?:string;
  hoviyat_media_type?:string;
  hoviyat_media_name?:string;
};
type StorageLocation={bucket:'chat-media'|'group-media'|'channel-media';path:string;legacy?:boolean};

export function parseStorageLocation(uri:string):StorageLocation|undefined {
  const allowedBuckets=['chat-media','group-media','channel-media'] as const;
  if(uri.startsWith('storage://')) {
    const remainder=uri.slice('storage://'.length);
    const slash=remainder.indexOf('/');
    if(slash<1) return undefined;
    const bucket=remainder.slice(0,slash);
    const path=remainder.slice(slash+1);
    if(!allowedBuckets.includes(bucket as any)||!path) return undefined;
    const segments=path.split('/');
    if(segments.length!==3||!segments[0]||!segments[1]||!segments[2]) return undefined;
    if(!/^[a-f0-9]{32}-/i.test(segments[2])) return undefined;
    return {bucket:bucket as StorageLocation['bucket'],path};
  }

  // Legacy messages stored public Supabase object URLs with the old
  // conversation/file path. Never fetch them publicly: convert the URL to a
  // bucket/path and mint a fresh private signed URL, subject to Storage RLS.
  try {
    const parsed=new URL(uri);
    if(parsed.protocol!=='https:'||parsed.origin!==new URL(HOVIYAT_SUPABASE_URL).origin) return undefined;
    const match=parsed.pathname.match(/^\/storage\/v1\/object\/public\/(chat-media|group-media|channel-media)\/(.+)$/);
    if(!match) return undefined;
    const bucket=match[1];
    const path=decodeURIComponent(match[2]);
    const segments=path.split('/');
    if((segments.length!==2&&segments.length!==3)||segments.some(segment=>!segment)) return undefined;
    return {bucket:bucket as StorageLocation['bucket'],path,legacy:true};
  } catch {
    return undefined;
  }
}

function mediaName(message:HoviyatMediaMessage,location:StorageLocation):string {
  const supplied=String(message.hoviyat_media_name||'');
  const raw=supplied||location.path.split('/').pop()?.replace(/^[a-f0-9]{32}-/i,'')||'attachment';
  return raw.replace(/[\\/\u0000-\u001f\u007f]/g,'_').slice(0,120)||'attachment';
}

function textNode(tag:string,text:string,className?:string):HTMLElement {
  const node=document.createElement(tag);
  if(className) node.className=className;
  node.textContent=text;
  return node;
}

export function createHoviyatMediaAttachment(input:unknown):HTMLElement {
  const message=(input||{}) as HoviyatMediaMessage;
  const container=document.createElement('div');
  container.className='hoviyat-media-attachment';
  container.style.cssText='display:block;width:min(100%,420px);max-width:100%;margin:6px 0;overflow:hidden;border-radius:12px;';
  const location=parseStorageLocation(String(message.hoviyat_media_url||''));
  const kind=String(message.hoviyat_media_type||'document');
  const filename=location?mediaName(message,location):'attachment';
  const status=textNode('div','در حال دریافت رسانه…','hoviyat-media-status');
  status.style.cssText='padding:10px 12px;font-size:13px;opacity:.8;';
  container.append(status);

  const showError=(reason:string)=>{
    status.replaceChildren();
    status.textContent=reason;
    const retry=textNode('button','تلاش دوباره');
    retry.setAttribute('type','button');
    retry.style.cssText='display:inline-block;margin:8px;padding:8px 12px;border:0;border-radius:8px;background:var(--primary-color,#f47721);color:#fff;';
    retry.addEventListener('click',()=>{void load();});
    status.append(retry);
    if(!status.isConnected) container.replaceChildren(status);
  };

  const load=async()=>{
    if(!location) {
      showError('مسیر رسانه معتبر نیست.');
      return;
    }
    status.textContent='در حال دریافت رسانه…';
    try {
      const bucket=hoviyatSupabase.storage.from(location.bucket);
      const options=kind==='document'?{download:filename}:undefined;
      const {data,error}=await bucket.createSignedUrl(location.path,1800,options as any);
      if(error) throw error;
      const signedUrl=String(data?.signedUrl||'');
      if(!signedUrl) throw new Error('SIGNED_MEDIA_URL_MISSING');
      const parsed=new URL(signedUrl);
      if(parsed.protocol!=='https:'||parsed.origin!==new URL(HOVIYAT_SUPABASE_URL).origin) {
        throw new Error('SIGNED_MEDIA_URL_ORIGIN_INVALID');
      }
      status.remove();
      if(kind==='image') {
        const link=document.createElement('a');
        link.href=signedUrl;
        link.target='_blank';
        link.rel='noopener noreferrer';
        link.setAttribute('aria-label',filename);
        const image=document.createElement('img');
        image.src=signedUrl;
        image.alt=filename;
        image.loading='lazy';
        image.decoding='async';
        image.style.cssText='display:block;width:100%;height:auto;max-height:520px;object-fit:contain;background:#111;';
        image.addEventListener('error',()=>showError('نمایش تصویر ممکن نشد.'));
        link.append(image);
        container.append(link);
      } else if(kind==='video') {
        const video=document.createElement('video');
        video.src=signedUrl;
        video.controls=true;
        video.playsInline=true;
        video.preload='metadata';
        video.style.cssText='display:block;width:100%;max-height:520px;background:#111;';
        video.addEventListener('error',()=>showError('پخش ویدیو ممکن نشد.'));
        container.append(video);
      } else {
        const link=document.createElement('a');
        link.href=signedUrl;
        link.target='_blank';
        link.rel='noopener noreferrer';
        link.download=filename;
        link.textContent='دانلود فایل · '+filename;
        link.style.cssText='display:block;padding:13px 15px;border-radius:10px;background:var(--surface-color,#20242b);color:var(--primary-color,#f47721);text-decoration:none;overflow-wrap:anywhere;';
        container.append(link);
      }
    } catch(error) {
      console.warn('[HOVIYAT] private media load failed:',error);
      showError('دریافت رسانه ناموفق بود. اتصال یا دسترسی فایل را بررسی کنید.');
    }
  };
  void load();
  return container;
}
