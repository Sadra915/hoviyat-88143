import {describe,expect,it,vi} from 'vitest';
import {HoviyatStoriesManager} from './storiesManager';

function makeBackend(result:{data:any[]|null;error:any}) {
  const calls:any[]=[];
  const chain:any={};
  chain.select=vi.fn((...args:any[])=>{calls.push(['select',...args]);return chain;});
  chain.gt=vi.fn((...args:any[])=>{calls.push(['gt',...args]);return chain;});
  chain.is=vi.fn((...args:any[])=>{calls.push(['is',...args]);return chain;});
  chain.limit=vi.fn(async(...args:any[])=>{calls.push(['limit',...args]);return result;});
  const from=vi.fn((table:string)=>{calls.push(['from',table]);return chain;});
  const supabase:any={from};
  return {supabase,from,calls,chain};
}

describe('HOVIYAT Stories bootstrap adapter',()=>{
  it('returns the native empty Stories feed when Supabase has no live, non-archived stories',async()=>{
    const backend=makeBackend({data:[],error:null});
    const manager=new HoviyatStoriesManager(backend.supabase);
    const feed=await manager.getAllStories();

    expect(backend.from).toHaveBeenCalledWith('stories');
    expect(backend.calls).toContainEqual(['select','id']);
    expect(backend.calls.some(([name,field])=>name==='gt'&&field==='expires_at')).toBe(true);
    expect(backend.calls).toContainEqual(['is','archived_at',null]);
    expect(feed).toMatchObject({
      _: 'stories.allStories',
      pFlags:{},
      count:0,
      peer_stories:[],
      chats:[],
      users:[],
      stealth_mode:{_:'storiesStealthMode'}
    });
    expect(feed.state).toBe('hoviyat-stories-v1');
  });

  it('keeps the Web K stealth-mode query fail-safe without claiming an active stealth session',async()=>{
    const backend=makeBackend({data:[],error:null});
    const manager=new HoviyatStoriesManager(backend.supabase);
    await expect(manager.getStealthMode()).resolves.toEqual({_:'storiesStealthMode'});
  });

  it('does not make Stories database availability a fatal messenger startup dependency',async()=>{
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>undefined);
    const backend=makeBackend({data:null,error:{message:'temporary story feed outage'}});
    const manager=new HoviyatStoriesManager(backend.supabase);
    const feed=await manager.getAllStories(false,undefined,true);

    expect(feed.peer_stories).toEqual([]);
    expect(feed.count).toBe(0);
    expect(warn).toHaveBeenCalledWith('[HOVIYAT] story feed unavailable during startup:','temporary story feed outage');
    warn.mockRestore();
  });
  it('keeps archive navigation hidden until HOVIYAT can render archived story media',()=>{\n    const backend=makeBackend({data:[],error:null});\n    const manager=new HoviyatStoriesManager(backend.supabase);\n    expect(manager.hasArchive()).toBe(false);\n  });\n\n});
