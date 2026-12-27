import {dispatchHoviyatStateManager,readHoviyatState} from './stateStore';
import rootScope from '@lib/rootScope';
import type {MyDialogFilter} from '@lib/storages/filters';

type DialogFilterLike = Omit<MyDialogFilter,'id'|'pFlags'|'title'|'includePeerIds'|'pinnedPeerIds'|'localId'> & {
  id:number;
  localId?:number;
  title:{_:'textWithEntities';text:string;entities:any[]};
  pFlags:Record<string,boolean|undefined>;
  includePeerIds:number[];
  excludePeerIds:number[];
  pinnedPeerIds:number[];
};


const emptyFilter=(id:number,flag:string,localId:number):DialogFilterLike=>({
  _:'dialogFilter',
  id,
  localId,
  title:{_:'textWithEntities',text:id===0?'All chats':'Archive',entities:[]},
  pFlags:{[flag]:true},
  pinnedPeerIds:[],
  includePeerIds:[],
  excludePeerIds:[],
  pinned_peers:[],
  include_peers:[],
  exclude_peers:[]
} as unknown as DialogFilterLike);

export class HoviyatFiltersManager {
  private all=emptyFilter(0,'exclude_archived',0);
  private archive=emptyFilter(1,'exclude_unarchived',1);

  constructor(
    private readonly dialogs:any,
    private readonly users:any
  ) {}

  private filters():DialogFilterLike[] {
    const saved=(readHoviyatState() as any).filtersArr;
    return Array.isArray(saved)
      ? saved.filter((f:any)=>f&&Number.isInteger(Number(f.id))&&Number(f.id)>1).map((f:any)=>this.normalize(f))
      : [];
  }

  private normalize(filter:any):DialogFilterLike {
    return {
      ...filter,
      _:'dialogFilter',
      id:Number(filter.id),
      title:filter.title&&typeof filter.title==='object'
        ? filter.title
        : {_:'textWithEntities',text:String(filter.title||''),entities:[]},
      pFlags:filter.pFlags&&typeof filter.pFlags==='object'?filter.pFlags:{},
      pinnedPeerIds:Array.isArray(filter.pinnedPeerIds)?filter.pinnedPeerIds.map(Number):[],
      includePeerIds:Array.isArray(filter.includePeerIds)?filter.includePeerIds.map(Number):[],
      excludePeerIds:Array.isArray(filter.excludePeerIds)?filter.excludePeerIds.map(Number):[],
      pinned_peers:Array.isArray(filter.pinned_peers)?filter.pinned_peers:[],
      include_peers:Array.isArray(filter.include_peers)?filter.include_peers:[],
      exclude_peers:Array.isArray(filter.exclude_peers)?filter.exclude_peers:[]
    } as unknown as DialogFilterLike;
  }

  async getDialogFilters():Promise<DialogFilterLike[]> {
    return [this.all,this.archive,...this.filters()].map((f)=>this.normalize(f));
  }

  async getDialogFiltersToStart():Promise<DialogFilterLike[]> {
    return this.getDialogFilters();
  }

  getFilter(filterId:number):DialogFilterLike|undefined {
    if(filterId===0) return this.all;
    if(filterId===1) return this.archive;
    return this.filters().find((f)=>f.id===filterId);
  }

  getFilters():Record<string,DialogFilterLike> {
    return Object.fromEntries([this.all,this.archive,...this.filters()].map((f)=>[String(f.id),f]));
  }

  async syncDialogFilters():Promise<void> {
    // HOVIYAT folders are device/account state, not Telegram MTProto filters.
    return;
  }

  async getSuggestedDialogsFilters():Promise<any[]> {
    return [];
  }

  testDialogForFilter(dialog:any,filter?:DialogFilterLike):boolean {
    if(!dialog||!filter) return true;
    const peerId=Number(dialog.peerId);
    if(!Number.isSafeInteger(peerId)||peerId===0) return false;
    if(filter.id===0) return Number(dialog.folder_id||0)!==1;
    if(filter.id===1) return Number(dialog.folder_id||0)===1;
    if(filter.excludePeerIds.includes(peerId)) return false;
    if(filter.includePeerIds.includes(peerId)||filter.pinnedPeerIds.includes(peerId)) return true;
    const flags=filter.pFlags||{};
    if(flags.exclude_archived&&Number(dialog.folder_id||0)===1) return false;
    if(flags.exclude_read&&Number(dialog.unread_count||0)<=0) return false;
    if(peerId<0) {
      if(this.dialogs.isBroadcast(peerId)) return Boolean(flags.broadcasts);
      return Boolean(flags.groups);
    }
    if(this.users.isBot(Math.abs(peerId))) return Boolean(flags.bots);
    const contact=this.users.isContact(Math.abs(peerId));
    if(contact&&flags.contacts) return true;
    if(!contact&&flags.non_contacts) return true;
    return false;
  }

  saveDialogFilter(filter:any,update=true,silent=false):DialogFilterLike {
    const normalized=this.normalize(filter);
    if(normalized.id<=1) return normalized;
    const all=this.filters();
    const index=all.findIndex((f)=>f.id===normalized.id);
    if(index>=0) {
      normalized.localId=all[index].localId;
      all[index]=normalized;
    } else {
      normalized.localId=normalized.localId??Math.max(1,...all.map((f)=>Number(f.localId||0)))+1;
      all.push(normalized);
    }
    void dispatchHoviyatStateManager('pushToState',['filtersArr',all]).catch(():void=>undefined);
    if(!silent) (rootScope as any).dispatchEvent(index>=0&&update?'filter_update':'filter_new',normalized);
    return normalized;
  }

