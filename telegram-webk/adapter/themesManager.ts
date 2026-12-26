import type {SupabaseClient} from '@supabase/supabase-js';
import rootScope from '@lib/rootScope';
import {dispatchHoviyatStateManager,readHoviyatState} from './stateStore';

type WallPaper={_:'wallPaperNoFile';id:number;pFlags?:Record<string,boolean>};

const NO_WALLPAPER:WallPaper={_:'wallPaperNoFile',id:0,pFlags:{default:true}};

export class HoviyatThemesManager {
  constructor(private readonly supabase:SupabaseClient) {}

  saveWallPaper(wallPaper:any):any {
    if(!wallPaper) return wallPaper;
    if(wallPaper._==='wallPaperNoFile') return {...wallPaper};
    // HOVIYAT does not claim that upstream Telegram file references are usable.
    // Unknown wallpaper payloads are normalized to the explicit HOVIYAT default.
    return {...NO_WALLPAPER};
  }

  getInputWallPaper(wallPaper:any):any {
    if(typeof wallPaper==='string') {
      if(wallPaper==='default'||wallPaper==='') return {_:'inputWallPaperNoFile',id:0};
      throw new Error('HOVIYAT_WALLPAPER_SLUG_UNAVAILABLE');
    }
    if(!wallPaper||wallPaper._==='wallPaperNoFile') return {_:'inputWallPaperNoFile',id:0};
    throw new Error('HOVIYAT_WALLPAPER_UPLOAD_UNAVAILABLE');
  }

  async getWallPaper(inputWallPaper:any):Promise<WallPaper> {
    if(inputWallPaper?._==='inputWallPaperNoFile'&&Number(inputWallPaper.id)===0) return {...NO_WALLPAPER};
    throw new Error('HOVIYAT_WALLPAPER_NOT_FOUND');
  }

  async getWallPaperById(id:number):Promise<WallPaper> {
    if(Number(id)!==0) throw new Error('HOVIYAT_WALLPAPER_NOT_FOUND');
    return {...NO_WALLPAPER};
  }

  async getWallPaperBySlug(slug:string):Promise<WallPaper> {
    if(slug==='default') return {...NO_WALLPAPER};
    throw new Error('HOVIYAT_WALLPAPER_SLUG_UNAVAILABLE');
  }

  async getWallPapers():Promise<WallPaper[]> {
    return [{...NO_WALLPAPER}];
  }

  async getThemes():Promise<any[]> {
    // Default and built-in theme selection remain available through Web K's local theme UI.
    // Remote catalog themes are not yet imported into the HOVIYAT backend.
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
    if(theme?._==='chatThemeUniqueGift') throw new Error('HOVIYAT_UNIQUE_GIFT_CHAT_THEMES_UNAVAILABLE');
    if(theme!==undefined&&theme?._!=='chatTheme') throw new Error('HOVIYAT_UNSUPPORTED_CHAT_THEME');
    if(theme&&(!theme.emoticon||typeof theme.emoticon!=='string'||theme.emoticon.length>32)) {
      throw new Error('HOVIYAT_INVALID_CHAT_THEME');
    }

    const state=structuredClone(this.chatThemeState());
    if(theme) state[String(id)]={_:'chatTheme',emoticon:theme.emoticon};
    else delete state[String(id)];
    await dispatchHoviyatStateManager('pushToState',['chatThemes',state]);

    const profileManager=(rootScope as any).managers?.appProfileManager;
    if(profileManager?.modifyCachedFullUser) {
      profileManager.modifyCachedFullUser(id,(userFull:any)=>{
        if(theme) userFull.theme={_:'chatTheme',emoticon:theme.emoticon};
        else delete userFull.theme;
      });
    }
  }

  async setChatWallPaper(peerId:number,options:{wallPaper?:any;revert?:boolean;forBoth?:boolean;fromMessageId?:number;justUploaded?:boolean}={}):Promise<void> {
    const id=Number(peerId);
    if(!Number.isSafeInteger(id)||id<=0) throw new Error('HOVIYAT_CHAT_WALLPAPER_PRIVATE_CHAT_ONLY');
    if(options.forBoth||options.fromMessageId||options.justUploaded) {
      throw new Error('HOVIYAT_SHARED_WALLPAPER_UNAVAILABLE');
    }
    if(options.wallPaper&&options.wallPaper._!=='wallPaperNoFile') {
      throw new Error('HOVIYAT_WALLPAPER_UPLOAD_UNAVAILABLE');
    }

    const state=structuredClone(this.chatWallpaperState());
    if(options.revert||!options.wallPaper) delete state[String(id)];
    else state[String(id)]={...NO_WALLPAPER};
    await dispatchHoviyatStateManager('pushToState',['chatWallpapers',state]);

    const profileManager=(rootScope as any).managers?.appProfileManager;
    if(profileManager?.modifyCachedFullUser) {
      profileManager.modifyCachedFullUser(id,(userFull:any)=>{
        if(options.revert||!options.wallPaper) delete userFull.wallpaper;
        else userFull.wallpaper={...NO_WALLPAPER};
      });
    }
  }

  async getUniqueGiftChatThemes(_loadMore?:boolean):Promise<{themes:any[];hasMore:boolean}> {
    return {themes:[],hasMore:false};
  }
}
