import {beforeEach,describe,expect,it,vi} from 'vitest';

const backend=vi.hoisted(()=>({
  state:{chatThemes:{} as Record<string,any>,chatWallpapers:{} as Record<string,any>},
  dispatch:vi.fn(async(method:string,args:any[])=>{
    if(method==='pushToState') backend.state[args[0] as keyof typeof backend.state]=args[1] as any;
  })
}));
vi.mock('./stateStore',()=>({
  readHoviyatState:()=>backend.state,
  dispatchHoviyatStateManager:backend.dispatch
}));
vi.mock('@lib/rootScope',()=>({default:{managers:{}}}));

import {HoviyatThemesManager} from './themesManager';

describe('HOVIYAT chat themes and wallpapers',()=>{
  let manager:HoviyatThemesManager;
  beforeEach(()=>{
    backend.state.chatThemes={};
    backend.state.chatWallpapers={};
    backend.dispatch.mockClear();
    manager=new HoviyatThemesManager({} as any);
  });

  it('persists and removes supported private-chat themes',async()=>{
    await manager.setChatTheme(42,{_:'chatTheme',emoticon:'🌅'});
    expect(backend.state.chatThemes['42']).toEqual({_:'chatTheme',emoticon:'🌅'});
    await manager.setChatTheme(42,undefined);
    expect(backend.state.chatThemes['42']).toBeUndefined();
  });

  it('rejects unsupported gift themes and uploads instead of pretending they work',async()=>{
    await expect(manager.setChatTheme(42,{_:'chatThemeUniqueGift'})).rejects.toThrow('HOVIYAT_UNIQUE_GIFT_CHAT_THEMES_UNAVAILABLE');
    await expect(manager.setChatWallPaper(42,{wallPaper:{_:'wallPaper'}})).rejects.toThrow('HOVIYAT_WALLPAPER_UPLOAD_UNAVAILABLE');
    expect(await manager.getWallPapers()).toHaveLength(1);
    expect(await manager.getThemes()).toEqual([]);
  });

  it('stores the supported no-wallpaper setting per private chat',async()=>{
    await manager.setChatWallPaper(42,{wallPaper:{_:'wallPaperNoFile',id:0}});
    expect(backend.state.chatWallpapers['42']._).toBe('wallPaperNoFile');
    await manager.setChatWallPaper(42,{revert:true});
    expect(backend.state.chatWallpapers['42']).toBeUndefined();
  });
});