  async createDialogFilter(filter:any,prepend=false):Promise<DialogFilterLike> {
    const all=this.filters();
    const id=Math.max(1,...all.map((f)=>f.id))+1;
    const created=this.normalize({...filter,id,localId:Math.max(1,...all.map((f)=>Number(f.localId||0)))+1});
    const saved=this.saveDialogFilter(created,false,true);
    if(prepend) {
      const order=[0,1,saved.id,...all.map((f)=>f.id)];
      await this.updateDialogFiltersOrder(order);
    } else {
      (rootScope as any).dispatchEvent('filter_new',saved);
    }
    return saved;
  }

  async updateDialogFilter(filter:any,remove=false,prepend=false):Promise<DialogFilterLike|undefined> {
    const all=this.filters();
    const id=Number(filter?.id);
    if(!Number.isSafeInteger(id)||id<=1) throw new Error('HOVIYAT_INVALID_FOLDER_ID');
    const previous=all.find((f)=>f.id===id);
    let next=all.filter((f)=>f.id!==id);
    if(!remove) {
      const normalized=this.normalize({...filter,localId:previous?.localId??filter.localId});
      next.push(normalized);
    }
    await dispatchHoviyatStateManager('pushToState',['filtersArr',next]);
    if(remove) {
      (rootScope as any).dispatchEvent('filter_delete',previous||{id});
      return undefined;
    }
    const saved=next.find((f)=>f.id===id)!;
    (rootScope as any).dispatchEvent(previous?'filter_update':'filter_new',saved);
    if(prepend) {
      await this.updateDialogFiltersOrder([0,1,id,...next.filter((f)=>f.id!==id).map((f)=>f.id)]);
    }
    return saved;
  }

  async updateDialogFiltersOrder(order:number[]):Promise<void> {
    const all=this.filters();
    const unique=[...new Set(order.filter((id)=>Number.isInteger(id)))];
    const byId=new Map(all.map((f)=>[f.id,f]));
    const sorted=unique.filter((id)=>byId.has(id)).map((id)=>byId.get(id)!);
    for(const filter of all) if(!sorted.some((f)=>f.id===filter.id)) sorted.push(filter);
    sorted.forEach((f,index)=>{f.localId=index+2;});
    await dispatchHoviyatStateManager('pushToState',['filtersArr',sorted]);
    (rootScope as any).dispatchEvent('filter_order',[0,1,...sorted.map((f)=>f.id)]);
  }

  getOutputDialogFilter(filter:any):DialogFilterLike {
    return this.normalize(structuredClone(filter));
  }

  async toggleDialogPin(peerId:number,filterId:number):Promise<void> {
    return this.toggleDialogsPin(filterId,[peerId],!this.isPinned(peerId,filterId));
  }

  private isPinned(peerId:number,filterId:number):boolean {
    const filter=this.getFilter(filterId);
    if(filter) return filter.pinnedPeerIds.includes(peerId);
    const state=readHoviyatState() as any;
    return Boolean(state.pinnedOrders?.[filterId]?.includes(peerId));
  }

  async toggleDialogsPin(filterId:number,peerIds:number[],pinned:boolean):Promise<void> {
    const filter=this.getFilter(filterId);
    const ids=[...new Set(peerIds.map(Number).filter((id)=>Number.isSafeInteger(id)&&id!==0))];
    if(filter&&filterId>1) {
      const rest=filter.pinnedPeerIds.filter((id)=>!ids.includes(id));
      return void await this.updateDialogFilter({...filter,pinnedPeerIds:pinned?[...ids,...rest]:rest});
    }
    const state=readHoviyatState() as any;
    const orders={...(state.pinnedOrders||{})};
    const rest=(orders[filterId]||[]).filter((id:number)=>!ids.includes(id));
    orders[filterId]=pinned?[...ids,...rest]:rest;
    await dispatchHoviyatStateManager('pushToState',['pinnedOrders',orders]);
  }

  async reorderPinnedDialogs(filterId:number,order:number[]):Promise<void> {
    const current=this.getFilter(filterId)?.pinnedPeerIds
      ?? ((readHoviyatState() as any).pinnedOrders?.[filterId]||[]);
    const currentSet=new Set<number>(current);
    const next=order.filter((id)=>currentSet.has(id));
    if(next.length!==currentSet.size) throw new Error('PINNED_DIALOGS_CHANGED');
    if(filterId>1) {
      const filter=this.getFilter(filterId);
      if(!filter) throw new Error('PINNED_DIALOGS_CHANGED');
      await this.updateDialogFilter({...filter,pinnedPeerIds:next});
    } else {
      const state=readHoviyatState() as any;
      const orders={...(state.pinnedOrders||{}),[filterId]:next};
      await dispatchHoviyatStateManager('pushToState',['pinnedOrders',orders]);
    }
  }

  isFilterIdAvailable(filterId:number):boolean {
    return filterId<=1||this.filters().some((f)=>f.id===filterId);
  }
}
