import type {SupabaseClient} from '@supabase/supabase-js';
import rootScope from '@lib/rootScope';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import {hoviyatSupabase} from './supabaseClient';
import {dispatchHoviyatStateManager,readHoviyatState} from './stateStore';

type WallPaper={_: 'wallPaperNoFile'|'wallPaper';id:number;slug?:string;access_hash?:string;pFlags?:Record<string,boolean>;settings?:any;document?:any;[key:string]:any};
type WallpaperRow={id:number|string;user_id:string;storage_path:string;file_name:string;mime_type:string;byte_size:number;created_at:string};

const WALLPAPER_BUCKET='hoviyat-chat-wallpapers';
const WALLPAPER_ID_OFFSET=4_000_000_000_000_000;
const WALLPAPER_URL_TTL=60*60*24*30;
const MAX_WALLPAPER_BYTES=15*1024*1024;
const ALLOWED_WALLPAPER_TYPES=new Set(['image/jpeg','image/png','image/webp']);
const NO_WALLPAPER:any={_:'wallPaperNoFile',id:0,pFlags:{default:true}};

function wallpaperRowId(id:number|string):number {
  const numeric=Number(id);
  const rowId=numeric-WALLPAPER_ID_OFFSET;
  if(!Number.isSafeInteger(rowId)||rowId<1) throw new Error('HOVIYAT_WALLPAPER_NOT_FOUND');
  return rowId;
}

function safeWallpaperName(name:string):string {
  const cleaned=String(name||'wallpaper').normalize('NFKC').replace(/[^a-zA-Z0-9._-]/g,'_').slice(-72);
  return cleaned||'wallpaper';
}

async function currentUserId(client:SupabaseClient):Promise<string> {
  const {data,error}=await client.auth.getUser();
  if(error) throw error;
  if(!data?.user?.id) throw new Error('AUTH_REQUIRED');
  return data.user.id;
}

async function signedWallpaper(client:SupabaseClient,row:WallpaperRow):Promise<any> {
  const {data,error}=await client.storage.from(WALLPAPER_BUCKET).createSignedUrl(row.storage_path,WALLPAPER_URL_TTL);
  if(error||!data?.signedUrl) throw error||new Error('HOVIYAT_WALLPAPER_SIGNING_FAILED');
  const id=WALLPAPER_ID_OFFSET+Number(row.id);
  if(!Number.isSafeInteger(id)) throw new Error('HOVIYAT_WALLPAPER_ID_OUT_OF_RANGE');
  const wallpaper:WallPaper={
    _: 'wallPaper',
    id,
    access_hash:'0',
    slug:`hoviyat-wallpaper-${row.id}`,
    pFlags:{},
    settings:{_:'wallPaperSettings',pFlags:{}},
    document:undefined,
    hoviyat_asset_id:String(row.id),
    hoviyat_storage_path:row.storage_path,
    hoviyat_url:data.signedUrl,
    title:row.file_name,
    mime_type:row.mime_type,
    size:Number(row.byte_size)
  };
  ChatBackgroundStore.setBackgroundUrlToCache({slug:wallpaper.slug!,url:data.signedUrl});
  return wallpaper;
}

/** Upload a picked wallpaper to the user's private HOVIYAT Storage folder. */
export async function prepareHoviyatWallPaperUpload(file:File,client:SupabaseClient=hoviyatSupabase):Promise<any> {
  if(!(file instanceof Blob)) throw new Error('HOVIYAT_WALLPAPER_FILE_REQUIRED');
  if(file.size<1||file.size>MAX_WALLPAPER_BYTES) throw new Error('HOVIYAT_WALLPAPER_SIZE_LIMIT');
  const mime=(file.type||'').toLowerCase();
  if(!ALLOWED_WALLPAPER_TYPES.has(mime)) throw new Error('HOVIYAT_WALLPAPER_TYPE_NOT_ALLOWED');
  const uid=await currentUserId(client);
  const extension=mime==='image/jpeg'?'jpg':mime==='image/png'?'png':'webp';
  const fileName=safeWallpaperName(file.name||`wallpaper.${extension}`);
  const storagePath=`${uid}/${crypto.randomUUID()}.${extension}`;
  const {error:uploadError}=await client.storage.from(WALLPAPER_BUCKET).upload(storagePath,file,{
    contentType:mime,
    cacheControl:'86400',
    upsert:false
  });
  if(uploadError) throw uploadError;

  const {data:row,error:insertError}=await client.from('hoviyat_webk_wallpapers').insert({
    user_id:uid,
    storage_path:storagePath,
    file_name:fileName,
    mime_type:mime,
    byte_size:file.size
  }).select('id,user_id,storage_path,file_name,mime_type,byte_size,created_at').single();
  if(insertError||!row) {
    await client.storage.from(WALLPAPER_BUCKET).remove([storagePath]).catch((_error:unknown):undefined=>undefined);
    throw insertError||new Error('HOVIYAT_WALLPAPER_METADATA_SAVE_FAILED');
  }
  return signedWallpaper(client,row as WallpaperRow);
}

