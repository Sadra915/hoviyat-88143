import type {SupabaseClient} from '@supabase/supabase-js';

type StoryFeed={
  _:'stories.allStories';
  flags?:number;
  pFlags:{has_more?:true};
  count:number;
  state:string;
  peer_stories:any[];
  chats:any[];
  users:any[];
  stealth_mode:{_:'storiesStealthMode';flags?:number;active_until_date?:number;cooldown_until_date?:number};
};

export class HoviyatStoriesManager {
  private stealthMode:StoryFeed['stealth_mode']={_:'storiesStealthMode'};
  private feedState='hoviyat-stories-v1';

  constructor(private readonly supabase:SupabaseClient) {}

  /**
   * The upstream sidebar asks this while constructing its burger menu.
   * HOVIYAT story media playback is intentionally unavailable, so keep the
   * archive navigation hidden rather than exposing an archive the UI cannot render.
   */
  hasArchive():boolean {
    return false;
  }

  async getAllStories(_next?:boolean,_state?:string,_hidden?:boolean):Promise<StoryFeed> {
    // Read the canonical HOVIYAT story feed state. Active story media is deliberately
    // not projected into the upstream TL StoryItem model until private-media playback
    // is wired into the native Story viewer; returning fabricated media would be unsafe.
    const {data,error}=await this.supabase
      .from('stories')
      .select('id')
      .gt('expires_at',new Date().toISOString())
      .is('archived_at',null)
      .limit(1);

    if(error) {
      // Stories are an optional surface; a read outage must not prevent chat startup.
      console.warn('[HOVIYAT] story feed unavailable during startup:',error.message);
    } else if((data||[]).length>0) {
      console.warn('[HOVIYAT] Active stories are hidden until private Story media playback is ported.');
    }

    return {
      _:'stories.allStories',
      pFlags:{},
      count:0,
      state:this.feedState,
      peer_stories:[],
      chats:[],
      users:[],
      stealth_mode:{...this.stealthMode}
    };
  }

  /**
   * Telegram's pinned-story surface is optional in HOVIYAT. Until pinned story
   * media is fully ported, expose the canonical empty collection rather than
   * allowing an unported manager call to abort chat/bootstrap flows.
   */
  async getPinnedStories(_peerId:number,_limit:number,_offsetId=0):Promise<{count:number;stories:any[];pinnedToTop:Map<number,number>}> {
    return {count:0,stories:[],pinnedToTop:new Map<number,number>()};
  }

  async getStealthMode():Promise<StoryFeed['stealth_mode']> {
    return {...this.stealthMode};
  }
}
