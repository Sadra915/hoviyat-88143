import {beforeEach,describe,expect,it,vi} from 'vitest';

const backend=vi.hoisted(()=>({
  state:{chatThemes:{} as Record<string,any>,chatWallpapers:{} as Record<string,any>},
  dispatch:vi.fn(async(method:string,args:any[])=>{
    if(method==='pushToState') backend.state[args[0] as keyof typeof backend.state]=args[1] as any;
  }),
  background:{
    setBackgroundUrlToCache:vi.fn(),
    deleteBackgroundUrlFromCache:vi.fn()
  }
}));
vi.mock('./stateStore',()=>({
  readHoviyatState:()=>backend.state,
  dispatchHoviyatStateManager:backend.dispatch
}));
vi.mock('@lib/rootScope',()=>({default:{managers:{}}}));
vi.mock('@lib/chatBackgroundStore',()=>({default:backend.background}));
vi.mock('./supabaseClient',()=>({hoviyatSupabase:{}}));

import {HoviyatThemesManager} from './themesManager';

const wallpaperRows:any[]=[{
  id:1,user_id:'user-1',storage_path:'user-1/wallpaper.jpg',
  file_name:'wallpaper.jpg',mime_type:'image/jpeg',byte_size:1200,
  created_at:'2026-12-26T19:00:00.000Z'
}];
const giftRows:any[]=[{
  id:'f0000000-0000-0000-0000-000000000001',
  gift_key:'theme_sunset',sender_id:'sender-1',recipient_id:'user-1',
  created_at:'2026-12-26T19:00:00.000Z'
}];
const catalogRows:any[]=[{
  gift_key:'theme_sunset',title:'تم هدیه‌ای غروب',emoji:'🌇',
  active:true,theme_enabled:true,chat_theme_emoticon:'🌇',
  chat_theme_settings:{base_theme:'baseThemeClassic',accent_color:15105590,outbox_accent_color:14444063,message_colors:[16758198,15105590]}
}];

function makeSupabase(){
  const rowsFor=(table:string,filters:Record<string,any>)=>{
    const source=table==='hoviyat_webk_wallpapers'?wallpaperRows:
      table==='hoviyat_user_gifts'?giftRows:
      table==='hoviyat_gift_catalog'?catalogRows:[];
    return source.filter(row=>Object.entries(filters).every(([key,value])=>{
      if(Array.isArray(value)) return value.includes(row[key]);
      return row[key]===value;
    }));
  };
  return {
    auth:{getUser:vi.fn(async()=>({data:{user:{id:'user-1'}},error:null}))},
    from:vi.fn((table:string)=>{
      const filters:Record<string,any>={};
      const query:any={
        select:()=>query,
        eq:(key:string,value:any)=>{filters[key]=value;return query;},
        in:(key:string,value:any[])=>{filters[key]=value;return query;},
        order:()=>Promise.resolve({data:rowsFor(table,filters),error:null}),
        maybeSingle:()=>Promise.resolve({data:rowsFor(table,filters)[0]||null,error:null}),
        insert:()=>query,
        delete:()=>query,
        then:(resolve:any,reject:any)=>Promise.resolve({data:rowsFor(table,filters),error:null}).then(resolve,reject)
      };
      return query;
    }),
    storage:{from:vi.fn(()=>({
      createSignedUrl:vi.fn(async(path:string)=>({data:{signedUrl:`https://signed.example/${path}`},error:null})),
      remove:vi.fn(async()=>({data:[],error:null}))
    }))}
  } as any;
}

describe('HOVIYAT chat themes and wallpapers',()=>{
  let manager:HoviyatThemesManager;
  let supabase:any;
  beforeEach(()=>{
    backend.state.chatThemes={};
    backend.state.chatWallpapers={};
    backend.dispatch.mockClear();
    backend.background.setBackgroundUrlToCache.mockClear();
    supabase=makeSupabase();
    manager=new HoviyatThemesManager(supabase);
  });

  it('persists and removes supported private-chat themes',async()=>{
    await manager.setChatTheme(42,{_:'chatTheme',emoticon:'🌅'});
    expect(backend.state.chatThemes['42']).toEqual({_:'chatTheme',emoticon:'🌅'});
    await manager.setChatTheme(42,undefined);
    expect(backend.state.chatThemes['42']).toBeUndefined();
  });

  it('loads private uploaded wallpapers and signs them for the original picker',async()=>{
    const wallpapers=await manager.getWallPapers();
    expect(wallpapers).toHaveLength(1);
    expect(wallpapers[0].slug).toBe('hoviyat-wallpaper-1');
    expect((wallpapers[0] as any).hoviyat_url).toBe('https://signed.example/user-1/wallpaper.jpg');
    expect(backend.background.setBackgroundUrlToCache).toHaveBeenCalledWith({
      slug:'hoviyat-wallpaper-1',
      url:'https://signed.example/user-1/wallpaper.jpg'
    });
  });

  it('applies an uploaded HOVIYAT wallpaper to the selected private chat',async()=>{
    const wallpaper=await manager.getWallPaperById(4_000_000_000_000_001);
    await manager.setChatWallPaper(42,{wallPaper:wallpaper,justUploaded:true});
    expect(backend.state.chatWallpapers['42']).toMatchObject({
      _: 'wallPaper',
      id:4_000_000_000_000_001,
      slug:'hoviyat-wallpaper-1',
      hoviyat_asset_id:'1'
    });
    expect(backend.state.chatWallpapers['42'].hoviyat_url).toBeUndefined();
  });

  it('loads gifted themes from the existing HOVIYAT gift ledger and verifies ownership when applying',async()=>{
    const result=await manager.getUniqueGiftChatThemes();
    expect(result.hasMore).toBe(false);
    expect(result.themes).toHaveLength(1);
    expect(result.themes[0]._).toBe('chatThemeUniqueGift');
    expect(result.themes[0].gift.hoviyat_gift_id).toBe(giftRows[0].id);
    await manager.setChatTheme(42,result.themes[0]);
    expect(backend.state.chatThemes['42']._).toBe('chatThemeUniqueGift');
  });

  it('rejects foreign wallpaper payloads and shared-wallpaper requests rather than silently pretending to sync them',async()=>{
    await expect(manager.setChatWallPaper(42,{wallPaper:{_:'wallPaper',id:10}})).rejects.toThrow('HOVIYAT_WALLPAPER_NOT_FOUND');
    await expect(manager.setChatWallPaper(42,{wallPaper:{_:'wallPaperNoFile',id:0},forBoth:true})).rejects.toThrow('HOVIYAT_SHARED_WALLPAPER_UNAVAILABLE');
  });

  it('stores the supported no-wallpaper setting per private chat',async()=>{
    await manager.setChatWallPaper(42,{wallPaper:{_:'wallPaperNoFile',id:0}});
    expect(backend.state.chatWallpapers['42']._).toBe('wallPaperNoFile');
    await manager.setChatWallPaper(42,{revert:true});
    expect(backend.state.chatWallpapers['42']).toBeUndefined();
  });
});