/** Remove an upload which the user cancelled before applying it. */
export async function discardHoviyatWallPaperUpload(wallPaper:any,client:SupabaseClient=hoviyatSupabase):Promise<void> {
  if(!wallPaper?.hoviyat_asset_id) return;
  const uid=await currentUserId(client);
  const rowId=wallpaperRowId(Number(wallPaper.hoviyat_asset_id)+WALLPAPER_ID_OFFSET);
  const {data:row,error:readError}=await client.from('hoviyat_webk_wallpapers')
    .select('id,storage_path').eq('id',rowId).eq('user_id',uid).maybeSingle();
  if(readError) throw readError;
  if(!row) return;
  const {error:removeError}=await client.storage.from(WALLPAPER_BUCKET).remove([row.storage_path]);
  if(removeError) throw removeError;
  const {error:deleteError}=await client.from('hoviyat_webk_wallpapers').delete().eq('id',rowId).eq('user_id',uid);
  if(deleteError) throw deleteError;
  if(wallPaper.slug) ChatBackgroundStore.deleteBackgroundUrlFromCache({slug:wallPaper.slug});
}

export class HoviyatThemesManager {
  constructor(private readonly supabase:SupabaseClient) {}

  saveWallPaper(wallPaper:any):any {
    if(!wallPaper) return wallPaper;
    if(wallPaper._==='wallPaperNoFile') return {...wallPaper};
    if(wallPaper.hoviyat_asset_id&&wallPaper.hoviyat_url&&wallPaper.slug) {
      ChatBackgroundStore.setBackgroundUrlToCache({slug:wallPaper.slug,url:wallPaper.hoviyat_url});
      return {...wallPaper};
    }
    return {...NO_WALLPAPER};
  }

  getInputWallPaper(wallPaper:any):any {
    if(typeof wallPaper==='string') {
      if(wallPaper==='default'||wallPaper==='') return {_:'inputWallPaperNoFile',id:0};
      const match=wallPaper.match(/^hoviyat-wallpaper-(\\d+)$/);
      if(!match) throw new Error('HOVIYAT_WALLPAPER_SLUG_UNAVAILABLE');
      return {_:'inputWallPaperNoFile',id:WALLPAPER_ID_OFFSET+Number(match[1]),hoviyat:true};
    }
    if(!wallPaper||wallPaper._==='wallPaperNoFile') return {_:'inputWallPaperNoFile',id:0};
    if(wallPaper.hoviyat_asset_id) return {_:'inputWallPaperNoFile',id:Number(wallPaper.id),hoviyat:true};
    throw new Error('HOVIYAT_WALLPAPER_NOT_FOUND');
  }

  async getWallPaper(inputWallPaper:any):Promise<any> {
    if(inputWallPaper?._==='inputWallPaperNoFile'&&Number(inputWallPaper.id)===0) return {...NO_WALLPAPER};
    if(inputWallPaper?.hoviyat||Number(inputWallPaper?.id)>=WALLPAPER_ID_OFFSET) return this.getWallPaperById(Number(inputWallPaper.id));
    if(inputWallPaper?._==='inputWallPaperSlug') return this.getWallPaperBySlug(String(inputWallPaper.slug||''));
    throw new Error('HOVIYAT_WALLPAPER_NOT_FOUND');
  }

