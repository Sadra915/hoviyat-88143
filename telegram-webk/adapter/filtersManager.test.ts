import {beforeEach,describe,expect,it,vi} from 'vitest';

const backend=vi.hoisted(()=>({
  state:{filtersArr:[] as any[],pinnedOrders:{} as Record<string,number[]>},
  dispatch:vi.fn(async(method:string,args:unknown[])=>{
    if(method==='pushToState') {
      const [key,value]=args as [string,unknown];
      (backend.state as any)[key]=value;
    }
  }),
  events:[] as Array<[string,unknown]>
}));

vi.mock('./stateStore',()=>({
  readHoviyatState:()=>backend.state,
  dispatchHoviyatStateManager:backend.dispatch
}));
vi.mock('@lib/rootScope',()=>({
  default:{dispatchEvent:(name:string,value:unknown)=>backend.events.push([name,value])}
}));

import {HoviyatFiltersManager} from './filtersManager';

describe('HOVIYAT custom folder manager',()=>{
  let manager:HoviyatFiltersManager;
  const dialogs={isBroadcast:(id:number)=>id===-9};
  const users={isBot:(id:number)=>id===99,isContact:(id:number)=>id===42};

  beforeEach(()=>{
    backend.state.filtersArr=[];
    backend.state.pinnedOrders={};
    backend.events.length=0;
    backend.dispatch.mockClear();
    manager=new HoviyatFiltersManager(dialogs,users);
  });

  it('loads All and Archive and persists custom filters per authenticated account',async()=>{
    const created=await manager.createDialogFilter({
      title:{_:'textWithEntities',text:'Friends',entities:[]},
      pFlags:{contacts:true},includePeerIds:[],excludePeerIds:[],pinnedPeerIds:[42]
    });
    expect(created.id).toBe(2);
    expect((await manager.getDialogFilters()).map((filter)=>filter.id)).toEqual([0,1,2]);
    expect(manager.getFilter(2)?.title.text).toBe('Friends');
    expect(backend.dispatch).toHaveBeenCalledWith('pushToState',[
      'filtersArr',expect.arrayContaining([expect.objectContaining({id:2})])
    ]);
  });

  it('filters contacts, groups, channels, bots and explicit includes/excludes',()=>{
    const filter:any=manager.saveDialogFilter({
      id:2,title:{_:'textWithEntities',text:'My chats',entities:[]},
      pFlags:{contacts:true,groups:true,broadcasts:true,bots:true},
      includePeerIds:[],excludePeerIds:[42],pinnedPeerIds:[77]
    });
    const dialog=(peerId:number,unread=0)=>({peerId,unread_count:unread,folder_id:0});
    expect(manager.testDialogForFilter(dialog(42),filter)).toBe(false);
    expect(manager.testDialogForFilter(dialog(42),{...filter,excludePeerIds:[]})).toBe(true);
    expect(manager.testDialogForFilter(dialog(-7),filter)).toBe(true);
    expect(manager.testDialogForFilter(dialog(-9),filter)).toBe(true);
    expect(manager.testDialogForFilter(dialog(99),filter)).toBe(true);
    expect(manager.testDialogForFilter(dialog(77),filter)).toBe(true);
  });

  it('reorders pins without losing membership and persists the new order',async()=>{
    await manager.createDialogFilter({
      title:{_:'textWithEntities',text:'Pinned',entities:[]},
      pFlags:{groups:true},includePeerIds:[],excludePeerIds:[],pinnedPeerIds:[-7,42]
    });
    await manager.reorderPinnedDialogs(2,[42,-7]);
    expect(manager.getFilter(2)?.pinnedPeerIds).toEqual([42,-7]);
    await expect(manager.reorderPinnedDialogs(2,[42])).rejects.toThrow('PINNED_DIALOGS_CHANGED');
  });

  it('updates and deletes a custom folder while protecting real folders',async()=>{
    const created=await manager.createDialogFilter({
      title:{_:'textWithEntities',text:'Work',entities:[]},pFlags:{},includePeerIds:[],excludePeerIds:[],pinnedPeerIds:[]
    });
    await manager.updateDialogFilter({...created,title:{_:'textWithEntities',text:'Office',entities:[]}});
    expect(manager.getFilter(created.id)?.title.text).toBe('Office');
    await manager.updateDialogFilter(created,true);
    expect(manager.getFilter(created.id)).toBeUndefined();
    await expect(manager.updateDialogFilter({id:0},true)).rejects.toThrow('HOVIYAT_INVALID_FOLDER_ID');
  });
});
