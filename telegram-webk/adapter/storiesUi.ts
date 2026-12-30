import {Capacitor} from '@capacitor/core';
import {hoviyatSupabase} from './supabaseClient';
import {setSensitiveSurfaceProtection} from './deviceSecurity';

type StoryRow={
  id:string;
  user_id:string;
  media_url:string;
  media_type:'image'|'video'|'text';
  caption:string;
  created_at:string;
  expires_at:string;
  author_name:string;
  author_username:string;
  author_photo_url:string;
  author_verified:boolean;
};

const BUCKET='story-media';
const MAX_FILE_BYTES=100*1024*1024;
const ALLOWED_MIME=new Set([
  'image/jpeg','image/png','image/webp','image/gif',
  'video/mp4','video/webm','video/quicktime'
]);
let root:HTMLDivElement|null=null;
let viewerActive=false;
let securityActive=false;
let ownerUid:string|null=null;
let stopRealtime:(()=>void)|null=null;
let stories:StoryRow[]=[];
let currentGroup:StoryRow[]=[];
let currentIndex=0;
let priorBodyOverflow='';
let styleNode:HTMLStyleElement|null=null;

const styles=`
.hoviyat-stories-overlay{position:fixed;inset:0;z-index:2147483645;background:rgba(7,10,16,.82);backdrop-filter:blur(16px);display:flex;align-items:center;justify-content:center;padding:12px;direction:rtl;color:#f5f7fb;font-family:inherit}
.hoviyat-stories-dialog{width:min(920px,100%);height:min(820px,100dvh);max-height:100dvh;background:#171b23;border:1px solid #ffffff1b;border-radius:22px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 80px #000b}
.hoviyat-stories-head{display:flex;align-items:center;gap:12px;padding:15px 18px;background:#202632;border-bottom:1px solid #ffffff18}
.hoviyat-stories-title{font-size:17px;font-weight:800;flex:1}
.hoviyat-stories-muted{color:#aab3c2;font-size:12px}
.hoviyat-stories-btn{border:0;border-radius:12px;padding:10px 13px;background:#303a4a;color:#fff;font:inherit;cursor:pointer}
.hoviyat-stories-btn.primary{background:#e87832;color:#17120e;font-weight:800}
.hoviyat-stories-btn:disabled{opacity:.55;cursor:default}
.hoviyat-stories-list{padding:18px;overflow:auto;flex:1}
.hoviyat-stories-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.hoviyat-story-card{min-height:120px;border:1px solid #ffffff20;border-radius:17px;background:#242b37;color:#fff;text-align:right;padding:14px;display:flex;flex-direction:column;justify-content:space-between;gap:14px;cursor:pointer}
.hoviyat-story-avatar{width:42px;height:42px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(140deg,#ed8a43,#9149b5);font-weight:900}
.hoviyat-story-card strong{font-size:14px}
.hoviyat-story-viewer{position:fixed;inset:0;z-index:2147483647;background:#080a0f;display:flex;align-items:center;justify-content:center;direction:rtl;color:#fff}
.hoviyat-story-stage{width:min(520px,100%);height:min(850px,100dvh);display:flex;flex-direction:column;position:relative;background:#111720;overflow:hidden}
.hoviyat-story-viewer-head{padding:14px;display:flex;align-items:center;gap:10px;background:linear-gradient(#0009,transparent)}
.hoviyat-story-viewer-head strong{flex:1}
.hoviyat-story-media{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}
.hoviyat-story-media img,.hoviyat-story-media video{display:block;max-width:100%;max-height:100%;object-fit:contain}
.hoviyat-story-text{padding:30px;font-size:24px;line-height:1.9;white-space:pre-wrap;text-align:center;overflow:auto}
.hoviyat-story-caption{padding:12px 16px;max-height:110px;overflow:auto;background:#111720;font-size:14px;white-space:pre-wrap}
.hoviyat-story-actions{display:flex;gap:8px;align-items:center;padding:10px;background:#111720}
.hoviyat-story-actions input{min-width:0;flex:1;background:#202735;border:1px solid #455065;border-radius:12px;color:#fff;padding:11px;font:inherit}
.hoviyat-story-nav{position:absolute;top:48%;border:0;border-radius:50%;width:40px;height:40px;background:#0008;color:#fff;font-size:26px;z-index:2}
.hoviyat-story-nav.prev{right:12px}.hoviyat-story-nav.next{left:12px}
.hoviyat-story-composer{display:grid;gap:10px;margin-bottom:16px;padding:14px;border:1px solid #ffffff20;border-radius:16px;background:#202632}
.hoviyat-story-composer textarea{width:100%;min-height:80px;resize:vertical;background:#151a22;border:1px solid #455065;border-radius:12px;color:#fff;padding:11px;font:inherit}
.hoviyat-stories-error{padding:10px;border:1px solid #a84242;background:#4b2222;color:#ffd9d9;border-radius:12px;white-space:pre-wrap}
@media(max-width:600px){.hoviyat-stories-overlay{padding:0}.hoviyat-stories-dialog{height:100dvh;border:0;border-radius:0}.hoviyat-stories-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;

export function storyStoragePathFromReference(reference:string):string|null {
  const prefix='storage://'+BUCKET+'/';
  if(typeof reference!=='string'||!reference.startsWith(prefix)) return null;
  const path=reference.slice(prefix.length);
  if(!path||path.startsWith('/')||path.split('/').length<2||path.split('/').some(part=>!part||part==='.'||part==='..')) return null;
  return path;
}

export function shouldRollbackStoryUpload(uploadedPath:string|null,storyInserted:boolean):boolean {
  return Boolean(uploadedPath)&&!storyInserted;
}

export function storyMediaTypeFromMime(mime:string):'image'|'video'|null {
  if(!ALLOWED_MIME.has(String(mime||'').toLowerCase())) return null;
  return mime.toLowerCase().startsWith('image/')?'image':'video';
}

function element<K extends keyof HTMLElementTagNameMap>(tag:K,className='',text=''):HTMLElementTagNameMap[K] {
  const node=document.createElement(tag);
  if(className) node.className=className;
  if(text) node.textContent=text;
  return node;
}
function makeButton(text:string,className='hoviyat-stories-btn'):HTMLButtonElement {
  const node=element('button',className,text);
  node.type='button';
  return node;
}
function formatDate(value:string):string {
  const date=new Date(value);
  return Number.isNaN(date.getTime())?'':date.toLocaleString('fa-IR',{dateStyle:'short',timeStyle:'short'});
}
function showError(holder:HTMLElement,error:unknown):void {
  const message=error instanceof Error?error.message:String(error);
  holder.querySelector('.hoviyat-stories-error')?.remove();
  holder.append(element('p','hoviyat-stories-error',message));
}
async function currentUserId():Promise<string> {
  const {data,error}=await hoviyatSupabase.auth.getUser();
  if(error) throw error;
  if(!data.user?.id) throw new Error('HOVIYAT_AUTH_REQUIRED');
  return data.user.id;
}
async function loadStories():Promise<StoryRow[]> {
  const {data,error}=await hoviyatSupabase.from('stories')
    .select('id,user_id,media_url,media_type,caption,created_at,expires_at,author_name,author_username,author_photo_url,author_verified')
    .gt('expires_at',new Date().toISOString())
    .is('archived_at',null)
    .order('created_at',{ascending:false})
    .limit(300);
  if(error) throw error;
  stories=(data||[]).reverse() as StoryRow[];
  return stories;
}
async function resolveStoryMedia(reference:string):Promise<string> {
  const path=storyStoragePathFromReference(reference);
  if(!path) throw new Error('HOVIYAT_STORY_MEDIA_REFERENCE_INVALID');
  const {data,error}=await hoviyatSupabase.storage.from(BUCKET).createSignedUrl(path,180);
  if(error) throw error;
  if(!data?.signedUrl) throw new Error('HOVIYAT_STORY_MEDIA_URL_UNAVAILABLE');
  return data.signedUrl;
}
function storyGroups():Array<{userId:string;items:StoryRow[]}> {
  const groups=new Map<string,StoryRow[]>();
  for(const story of stories) {
    const list=groups.get(story.user_id)||[];
    list.push(story);
    groups.set(story.user_id,list);
  }
  return [...groups.entries()]
    .map(([userId,items])=>({userId,items}))
    .sort((a,b)=>{
      if(a.userId===ownerUid) return -1;
      if(b.userId===ownerUid) return 1;
      return (b.items[b.items.length-1]?.created_at||'').localeCompare(a.items[a.items.length-1]?.created_at||'');
    });
}
function renderList():void {
  if(!root) return;
  const holder=root.querySelector<HTMLElement>('[data-stories-list]');
  if(!holder) return;
  holder.replaceChildren();
  const composer=element('form','hoviyat-story-composer');
  const title=element('strong','', 'انتشار استوری جدید');
  const caption=element('textarea');
  caption.maxLength=500;
  caption.placeholder='متن استوری یا توضیح عکس/ویدیو (حداکثر ۵۰۰ کاراکتر)';
  const picker=element('input');
  picker.type='file';
  picker.accept='image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime';
  const actions=element('div');
  actions.style.cssText='display:flex;align-items:center;gap:8px;flex-wrap:wrap';
  const publish=makeButton('انتشار','hoviyat-stories-btn primary');
  publish.type='submit';
  actions.append(picker,publish);
  composer.append(title,caption,actions);
  composer.addEventListener('submit',event=>{
    event.preventDefault();
    void createStory(picker.files?.[0]||null,caption.value,publish,holder);
  });
  holder.append(composer);

  const groups=storyGroups();
  if(!groups.length) {
    holder.append(element('p','hoviyat-stories-muted','هنوز استوری فعالی برای نمایش وجود ندارد.'));
    return;
  }
  const grid=element('div','hoviyat-stories-grid');
  for(const group of groups) {
    const latest=group.items[group.items.length-1];
    const card=makeButton('','hoviyat-story-card');
    const avatar=element('span','hoviyat-story-avatar',(latest.author_name||latest.author_name||latest.author_username||'ه').trim().slice(0,1)||'ه');
    const label=element('strong','',latest.author_name||latest.author_name||latest.author_username||'کاربر');
    const meta=element('small','hoviyat-stories-muted',group.userId===ownerUid?'استوری‌های من':group.items.length+' استوری');
    const time=element('small','hoviyat-stories-muted',formatDate(latest.created_at));
    card.append(avatar,label,meta,time);
    card.addEventListener('click',()=>void openViewer(group.items,group.items.length-1));
    grid.append(card);
  }
  holder.append(grid);
}
async function createStory(file:File|null,captionInput:string,publish:HTMLButtonElement,holder:HTMLElement):Promise<void> {
  const caption=String(captionInput||'').trim();
  if(caption.length>500) {showError(holder,new Error('متن استوری نمی‌تواند بیشتر از ۵۰۰ کاراکتر باشد.'));return;}
  if(!file&&!caption) {showError(holder,new Error('برای استوری، عکس، ویدیو یا متن وارد کن.'));return;}
  const mediaType=file?storyMediaTypeFromMime(file.type):'text';
  if(file&&!mediaType) {showError(holder,new Error('نوع فایل پشتیبانی نمی‌شود.'));return;}
  if(file&&file.size>MAX_FILE_BYTES) {showError(holder,new Error('حجم فایل از ۱۰۰ مگابایت بیشتر است.'));return;}

  publish.disabled=true;
  const oldText=publish.textContent||'انتشار';
  publish.textContent='در حال انتشار…';
  let uploadedPath:string|null=null;
  let storyInserted=false;
  try {
    const uid=await currentUserId();
    const id=crypto.randomUUID();
    let mediaReference='';
    if(file&&mediaType) {
      const ext=({
        'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif',
        'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov'
      } as Record<string,string>)[file.type.toLowerCase()];
      if(!ext) throw new Error('HOVIYAT_STORY_FILE_EXTENSION_UNSUPPORTED');
      uploadedPath=uid+'/'+id+'.'+ext;
      const {error}=await hoviyatSupabase.storage.from(BUCKET).upload(uploadedPath,file,{
        contentType:file.type,
        upsert:false
      });
      if(error) throw error;
      mediaReference='storage://'+BUCKET+'/'+uploadedPath;
    }
    const {error:insertError}=await hoviyatSupabase.from('stories').insert({
      id,user_id:uid,media_url:mediaReference,media_type:mediaType,
      caption
    });
    if(insertError) throw insertError;
    storyInserted=true;
    await loadStories();
    renderList();
  } catch(error) {
    if(shouldRollbackStoryUpload(uploadedPath,storyInserted)) {
      try { await hoviyatSupabase.storage.from(BUCKET).remove([uploadedPath]); }
      catch(cleanupError) { console.warn('[HOVIYAT] Story upload rollback failed:',cleanupError); }
    }
    showError(holder,error);
  } finally {
    publish.disabled=false;
    publish.textContent=oldText;
  }
}
async function openViewer(items:StoryRow[],index:number):Promise<void> {
  if(!root) return;
  let protection:{enabled:boolean;nativeProtected:boolean};
  try {
    protection=await setSensitiveSurfaceProtection('hoviyat-stories-viewer',true);
  } catch(error) {
    showError(root,error);
    return;
  }
  if(Capacitor.getPlatform()==='android'&&!protection.nativeProtected) {
    try { await setSensitiveSurfaceProtection('hoviyat-stories-viewer',false); } catch {}
    showError(root,new Error('محافظت بومی از صفحه فعال نشد؛ نمایش استوری در اندروید متوقف شد.'));
    return;
  }
  securityActive=true;
  viewerActive=true;
  currentGroup=items;
  currentIndex=Math.max(0,Math.min(index,items.length-1));
  await renderViewer();
}
async function renderViewer():Promise<void> {
  if(!root||!viewerActive) return;
  root.querySelector('[data-stories-viewer]')?.remove();
  const story=currentGroup[currentIndex];
  if(!story) {await closeViewer();return;}
  const viewer=element('div','hoviyat-story-viewer');
  viewer.dataset.storiesViewer='true';
  const stage=element('div','hoviyat-story-stage');
  const head=element('header','hoviyat-story-viewer-head');
  const name=element('strong','',story.author_name||story.author_name||story.author_username||'کاربر');
  const time=element('small','hoviyat-stories-muted',formatDate(story.created_at));
  const close=makeButton('×');
  close.setAttribute('aria-label','بستن استوری');
  close.addEventListener('click',()=>void closeViewer());
  head.append(name,time,close);

  const media=element('div','hoviyat-story-media');
  if(story.media_type==='text') {
    media.append(element('div','hoviyat-story-text',story.caption||''));
  } else {
    try {
      const src=await resolveStoryMedia(story.media_url);
      if(!viewerActive||!root) return;
      if(story.media_type==='video') {
        const video=element('video');
        video.src=src;
        video.controls=true;
        video.autoplay=true;
        video.playsInline=true;
        media.append(video);
      } else {
        const img=element('img');
        img.src=src;
        img.alt=story.caption||'استوری هویت';
        media.append(img);
      }
    } catch(error) {
      media.append(element('p','hoviyat-stories-error',error instanceof Error?error.message:String(error)));
    }
  }

  const caption=element('div','hoviyat-story-caption',story.caption||'');
  const actions=element('div','hoviyat-story-actions');
  const previous=makeButton('‹');
  const next=makeButton('›');
  previous.addEventListener('click',()=>{if(currentIndex>0){currentIndex--;void renderViewer();}});
  next.addEventListener('click',()=>{if(currentIndex<currentGroup.length-1){currentIndex++;void renderViewer();}});
  const actionRow=element('div','hoviyat-story-actions');
  actionRow.append(previous,next);
  stage.append(head,media,caption,actions,actionRow);
  viewer.append(stage);
  root.append(viewer);

  if(story.user_id!==ownerUid) {
    void hoviyatSupabase.from('story_views').upsert({
      story_id:story.id,user_id:ownerUid,viewed_at:new Date().toISOString()
    },{onConflict:'story_id,user_id'}).then(({error})=>{
      if(error) console.warn('[HOVIYAT] Story view could not be recorded:',error.message);
    });
  }
  const like=makeButton('♡ لایک');
  const reply=element('input');
  reply.maxLength=1000;
  reply.placeholder='پاسخ به استوری…';
  const send=makeButton('ارسال');
  const isMine=story.user_id===ownerUid;
  if(!isMine) {
    actions.append(like,reply,send);
    const {data:existing,error}=await hoviyatSupabase.from('story_reactions')
      .select('user_id').eq('story_id',story.id).eq('user_id',ownerUid).maybeSingle();
    if(!error&&existing) like.textContent='❤️ لایک شد';
    like.addEventListener('click',async()=>{
      like.disabled=true;
      try {
        if(like.textContent?.includes('لایک شد')) {
          const {error}=await hoviyatSupabase.from('story_reactions').delete().eq('story_id',story.id).eq('user_id',ownerUid);
          if(error) throw error;
          like.textContent='♡ لایک';
        } else {
          const {error}=await hoviyatSupabase.from('story_reactions').insert({
            story_id:story.id,user_id:ownerUid,reaction:'❤️'
          });
          if(error) throw error;
          like.textContent='❤️ لایک شد';
        }
      } catch(error) { showError(stage,error); }
      finally {like.disabled=false;}
    });
    send.addEventListener('click',async()=>{
      const body=reply.value.trim();
      if(!body) return;
      send.disabled=true;
      try {
        const {error}=await hoviyatSupabase.from('story_replies').insert({
          story_id:story.id,sender_id:ownerUid,body
        });
        if(error) throw error;
        reply.value='';
        reply.placeholder='پاسخ ارسال شد ✓';
      } catch(error) {showError(stage,error);}
      finally {send.disabled=false;}
    });
  } else {
    const remove=makeButton('حذف استوری');
    actions.append(remove);
    remove.addEventListener('click',async()=>{
      if(!window.confirm('این استوری حذف شود؟')) return;
      remove.disabled=true;
      try {
        const path=storyStoragePathFromReference(story.media_url);
        const {error}=await hoviyatSupabase.from('stories').delete().eq('id',story.id).eq('user_id',ownerUid);
        if(error) throw error;
        if(path) {
          const {error:storageError}=await hoviyatSupabase.storage.from(BUCKET).remove([path]);
          if(storageError) console.warn('[HOVIYAT] Deleted story media cleanup failed:',storageError.message);
        }
        await loadStories();
        renderList();
        await closeViewer();
      } catch(error) {showError(stage,error);remove.disabled=false;}
    });
  }
}
async function closeViewer():Promise<void> {
  viewerActive=false;
  root?.querySelector('[data-stories-viewer]')?.remove();
  if(securityActive) {
    securityActive=false;
    try { await setSensitiveSurfaceProtection('hoviyat-stories-viewer',false); }
    catch(error) {console.warn('[HOVIYAT] Story screen protection release failed:',error);}
  }
}
async function closeCenter():Promise<void> {
  if(stopRealtime) {stopRealtime();stopRealtime=null;}
  await closeViewer();
  root?.remove();
  root=null;
  styleNode?.remove();
  styleNode=null;
  document.body.style.overflow=priorBodyOverflow;
  ownerUid=null;
}
export async function openHoviyatStoriesCenter():Promise<void> {
  if(root) {root.focus();return;}
  ownerUid=await currentUserId();
  await loadStories();
  const overlay=element('div','hoviyat-stories-overlay');
  overlay.id='hoviyat-stories-center';
  overlay.tabIndex=-1;
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label','استوری‌های هویت');
  const dialog=element('section','hoviyat-stories-dialog');
  const header=element('header','hoviyat-stories-head');
  header.append(element('strong','hoviyat-stories-title','استوری‌های هویت'),element('small','hoviyat-stories-muted','عکس، ویدیو و متن · ۲۴ ساعت'));
  const close=makeButton('×');
  close.addEventListener('click',()=>void closeCenter());
  header.append(close);
  const list=element('main','hoviyat-stories-list');
  list.dataset.storiesList='true';
  dialog.append(header,list);
  overlay.append(dialog);
  styleNode=element('style');
  styleNode.textContent=styles;
  document.head.append(styleNode);
  document.body.append(overlay);
  root=overlay;
  priorBodyOverflow=document.body.style.overflow;
  document.body.style.overflow='hidden';
  overlay.addEventListener('keydown',event=>{
    if(event.key==='Escape') {event.preventDefault();void closeCenter();}
  });
  const channel=hoviyatSupabase.channel('hoviyat-webk-stories:'+ownerUid+':'+crypto.randomUUID())
    .on('postgres_changes',{event:'*',schema:'public',table:'stories'},()=>{
      void loadStories().then(renderList).catch(error=>showError(list,error));
    })
    .subscribe();
  stopRealtime=()=>{void hoviyatSupabase.removeChannel(channel);};
  renderList();
  overlay.focus();
}
hoviyatSupabase.auth.onAuthStateChange((_event,session)=>{
  if(root&&session?.user?.id!==ownerUid) void closeCenter();
});