  async getWallPaperById(id:number):Promise<any> {
    if(Number(id)===0) return {...NO_WALLPAPER};
    const rowId=wallpaperRowId(id);
    const uid=await currentUserId(this.supabase);
    const {data,error}=await this.supabase.from('hoviyat_webk_wallpapers')
      .select('id,user_id,storage_path,file_name,mime_type,byte_size,created_at')
      .eq('id',rowId).eq('user_id',uid).maybeSingle();
    if(error) throw error;
    if(!data) throw new Error('HOVIYAT_WALLPAPER_NOT_FOUND');
    return this.saveWallPaper(await signedWallpaper(this.supabase,data as WallpaperRow));
  }

  async getWallPaperBySlug(slug:string):Promise<any> {
    if(slug==='default') return {...NO_WALLPAPER};
    const match=String(slug||'').match(/^hoviyat-wallpaper-(\\d+)$/);
    if(!match) throw new Error('HOVIYAT_WALLPAPER_NOT_FOUND');
    return this.getWallPaperById(WALLPAPER_ID_OFFSET+Number(match[1]));
  }

  async getWallPapers():Promise<any[]> {
    const uid=await currentUserId(this.supabase);
    const {data,error}=await this.supabase.from('hoviyat_webk_wallpapers')
      .select('id,user_id,storage_path,file_name,mime_type,byte_size,created_at')
      .eq('user_id',uid).order('created_at',{ascending:false});
    if(error) throw error;
    return Promise.all((data||[]).map((row:any)=>signedWallpaper(this.supabase,row as WallpaperRow)));
  }

  async getThemes():Promise<any[]> {
    // Paid/gifted chat themes are loaded by getUniqueGiftChatThemes and rendered by
    // the original Web K chat-theme picker; no replacement UI is injected.
    return [];
  }

  private chatThemeState():Record<string,any> {
    return (readHoviyatState() as any).chatThemes||{};
  }

  private chatWallpaperState():Record<string,any> {
    return (readHoviyatState() as any).chatWallpapers||{};
  }

  async setChatTheme(peerId:number,theme?:any):Promise<void> {
    const id=Number(peerId);
    if(!Number.isSafeInteger(id)||id<=0) throw new Error('HOVIYAT_CHAT_THEME_PRIVATE_CHAT_ONLY');

    if(theme?._==='chatThemeUniqueGift') {
      const giftId=String(theme.gift?.hoviyat_gift_id||'');
      if(!giftId) throw new Error('HOVIYAT_GIFT_CHAT_THEME_NOT_OWNED');
      const uid=await currentUserId(this.supabase);
      const {data,error}=await this.supabase.from('hoviyat_user_gifts')
        .select('id').eq('id',giftId).eq('recipient_id',uid).maybeSingle();
      if(error) throw error;
      if(!data) throw new Error('HOVIYAT_GIFT_CHAT_THEME_NOT_OWNED');
    } else if(theme!==undefined&&theme?._!=='chatTheme') {
      throw new Error('HOVIYAT_UNSUPPORTED_CHAT_THEME');
    }

    if(theme?._==='chatTheme'&&(!theme.emoticon||typeof theme.emoticon!=='string'||theme.emoticon.length>32)) {
      throw new Error('HOVIYAT_INVALID_CHAT_THEME');
    }

    const state=structuredClone(this.chatThemeState());
    if(theme) state[String(id)]=structuredClone(theme);
    else delete state[String(id)];
    await dispatchHoviyatStateManager('pushToState',['chatThemes',state]);

    const profileManager=(rootScope as any).managers?.appProfileManager;
    if(profileManager?.modifyCachedFullUser) {
      profileManager.modifyCachedFullUser(id,(userFull:any)=>{
        if(theme) userFull.theme=structuredClone(theme);
        else delete userFull.theme;
      });
    }
  }

