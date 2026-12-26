import type {SupabaseClient} from '@supabase/supabase-js';
import {dispatchHoviyatStateManager,readHoviyatState} from './stateStore';

export class HoviyatThemesManager {
  constructor(private readonly supabase:SupabaseClient) {}

  async getWallPapers():Promise<any[]> {
    // HOVIYAT currently supports the built-in no-wallpaper option. Uploaded
    // wallpaper files need the dedicated media upload pipeline before listing.
    return [{_:'wallPaperNoFile',id:0,pFlags:{default:true}}];
  }

  async setChatTheme(peerId:number,theme?:any):Promise<void> {
    if(!Number.isSafeInteger(Number(peerId))||Number(peerId)===0) throw new Error('HOVIYAT_INVALID_PEER_ID');
    if(theme?._==='chatThemeUniqueGift') throw new Error('HOVIYAT_UNIQUE_GIFT_CHAT_THEMES_UNAVAILABLE');
    if(theme!==undefined&&theme?._!=='chatTheme') throw new Error('HOVIYAT_UNSUPPORTED_CHAT_THEME');
    if(theme&&(!theme.emoticon||typeof theme.emoticon!=='string'||theme.emoticon.length>32)) {
      throw new Error('HOVIYAT_INVALID_CHAT_THEME');
    }
    const state=structuredClone((readHoviyatState() as any).chatThemes||{});
    if(theme) state[String(peerId)]={_:'chatTheme',emoticon:theme.emoticon};
    else delete state[String(peerId)];
    await dispatchHoviyatStateManager('pushToState',['chatThemes',state]);
  }

  async getUniqueGiftChatThemes(_loadMore?:boolean):Promise<{themes:any[];hasMore:boolean}> {
    return {themes:[],hasMore:false};
  }
}
