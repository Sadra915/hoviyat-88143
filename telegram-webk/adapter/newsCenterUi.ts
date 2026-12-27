import {hoviyatSupabase} from './supabaseClient';

type NewsPost={
  id:string;slug:string;title:string;summary:string;body_md:string;category:string;
  app_version?:string|null;is_pinned?:boolean;is_featured?:boolean;
  source_name?:string|null;source_url?:string|null;source_published_at?:string|null;
  attribution?:string|null;rights_status?:string;published_at?:string|null;
  media?:Array<{id:string;path:string;type:string;mime_type?:string;width?:number;height?:number;duration?:number;alt?:string;caption?:string}>;
};
type NewsSource={name:string;source_url:string;source_type:string;topic:string;official:boolean};

let activeOverlay:HTMLElement|undefined;
let activeRealtime:any;

function node<K extends keyof HTMLElementTagNameMap>(tag:K,className?:string):HTMLElementTagNameMap[K] {
  const item=document.createElement(tag);
  if(className) item.className=className;
  return item;
}
function button(label:string,handler:()=>void,className='hv-news-button'):HTMLButtonElement {
  const item=node('button',className);
  item.type='button';item.textContent=label;item.addEventListener('click',handler);
  return item;
}
function textInput(label:string,type='text',value=''):HTMLLabelElement {
  const wrapper=node('label','hv-news-field');
  const caption=node('span');caption.textContent=label;
  const input=node('input');input.type=type;input.value=value;
  wrapper.append(caption,input);
  return wrapper;
}
function setStatus(target:HTMLElement,message:string,error=false):void {
  target.textContent=message;
  target.dataset.error=error?'true':'false';
}
function dateLabel(value?:string|null):string {
  if(!value) return '';
  const date=new Date(value);
  return Number.isNaN(date.getTime())?'':new Intl.DateTimeFormat('fa-IR',{dateStyle:'medium',timeStyle:'short'}).format(date);
}
function categoryLabel(value:string):string {
  const labels:Record<string,string>={
    announcement:'اطلاعیه',feature:'قابلیت جدید',tutorial:'آموزش',release:'تغییرات نسخه',
    security:'امنیت',maintenance:'نگه‌داری',community:'جامعه هویت'
  };
  return labels[value]||'خبر';
}
function safeExternal(url?:string|null):string|undefined {
  if(!url) return;
  try {
    const parsed=new URL(url);
    if(parsed.protocol!=='https:'&&parsed.protocol!=='http:') return;
    return parsed.href;
  } catch { return; }
}
function installStyles():void {
  if(document.getElementById('hoviyat-news-center-styles')) return;
  const style=node('style');
  style.id='hoviyat-news-center-styles';
  style.textContent=[
    '.hv-news-overlay{position:fixed;inset:0;z-index:2147482000;background:#0b1017;color:#f7f8fa;font:14px/1.7 system-ui,sans-serif;display:flex;flex-direction:column;direction:rtl}',
    '.hv-news-header{height:64px;flex:none;display:flex;align-items:center;gap:12px;padding:0 18px;background:#141b25;border-bottom:1px solid #ffffff1b}',
    '.hv-news-header strong{font-size:17px}.hv-news-close{margin-inline-start:auto;border:0;border-radius:12px;background:#ffffff14;color:white;padding:10px 14px}',
    '.hv-news-body{flex:1;min-height:0;overflow:auto;width:min(1050px,100%);margin:0 auto;padding:18px;box-sizing:border-box}',
    '.hv-news-toolbar{display:flex;gap:9px;align-items:center;flex-wrap:wrap;margin-bottom:16px}',
    '.hv-news-toolbar input{flex:1;min-width:170px}.hv-news-input,.hv-news-field input,.hv-news-field textarea,.hv-news-field select{box-sizing:border-box;width:100%;border:1px solid #ffffff23;border-radius:12px;background:#141b25;color:#fff;padding:11px 12px;font:inherit;outline:none}',
    '.hv-news-tabs{display:flex;gap:7px;overflow:auto;padding:3px 0 12px;margin-bottom:10px}',
    '.hv-news-tabs button{white-space:nowrap;border:1px solid #ffffff1d;border-radius:999px;background:#ffffff0b;color:#dce4ef;padding:8px 13px}',
    '.hv-news-tabs button.active{background:#f06b1b;color:white;border-color:#f06b1b}',
    '.hv-news-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:13px}',
    '.hv-news-card{min-height:190px;display:flex;flex-direction:column;gap:9px;padding:16px;border:1px solid #ffffff1d;border-radius:17px;background:#141b25}',
    '.hv-news-card h3{margin:0;font-size:17px;line-height:1.55}.hv-news-card p{margin:0;color:#aeb9c7;font-size:13px}',
    '.hv-news-meta{display:flex;align-items:center;gap:8px;color:#aeb9c7;font-size:11px}.hv-news-pill{border-radius:999px;padding:3px 9px;background:#f06b1b1c;color:#ffb27b}',
    '.hv-news-card-actions{display:flex;gap:8px;align-items:center;margin-top:auto}.hv-news-button{border:0;border-radius:11px;background:#f06b1b;color:#fff;padding:10px 14px;font-weight:700;cursor:pointer}',
    '.hv-news-button.secondary{background:#ffffff14;color:#f7c09d}.hv-news-button:disabled{opacity:.5;cursor:default}',
    '.hv-news-empty{padding:34px;text-align:center;border:1px dashed #ffffff30;border-radius:16px;color:#aab5c3}',
    '.hv-news-status{margin:8px 0;color:#aab5c3;font-size:12px}.hv-news-status[data-error=true]{color:#ff9b91}',
    '.hv-news-article{max-width:780px;margin:0 auto;padding:5px 0 40px}.hv-news-article h1{font-size:24px;line-height:1.5}.hv-news-article p{white-space:pre-wrap;color:#d8e0e9}.hv-news-article h2{font-size:19px}',
    '.hv-news-media{width:100%;max-height:520px;object-fit:contain;border-radius:14px;margin:8px 0;background:#06090e}.hv-news-source{color:#ffb27b;text-decoration:underline}',
    '.hv-news-admin{margin:20px 0;padding:16px;border:1px solid #f06b1b55;border-radius:16px;background:#171e28}',
    '.hv-news-admin h2{margin:0 0 12px;font-size:17px}.hv-news-admin-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    '.hv-news-field{display:flex;flex-direction:column;gap:5px;color:#c6d0dc;font-size:12px}.hv-news-field.wide{grid-column:1/-1}.hv-news-field textarea{min-height:120px;resize:vertical}',
    '.hv-news-admin-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.hv-news-admin-list{display:flex;flex-direction:column;gap:6px;margin-top:12px}.hv-news-admin-list button{text-align:right;border:1px solid #ffffff18;border-radius:10px;background:#ffffff0a;color:#eaf0f6;padding:10px}',
    '.hv-news-sources{margin-top:22px;border-top:1px solid #ffffff1a;padding-top:14px}.hv-news-sources a{color:#ffb27b;margin-inline-end:12px}',
    '@media(max-width:600px){.hv-news-body{padding:12px}.hv-news-header{padding:0 12px}.hv-news-grid{grid-template-columns:1fr}.hv-news-admin-grid{grid-template-columns:1fr}.hv-news-field.wide{grid-column:auto}}'
  ].join('\n');
  document.head.append(style);
}
function addRichText(target:HTMLElement,body:string):void {
  for(const raw of String(body||'').split(/\r?\n/)) {
    const line=raw.trim();
    if(!line) {target.append(node('br'));continue;}
    const match=line.match(/^(#{1,3})\s+(.+)$/);
    const el=match?node(match[1].length===1?'h2':'h3'):node('p');
    el.textContent=match?match[2]:line;
    target.append(el);
  }
}
function getPublicMedia(path:string):string {
  return hoviyatSupabase.storage.from('hoviyat-news-media').getPublicUrl(path).data.publicUrl;
}
function closeOverlay(overlay:HTMLElement):void {
  if(activeRealtime) {
    void hoviyatSupabase.removeChannel(activeRealtime);
    activeRealtime=undefined;
  }
  overlay.remove();
  if(activeOverlay===overlay) activeOverlay=undefined;
}
async function loadSources(container:HTMLElement):Promise<void> {
  const {data,error}=await hoviyatSupabase.from('hoviyat_news_sources')
    .select('name,source_url,source_type,topic,official').eq('enabled',true).order('official',{ascending:false}).limit(30);
  if(error) throw error;
  const section=node('section','hv-news-sources');
  const title=node('strong');title.textContent='منابع عمومی بررسی قابلیت‌ها';
  section.append(title);
  const links=node('div');
  for(const source of (data||[]) as NewsSource[]) {
    const href=safeExternal(source.source_url);
    if(!href) continue;
    const link=node('a');link.href=href;link.target='_blank';link.rel='noopener noreferrer';
    link.textContent=source.name;link.title=source.topic||source.source_type;
    links.append(link);
  }
  section.append(links);
  container.append(section);
}
function createPostCard(post:NewsPost,onOpen:(post:NewsPost)=>void):HTMLElement {
  const card=node('article','hv-news-card');
  const meta=node('div','hv-news-meta');
  const category=node('span','hv-news-pill');category.textContent=categoryLabel(post.category);
  meta.append(category);
  if(post.is_pinned){const pinned=node('span');pinned.textContent='سنجاق‌شده';meta.append(pinned);}
  const date=node('span');date.textContent=dateLabel(post.published_at);meta.append(date);
  const title=node('h3');title.textContent=post.title;
  const summary=node('p');summary.textContent=post.summary||'برای مطالعه جزئیات باز کنید.';
  const actions=node('div','hv-news-card-actions');
  actions.append(button('مطالعه مطلب',()=>onOpen(post)));
  card.append(meta,title,summary,actions);
  return card;
}
function showArticle(body:HTMLElement,post:NewsPost,back:()=>void):void {
  body.replaceChildren();
  const article=node('article','hv-news-article');
  article.append(button('بازگشت به اخبار',back,'hv-news-button secondary'));
  const meta=node('div','hv-news-meta');
  const cat=node('span','hv-news-pill');cat.textContent=categoryLabel(post.category);
  const date=node('span');date.textContent=dateLabel(post.published_at);
  meta.append(cat,date);
  const title=node('h1');title.textContent=post.title;
  const summary=node('p');summary.textContent=post.summary||'';
  article.append(meta,title,summary);
  for(const media of post.media||[]) {
    const url=getPublicMedia(media.path);
    if(media.type==='image') {
      const img=node('img','hv-news-media');img.src=url;img.alt=media.alt||post.title;article.append(img);
      if(media.caption){const caption=node('p');caption.textContent=media.caption;article.append(caption);}
    } else if(media.type==='video') {
      const video=node('video','hv-news-media');video.controls=true;video.preload='metadata';video.src=url;article.append(video);
      if(media.caption){const caption=node('p');caption.textContent=media.caption;article.append(caption);}
    } else {
      const link=node('a','hv-news-source');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=media.caption||'مشاهده فایل پیوست';article.append(link);
    }
  }
  const content=node('div');addRichText(content,post.body_md||'');article.append(content);
  if(post.source_url) {
    const href=safeExternal(post.source_url);
    if(href) {
      const source=node('p');source.textContent='منبع: '+(post.source_name||'منبع عمومی')+' ';
      const link=node('a','hv-news-source');link.href=href;link.target='_blank';link.rel='noopener noreferrer';link.textContent='مشاهده منبع';
      source.append(link);article.append(source);
    }
  }
  if(post.attribution){const credit=node('p');credit.textContent='اعتبار منبع: '+post.attribution;article.append(credit);}
  body.append(article);
}
function fieldInput(label:string,name:string,type='text',wide=false):HTMLLabelElement {
  const wrapper=node('label',wide?'hv-news-field wide':'hv-news-field');
  const caption=node('span');caption.textContent=label;
  const input=node('input');input.name=name;input.type=type;
  wrapper.append(caption,input);
  return wrapper;
}
function fieldSelect(label:string,name:string,options:Array<[string,string]>,wide=false):HTMLLabelElement {
  const wrapper=node('label',wide?'hv-news-field wide':'hv-news-field');
  const caption=node('span');caption.textContent=label;
  const select=node('select');select.name=name;
  for(const [value,title] of options){const option=node('option');option.value=value;option.textContent=title;select.append(option);}
  wrapper.append(caption,select);
  return wrapper;
}
function fieldTextarea(label:string,name:string,wide=true):HTMLLabelElement {
  const wrapper=node('label',wide?'hv-news-field wide':'hv-news-field');
  const caption=node('span');caption.textContent=label;
  const input=node('textarea');input.name=name;
  wrapper.append(caption,input);
  return wrapper;
}
function fieldCheckbox(label:string,name:string):HTMLLabelElement {
  const wrapper=node('label','hv-news-field');
  const caption=node('span');caption.textContent=label;
  const input=node('input');input.name=name;input.type='checkbox';input.style.width='auto';
  wrapper.append(input,caption);
  return wrapper;
}
function inputValue(form:HTMLFormElement,name:string):string {
  const value=new FormData(form).get(name);
  return typeof value==='string'?value.trim():'';
}

export async function openHoviyatNewsCenter():Promise<void> {
  if(activeOverlay) closeOverlay(activeOverlay);
  installStyles();
  const overlay=node('section','hv-news-overlay');
  const header=node('header','hv-news-header');
  const title=node('strong');title.textContent='اخبار و قابلیت‌های هویت';
  const close=button('بستن',()=>closeOverlay(overlay),'hv-news-close');
  header.append(title,close);
  const body=node('main','hv-news-body');
  const toolbar=node('div','hv-news-toolbar');
  const search=node('input','hv-news-input');search.type='search';search.placeholder='جست‌وجو در اخبار و آموزش‌ها';
  const adminButton=button('مدیریت محتوا',()=>void openAdminPanel(), 'hv-news-button secondary');
  adminButton.hidden=true;
  toolbar.append(search,adminButton);
  const tabs=node('nav','hv-news-tabs');
  const grid=node('section','hv-news-grid');
  const status=node('div','hv-news-status');
  const more=button('مطالب قدیمی‌تر',()=>void loadFeed(true),'hv-news-button secondary');
  more.hidden=true;
  body.append(toolbar,tabs,status,grid,more);
  overlay.append(header,body);
  document.body.append(overlay);
  activeOverlay=overlay;
  overlay.addEventListener('click',event=>{if(event.target===overlay)closeOverlay(overlay);});
  close.addEventListener('click',()=>closeOverlay(overlay));

  let category:string|null=null;
  let before:string|null=null;
  let loading=false;
  let hasMore=false;
  const categories:Array<[string|null,string]>=[
    [null,'همه'],['announcement','اطلاعیه‌ها'],['feature','قابلیت‌ها'],['tutorial','آموزش‌ها'],
    ['release','تغییرات نسخه'],['security','امنیت'],['maintenance','نگه‌داری']
  ];
  for(const [value,label] of categories) {
    const tab=button(label,()=>{
      category=value;before=null;hasMore=false;
      for(const child of Array.from(tabs.children))child.classList.toggle('active',child===tab);
      void loadFeed(false);
    },'hv-news-tab');
    if(value===null)tab.classList.add('active');
    tabs.append(tab);
  }
  const renderFeed=(posts:NewsPost[],append:boolean)=>{
    if(!append)grid.replaceChildren();
    for(const post of posts)grid.append(createPostCard(post,item=>showArticle(body,item,showFeedView)));
  };
  async function loadFeed(older:boolean):Promise<void> {
    if(loading) return;
    loading=true;
    more.disabled=true;
    setStatus(status,'در حال دریافت مطالب…');
    try {
      const {data,error}=await hoviyatSupabase.rpc('hoviyat_get_news_feed',{
        p_category:category,p_search:search.value.trim()||null,p_before:older?before:null,p_limit:20
      });
      if(error)throw error;
      const posts=(Array.isArray((data as any)?.items)?(data as any).items:[]) as NewsPost[];
      renderFeed(posts,older);
      before=posts.length?posts[posts.length-1].published_at||null:before;
      hasMore=posts.length===20;
      more.hidden=!hasMore;
      setStatus(status,posts.length?'':'هنوز مطلبی در این دسته منتشر نشده است.');
    } catch(error) {
      setStatus(status,'دریافت اخبار ناموفق بود: '+String((error as any)?.message||error),true);
    } finally {loading=false;more.disabled=false;}
  }
  async function showFeedView():Promise<void> {
    body.replaceChildren(toolbar,tabs,status,grid,more);
    before=null;
    await loadFeed(false);
    try{await loadSources(body);}catch{/* The feed remains available when source metadata is unavailable. */}
  }

  search.addEventListener('keydown',event=>{if(event.key==='Enter'){before=null;void loadFeed(false);}});
  search.addEventListener('search',()=>{before=null;void loadFeed(false);});
  search.addEventListener('change',()=>{before=null;void loadFeed(false);});

  const {data:isAdmin,error:adminError}=await hoviyatSupabase.rpc('is_admin');
  if(!adminError&&isAdmin===true)adminButton.hidden=false;
  await showFeedView();

  activeRealtime=hoviyatSupabase.channel('hoviyat-news-center')
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'hoviyat_news_events'},()=>{before=null;void loadFeed(false);})
    .subscribe();
  async function openAdminPanel():Promise<void> {
    if(isAdmin!==true) return;
    const panel=node('section','hv-news-admin');
    const heading=node('h2');heading.textContent='مدیریت مطالب هویت';
    const returnButton=button('بازگشت به اخبار',()=>void showFeedView(),'hv-news-button secondary');
    const form=node('form','hv-news-admin-grid');
    const postId=node('input');postId.type='hidden';postId.name='id';
    const titleField=fieldInput('عنوان','title');
    const slugField=fieldInput('شناسهٔ آدرس (اختیاری)','slug');
    const summaryField=fieldTextarea('خلاصه','summary',true);
    const bodyField=fieldTextarea('متن مطلب','body_md',true);
    const categoryField=fieldSelect('دسته‌بندی','category',categories.filter(x=>x[0]!==null).map(x=>[x[0] as string,x[1]]));
    const statusField=fieldSelect('وضعیت','status',[['draft','پیش‌نویس'],['published','انتشار'],['scheduled','زمان‌بندی انتشار'],['archived','بایگانی']]);
    const rightsField=fieldSelect('وضعیت حقوق محتوا','rights_status',[['original','محتوای مستقل هویت'],['licensed','دارای مجوز انتشار'],['summary_only','خلاصه مستقل با منبع']]);
    const sourceName=fieldInput('نام منبع (در صورت استفاده)','source_name');
    const sourceUrl=fieldInput('پیوند منبع','source_url','url');
    const sourcePublished=fieldInput('تاریخ انتشار منبع','source_published_at','datetime-local');
    const attribution=fieldInput('متن اعتبار/ذکر منبع','attribution');
    const appVersion=fieldInput('نسخهٔ برنامه (اختیاری)','app_version');
    const scheduled=fieldInput('زمان انتشار','scheduled_at','datetime-local',true);
    const pinnedField=fieldCheckbox('سنجاق در بالای فهرست','is_pinned');
    const featuredField=fieldCheckbox('مطلب ویژه','is_featured');
    const upload=node('label','hv-news-field wide');
    const uploadTitle=node('span');uploadTitle.textContent='پیوست رسانه (تصویر، MP4 یا PDF؛ حداکثر ۱۰۰ مگابایت برای هر فایل)';
    const fileInput=node('input');fileInput.type='file';fileInput.multiple=true;fileInput.accept='image/jpeg,image/png,image/webp,image/gif,video/mp4,application/pdf';
    upload.append(uploadTitle,fileInput);
    const statusText=node('div','hv-news-status');
    const actions=node('div','hv-news-admin-actions');
    const save=button('ذخیره مطلب',()=>form.requestSubmit());
    const clear=button('مطلب جدید',()=>{form.reset();postId.value='';},'hv-news-button secondary');
    actions.append(save,clear);
    form.append(postId,titleField,slugField,summaryField,categoryField,statusField,rightsField,sourceName,sourceUrl,sourcePublished,attribution,appVersion,scheduled,pinnedField,featuredField,bodyField,upload);
    panel.append(returnButton,heading,form,actions,statusText);
    const list=node('div','hv-news-admin-list');
    panel.append(list);
    body.replaceChildren(panel);

    const populate=(post:any)=>{
      postId.value=String(post.id||'');
      for(const name of ['title','slug','summary','body_md','category','status','rights_status','source_name','source_url','source_published_at','attribution','app_version','scheduled_at']) {
        const input=form.elements.namedItem(name) as HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement|null;
        if(!input)continue;
        let value=post[name]??'';
        if((name==='scheduled_at'||name==='source_published_at')&&value)value=new Date(value).toISOString().slice(0,16);
        input.value=String(value);
      }
      (form.elements.namedItem('is_pinned') as HTMLInputElement).checked=Boolean(post.is_pinned);
      (form.elements.namedItem('is_featured') as HTMLInputElement).checked=Boolean(post.is_featured);
    };
    async function refreshAdminList():Promise<void>{
      const {data,error}=await hoviyatSupabase.rpc('hoviyat_admin_list_news_posts',{p_status:null,p_limit:100});
      if(error)throw error;
      list.replaceChildren();
      for(const post of ((data as any)?.items||[])) {
        const item=button(categoryLabel(post.category)+' · '+post.title,()=>populate(post),'');
        list.append(item);
      }
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault();save.disabled=true;setStatus(statusText,'در حال ذخیره…');
      try{
        const data:any={
          title:inputValue(form,'title'),
          slug:inputValue(form,'slug')||undefined,
          summary:inputValue(form,'summary'),
          body_md:inputValue(form,'body_md'),
          category:inputValue(form,'category'),
          status:inputValue(form,'status'),
          rights_status:inputValue(form,'rights_status'),
          source_name:inputValue(form,'source_name')||null,
          source_url:inputValue(form,'source_url')||null,
          source_published_at:inputValue(form,'source_published_at')?new Date(inputValue(form,'source_published_at')).toISOString():null,
          attribution:inputValue(form,'attribution')||null,
          app_version:inputValue(form,'app_version')||null,
          is_pinned:(form.elements.namedItem('is_pinned') as HTMLInputElement).checked,
          is_featured:(form.elements.namedItem('is_featured') as HTMLInputElement).checked,
          scheduled_at:inputValue(form,'scheduled_at')?new Date(inputValue(form,'scheduled_at')).toISOString():null
        };
        const {data:result,error}=await hoviyatSupabase.rpc('hoviyat_admin_upsert_news_post',{
          p_id:postId.value||null,p_data:data
        });
        if(error)throw error;
        const id=String((result as any)?.id||'');
        const files=Array.from(fileInput.files||[]);
        for(const file of files) {
          if(file.size>104857600)throw new Error('حجم هر فایل باید حداکثر ۱۰۰ مگابایت باشد.');
          const type=file.type.startsWith('image/')?'image':file.type==='video/mp4'?'video':file.type==='application/pdf'?'document':'';
          if(!type)throw new Error('نوع فایل پیوست پشتیبانی نمی‌شود.');
          const extension=(file.name.split('.').pop()||'bin').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,8)||'bin';
          const path=id+'/'+crypto.randomUUID()+'.'+extension;
          const {error:uploadError}=await hoviyatSupabase.storage.from('hoviyat-news-media').upload(path,file,{contentType:file.type,upsert:false});
          if(uploadError)throw uploadError;
          const {error:attachError}=await hoviyatSupabase.rpc('hoviyat_admin_attach_news_media',{
            p_post_id:id,p_data:{storage_path:path,media_type:type,mime_type:file.type,byte_size:file.size,alt_text:file.name,caption:'',sort_order:0}
          });
          if(attachError) {
            await hoviyatSupabase.storage.from('hoviyat-news-media').remove([path]);
            throw attachError;
          }
        }
        setStatus(statusText,'مطلب ذخیره شد؛ نسخهٔ '+String((result as any)?.revision||1)+' ثبت شد.');
        form.reset();postId.value='';
        await refreshAdminList();
        if(data.status==='published'){before=null;await loadFeed(false);}
      }catch(error){setStatus(statusText,'ذخیره ناموفق بود: '+String((error as any)?.message||error),true);}
      finally{save.disabled=false;}
    });
    try{await refreshAdminList();}catch(error){setStatus(statusText,'بارگذاری فهرست مدیریت ناموفق بود: '+String((error as any)?.message||error),true);}
  }
}
