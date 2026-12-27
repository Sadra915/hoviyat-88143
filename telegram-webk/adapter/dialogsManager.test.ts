import {beforeEach,describe,expect,it,vi} from 'vitest';

const backend=vi.hoisted(()=>({state:{filtersArr:[] as any[],pinnedOrders:{} as Record<string,number[]>}}));
vi.mock('./stateStore',()=>({readHoviyatState:()=>backend.state}));

import {HoviyatDialogsManager} from './dialogsManager';

describe('HOVIYAT dialog folders and pin order',()=>{
  let manager:HoviyatDialogsManager;
  beforeEach(()=>{
    backend.state={
      filtersArr:[{
        _:'dialogFilter',id:2,localId:2,
        title:{_:'textWithEntities',text:'Friends',entities:[]},
        pFlags:{contacts:true},
        includePeerIds:[],excludePeerIds:[],pinnedPeerIds:[-7,42]
      }],
      pinnedOrders:{0:[-9,42]}
    };
    manager=new HoviyatDialogsManager({} as any,{isBot:(id:number)=>id===99,isContact:(id:number)=>id===42} as any);
    const internals=manager as any;
    internals.dialogs=new Map([
      [42,{_:'dialog',peerId:42,folder_id:0,unread_count:2,index_0:100}],
      [99,{_:'dialog',peerId:99,folder_id:0,unread_count:0,index_0:300}],
      [-7,{_:'dialog',peerId:-7,folder_id:0,unread_count:1,index_0:200}],
      [-9,{_:'dialog',peerId:-9,folder_id:0,unread_count:0,index_0:400}]
    ]);
    internals.chats=new Map([
      [7,{_:'chat',id:7,pFlags:{}}],
      [9,{_:'channel',id:9,pFlags:{broadcast:true}}]
    ]);
  });

  it('uses the account filter definition instead of showing every dialog in a custom folder',()=>{
    expect(manager.getFolderDialogs(2).map(dialog=>dialog.peerId)).toEqual([-7,42]);
  });

  it('orders pinned dialogs first and preserves the exact pin order',()=>{
    expect(manager.getPinnedOrderForFilter(0)).toEqual([-9,42]);
    expect(manager.getFolderDialogs(0).map(dialog=>dialog.peerId).slice(0,2)).toEqual([-9,42]);
    expect(manager.isDialogPinned(-9,0)).toBe(true);
    expect(manager.isDialogPinned(-7,0)).toBe(false);
    expect(manager.isDialogPinned(-7,2)).toBe(true);
  });

  it('calculates folder unread counts from only the dialogs in that folder',()=>{
    const result=manager.getFolder(2);
    expect(result.count).toBe(2);
    expect(result.unreadMessagesCount).toBe(3);
    expect(manager.getFolderUnreadCount(2)).toEqual({
      unreadUnmutedCount:2,unreadCount:2,unreadMentionsCount:0
    });
  });

  it('honours granular Supabase administrator rights instead of treating every admin as all-powerful',()=>{
    const internals=manager as any;
    internals.currentUid='admin-uuid';
    internals.membersByChatId.set(7,new Set(['owner-uuid','admin-uuid']));
    internals.adminsByChatId.set(7,new Set(['admin-uuid']));
    internals.ownersByChatId.set(7,'owner-uuid');
    internals.adminRightsByChatId.set(7,{change_info:true,invite_users:true,change_permissions:false,ban_users:false});

    expect(manager.hasRights(7,'change_info')).toBe(true);
    expect(manager.hasRights(7,'invite_users')).toBe(true);
    expect(manager.hasRights(7,'change_permissions')).toBe(false);
    expect(manager.hasRights(7,'ban_users')).toBe(false);
  });
});