  async setChatWallPaper(peerId:number,options:{wallPaper?:any;revert?:boolean;forBoth?:boolean;fromMessageId?:number;justUploaded?:boolean}={}):Promise<void> {
    const id=Number(peerId);
    if(!Number.isSafeInteger(id)||id<=0) throw new Error('HOVIYAT_CHAT_WALLPAPER_PRIVATE_CHAT_ONLY');
    if(options.forBoth||options.fromMessageId) throw new Error('HOVIYAT_SHARED_WALLPAPER_UNAVAILABLE');

    let wallPaper:any=options.wallPaper;
    if(wallPaper&&wallPaper._!=='wallPaperNoFile') {
      if(!wallPaper.hoviyat_asset_id) throw new Error('HOVIYAT_WALLPAPER_NOT_FOUND');
      wallPaper=await this.getWallPaperById(Number(wallPaper.id));
    }

    const state=structuredClone(this.chatWallpaperState());
    if(options.revert||!wallPaper) delete state[String(id)];
    else if(wallPaper._==='wallPaperNoFile') state[String(id)]={...NO_WALLPAPER};
    else state[String(id)]={
      _: 'wallPaper',
      id:wallPaper.id,
      access_hash:'0',
      slug:wallPaper.slug,
      pFlags:{},
      settings:wallPaper.settings||{_:'wallPaperSettings',pFlags:{}},
      hoviyat_asset_id:wallPaper.hoviyat_asset_id,
      hoviyat_storage_path:wallPaper.hoviyat_storage_path
    };
    await dispatchHoviyatStateManager('pushToState',['chatWallpapers',state]);

    const profileManager=(rootScope as any).managers?.appProfileManager;
    if(profileManager?.modifyCachedFullUser) {
      profileManager.modifyCachedFullUser(id,(userFull:any)=>{
        if(options.revert||!wallPaper) delete userFull.wallpaper;
        else userFull.wallpaper=wallPaper;
      });
    }
  }

  async getUniqueGiftChatThemes(_loadMore?:boolean):Promise<{themes:any[];hasMore:boolean}> {
    const uid=await currentUserId(this.supabase);
    const {data:owned,error:ownedError}=await this.supabase.from('hoviyat_user_gifts')
      .select('id,gift_key,sender_id,created_at')
      .eq('recipient_id',uid).order('created_at',{ascending:false});
    if(ownedError) throw ownedError;
    const rows=(owned||[]) as any[];
    if(!rows.length) return {themes:[],hasMore:false};
    const keys=[...new Set(rows.map(row=>String(row.gift_key)))];
    const {data:catalog,error:catalogError}=await this.supabase.from('hoviyat_gift_catalog')
      .select('gift_key,title,emoji,theme_enabled,chat_theme_emoticon,chat_theme_settings')
      .in('gift_key',keys).eq('active',true).eq('theme_enabled',true);
    if(catalogError) throw catalogError;
    const byKey=new Map((catalog||[]).map((row:any)=>[String(row.gift_key),row]));
    const themes=rows.flatMap((ownedGift,index)=>{
      const item=byKey.get(String(ownedGift.gift_key)) as any;
      if(!item) return [];
      const config=item.chat_theme_settings||{};
      const accent=Number(config.accent_color??0xE77A3E);
      const outbox=Number(config.outbox_accent_color??accent);
      const messageColors=Array.isArray(config.message_colors)?config.message_colors.map(Number):[];
      const slug='hoviyat-gift-'+String(ownedGift.id).replace(/-/g,'');
      const giftId=BigInt('0x'+String(ownedGift.id).replace(/-/g,'').slice(0,16)).toString();
      const gift={
        _: 'starGiftUnique',
        id:giftId,
        title:String(item.title||'هدیهٔ هویت'),
        slug,
        num:index+1,
        date:Math.floor(new Date(ownedGift.created_at).getTime()/1000),
        attributes:[] as any[],
        hoviyat_gift_id:String(ownedGift.id)
      };
      const themeSettings={
        _: 'themeSettings',
        base_theme:{_:'baseThemeClassic'},
        accent_color:accent,
        outbox_accent_color:outbox,
        message_colors:messageColors,
        wallpaper:{_:'wallPaperNoFile',id:0,pFlags:{default:true}}
      };
      return [{_: 'chatThemeUniqueGift',gift,theme_settings:[themeSettings]}];
    });
    return {themes,hasMore:false};
  }
}

