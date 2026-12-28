import type {SupabaseClient} from '@supabase/supabase-js';
import {hoviyatSupabase} from './supabaseClient';

type GiftRow={
  gift_key:string;title:string;emoji:string;price_stars:number;description?:string;
  asset_path?:string|null;animation_path?:string|null;background_path?:string|null;
  rarity?:string;premium_only?:boolean;sort_order?:number;
};
type PremiumPlan={
  plan_key:string;title:string;duration_days:number;price_stars:number;
  features?:unknown;sort_order?:number;
};
type StarsPackage={
  package_key:string;title:string;stars_amount:number;price_minor?:number|null;
  currency?:string|null;price_label?:string|null;
};
type LedgerRow={
  id:string;operation_id?:string;amount:number;balance_after:number;
  entry_type:string;reason?:string|null;created_at:string;
};
type BoostRow={
  id:string;operation_id?:string;plan_key:string;target_type:'group'|'channel';
  target_id:string;purchaser_id:string;stars_spent:number;
  starts_at:string;expires_at:string;created_at:string;
};

const CREDIT_TYPES=new Set([
  'admin_grant','stars_topup','transfer_received','paid_post_refund',
  'paid_post_creator_share','paid_post_sale','refund','premium_gift_received'
]);
const REFUND_TYPES=new Set(['paid_post_refund','stars_refund','gift_refund']);
const GIFT_ANIMATIONS=['Gift12','Gift6','Gift3'] as const;

function asArray<T>(value:unknown):T[] {
  return Array.isArray(value)?value as T[]:[];
}
function unix(value:string|undefined|null):number {
  const ms=value?Date.parse(value):Date.now();
  return Number.isFinite(ms)?Math.floor(ms/1000):Math.floor(Date.now()/1000);
}
function numericGiftId(key:string):string {
  let hash=2166136261;
  for(let i=0;i<key.length;i++) {
    hash^=key.charCodeAt(i);
    hash=Math.imul(hash,16777619);
  }
  return String(1_000_000_000+(hash>>>0));
}
function makeStarAmount(amount:number|string):any {
  return {_:'starsAmount',amount:String(amount),nanos:0};
}
function makePremiumOption(plan:PremiumPlan):any {
  const months=Math.max(1,Math.round(Number(plan.duration_days||30)/30));
  const amount=String(Math.max(0,Number(plan.price_stars||0)));
  return {
    _:'premiumSubscriptionOption',
    pFlags:{},
    months,
    currency:'XTR',
    amount,
    hoviyat_plan_key:plan.plan_key
  };
}
function isLedgerCredit(entryType:string):boolean {
  if(CREDIT_TYPES.has(entryType)) return true;
  if(entryType.includes('refund')||entryType.includes('received')||entryType.includes('grant')) return true;
  if(entryType.includes('creator_share')||entryType.includes('topup')) return true;
  return false;
}
function makeLedgerTransaction(row:LedgerRow):any {
  const credit=isLedgerCredit(row.entry_type);
  const amount=Math.abs(Number(row.amount||0))*(credit?1:-1);
  return {
    _:'starsTransaction',
    pFlags:{
      refund:REFUND_TYPES.has(row.entry_type)||undefined,
      gift:row.entry_type.includes('gift')||undefined
    },
    id:String(row.operation_id||row.id),
    amount:makeStarAmount(amount),
    date:unix(row.created_at),
    peer:{_:'starsTransactionPeerUnsupported'},
    title:'هویت',
    description:String(row.reason||row.entry_type||'تراکنش استارز هویت')
  };
}

export class HoviyatEconomyManager {
  private cachedStarsStatus:any;
  private cachedStarsStatusAt=0;
  private readonly appConfig:any={
    premium_promo_order:['double_limits','faster_downloads','voice_to_text','no_ads','unique_reactions','animated_emoji','profile_badge','app_icons'],
    stars_purchase_blocked:false,
    stars_spend_topup_invoice_disabled:false,
    stargifts_pinned_to_top_limit:10,
    stars_usd_sell_rate_x1000:0,
    premium_invoice_slug:''
  };
  private themeParams:any={
    _:'dataJSON',
    data:JSON.stringify({
      bg_color:'#ffffff',
      text_color:'#111111',
      hint_color:'#707579',
      link_color:'#f47721',
      button_color:'#f47721',
      button_text_color:'#ffffff',
      secondary_bg_color:'#f2f2f2'
    })
  };

  getAppConfig():any {
    return {...this.appConfig};
  }

  private readonly apiConfig:any={
    _:'config',
    pFlags:{},
    date:0,
    expires:2147483647,
    test_mode:false,
    this_dc:0,
    dc_options:[],
    dc_txt_domain_name:'',
    chat_size_max:200,
    megagroup_size_max:2000,
    forwarded_count_max:100,
    online_update_period_ms:60000,
    offline_blur_timeout_ms:5000,
    offline_idle_timeout_ms:30000,
    online_cloud_timeout_ms:300000,
    notify_cloud_delay_ms:30000,
    notify_default_delay_ms:1500,
    push_chat_period_ms:60000,
    push_chat_limit:2,
    edit_time_limit:172800,
    revoke_time_limit:172800,
    revoke_pm_time_limit:172800,
    rating_e_decay:2419200,
    stickers_recent_limit:30,
    channels_read_media_period:604800,
    call_receive_timeout_ms:20000,
    call_ring_timeout_ms:90000,
    call_connect_timeout_ms:30000,
    call_packet_timeout_ms:10000,
    me_url_prefix:'',
    caption_length_max:1024,
    message_length_max:4096,
    webfile_dc_id:0,
    reactions_default:{_:'reactionEmoji',emoticon:'👍'}
  };

  getConfig():any {
    // HOVIYAT is an independent Supabase service; this local config deliberately
    // contains no Telegram DC endpoints, app credentials or MTProto transport data.
    return {...this.apiConfig,pFlags:{...this.apiConfig.pFlags},dc_options:[]};
  }

  getPeerColors():any {
    // User/profile color catalogues are not currently sold or customized in HOVIYAT.
    return {_:'help.peerColors',hash:0,colors:[]};
  }

  getPeerProfileColors():any {
    return {_:'help.peerColors',hash:0,colors:[]};
  }


  setThemeParams(input:any):void {
    const raw=typeof input?.data==='string'?input.data:'';
    if(!raw||raw.length>8192) throw new Error('HOVIYAT_THEME_PARAMS_INVALID');
    let parsed:any;
    try { parsed=JSON.parse(raw); }
    catch { throw new Error('HOVIYAT_THEME_PARAMS_INVALID'); }
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)) {
      throw new Error('HOVIYAT_THEME_PARAMS_INVALID');
    }
    const defaults=JSON.parse(this.themeParams.data);
    const allowed=['bg_color','text_color','hint_color','link_color','button_color','button_text_color','secondary_bg_color','header_bg_color','accent_text_color'];
    const safe:any={};
    for(const key of allowed) {
      const value=parsed[key];
      if(typeof value==='string'&&/^#[0-9a-f]{3,8}$/i.test(value)) safe[key]=value;
      else if(typeof value==='string'&&/^rgba?\([0-9\s.,%]+\)$/i.test(value)) safe[key]=value;
      else safe[key]=defaults[key]||'#f47721';
    }
    this.themeParams={_:'dataJSON',data:JSON.stringify(safe)};
  }

  getThemeParams():any {
    return {...this.themeParams};
  }

  constructor(
    private readonly supabase:SupabaseClient=hoviyatSupabase
  ) {}

  async getMyEconomy():Promise<any> {
    const {data,error}=await this.supabase.rpc('get_my_economy');
    if(error) throw error;
    return data||{stars_balance:0,premium_active:false,premium_plan:null,premium_until:null};
  }

  private async ledger(offset=0,limit=30):Promise<LedgerRow[]> {
    const start=Math.max(0,Math.floor(offset));
    const {data,error}=await this.supabase.from('hoviyat_star_ledger')
      .select('id,operation_id,amount,balance_after,entry_type,reason,created_at')
      .order('created_at',{ascending:false})
      .range(start,start+Math.max(1,Math.min(100,limit))-1);
    if(error) throw error;
    return asArray<LedgerRow>(data);
  }

  async getStarsStatus(overwrite=false):Promise<any> {
    if(!overwrite&&this.cachedStarsStatus&&Date.now()-this.cachedStarsStatusAt<15000) {
      return this.cachedStarsStatus;
    }
    const [economy,history]=await Promise.all([this.getMyEconomy(),this.ledger(0,30)]);
    const status:any={
      _:'payments.starsStatus',
      balance:makeStarAmount(Number(economy.stars_balance||0)),
      history:history.map(makeLedgerTransaction),
      next_offset:history.length===30?'30':'',
      chats:[],
      users:[]
    };
    this.cachedStarsStatus=status;
    this.cachedStarsStatusAt=Date.now();
    return status;
  }

  getCachedStarsStatus():any {
    if(Date.now()-this.cachedStarsStatusAt<15000) return this.cachedStarsStatus;
    return undefined;
  }

  async getStarsStatusTon():Promise<never> {
    throw new Error('HOVIYAT_TON_WALLET_NOT_CONFIGURED');
  }

  async getPeerStarsStatus(_peerId:number):Promise<any> {
    return this.getStarsStatus();
  }

  async getStarsTransactions(offset:string='',inbound?:boolean,_ton?:boolean,_peerId?:number):Promise<any> {
    const start=Math.max(0,Number.parseInt(offset||'0',10)||0);
    const rows=await this.ledger(start,30);
    const history=rows.map(makeLedgerTransaction).filter((tx:any)=>{
      if(inbound===undefined) return true;
      return inbound ? Number(tx.amount.amount)>0 : Number(tx.amount.amount)<0;
    });
    return {
      _:'payments.starsStatus',
      balance:makeStarAmount(Number((await this.getMyEconomy()).stars_balance||0)),
      history,
      next_offset:rows.length===30?String(start+30):'',
      chats:[],users:[]
    };
  }

  async getStarsTransactionsByID(id:string):Promise<any> {
    const rows=await this.ledger(0,100);
    return rows.map(makeLedgerTransaction).find((row:any)=>row.id===id);
  }

  async getStarsSubscriptions():Promise<never> {
    throw new Error('HOVIYAT_STARS_SUBSCRIPTIONS_NOT_AVAILABLE');
  }

  async getStarsTopupOptions():Promise<any[]> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_stars_packages');
    if(error) throw error;
    return asArray<StarsPackage>(data).map(item=>({
      _:'starsTopupOption',
      pFlags:{},
      stars:String(item.stars_amount),
      store_product:item.package_key,
      currency:String(item.currency||'XTR'),
      amount:String(item.price_minor??0),
      hoviyat_price_label:item.price_label||'پس از ثبت درخواست، قیمت توسط مدیریت اعلام می‌شود',
      hoviyat_package_key:item.package_key
    }));
  }

  async getStarsGiftOptions(_userId?:number):Promise<any[]> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_stars_packages');
    if(error) throw error;
    return asArray<StarsPackage>(data).map(item=>({
      _:'starsGiftOption',
      pFlags:{},
      stars:String(item.stars_amount),
      store_product:item.package_key,
      currency:'XTR',
      amount:String(item.price_minor??0),
      hoviyat_package_key:item.package_key,
      hoviyat_price_label:item.price_label||'استارز از موجودی هویت منتقل می‌شود'
    }));
  }

  async getPremiumPlans():Promise<PremiumPlan[]> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_premium_plans');
    if(error) throw error;
    return asArray<PremiumPlan>(data);
  }

  async getPremiumPromo():Promise<any> {
    const plans=await this.getPremiumPlans();
    const options=plans.map(makePremiumOption);
    return {
      _:'help.premiumPromo',
      status_text:'هویت پرمیوم',
      status_entities:[],
      video_sections:[],
      videos:[],
      period_options:options,
      users:[]
    };
  }

  async getPremiumGiftCodeOptions():Promise<any[]> {
    const plans=await this.getPremiumPlans();
    return plans.map(plan=>({
      type:'premium',
      months:Math.max(1,Math.round(Number(plan.duration_days||30)/30)),
      discountPercent:0,
      price:String(plan.price_stars||0),
      currency:'XTR',
      priceStars:String(plan.price_stars||0),
      raw:{
        _:'premiumGiftCodeOption',
        pFlags:{},
        users:1,
        months:Math.max(1,Math.round(Number(plan.duration_days||30)/30)),
        currency:'XTR',
        amount:String(plan.price_stars||0),
        hoviyat_plan_key:plan.plan_key,
      }
    }));
  }

  async getPremiumGiftOptions():Promise<any[]> {
    const plans=await this.getPremiumPlans();
    const options=plans.flatMap(plan=>{
      const days=Number(plan.duration_days||0);
      const months=Math.round(days/30);
      const price=Number(plan.price_stars||0);
      // Web K's Premium gift selector only supports 3/6/12 month gifts.
      // Keep other HOVIYAT plans available through the normal Premium flow.
      if(![3,6,12].includes(months)||!Number.isSafeInteger(price)||price<=0) return [];
      const amount=String(price);
      return [{
        type:'premium',
        months,
        discountPercent:0,
        price:amount,
        currency:'XTR',
        priceStars:amount,
        raw:{
          _:'premiumGiftCodeOption',
          pFlags:{},
          users:1,
          months,
          currency:'XTR',
          amount,
          hoviyat_plan_key:String(plan.plan_key)
        }
      }];
    });
    const threeMonth=options.find(option=>option.months===3);
    if(threeMonth) {
      const base=Number(threeMonth.price);
      for(const option of options) {
        if(option.months<=3) continue;
        const undiscounted=base*(option.months/3);
        if(undiscounted>0&&Number(option.price)<undiscounted) {
          option.discountPercent=Math.round((1-Number(option.price)/undiscounted)*10000)/100;
        }
      }
    }
    return options.sort((a,b)=>a.months-b.months);
  }

  reportPremiumPromoShown(_source?:string):void {}
  reportPremiumPromoAccepted():void {}

  private async getGiftCatalog():Promise<GiftRow[]> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_gift_catalog');
    if(error) throw error;
    return asArray<GiftRow>(data);
  }

  private mapGift(item:GiftRow):any {
    const id=numericGiftId(item.gift_key);
    return {
      type:'stargift',
      raw:{
        _:'starGift',
        pFlags:{require_premium:item.premium_only||undefined},
        id,
        sticker:{_:'documentEmpty',id:0},
        stars:String(item.price_stars),
        availability_remains:100000,
        availability_total:100000,
        convert_stars:String(Math.floor(Number(item.price_stars)*0.8)),
        first_sale_date:unix(new Date().toISOString()),
        last_sale_date:unix(new Date().toISOString()),
        title:item.title,
        hoviyat_gift_key:item.gift_key,
        hoviyat_emoji:item.emoji,
        hoviyat_asset_path:item.asset_path||undefined,
        hoviyat_animation_path:item.animation_path||undefined,
        hoviyat_animation_asset:item.rarity==='epic'?'Gift12':item.rarity==='rare'?'Gift6':'Gift3',
        hoviyat_background_path:item.background_path||undefined,
        hoviyat_rarity:item.rarity||'common'
      },
      sticker:{_:'documentEmpty',id:0},
      hoviyat_emoji:item.emoji,
      hoviyat_animation_path:item.animation_path||undefined,
      hoviyat_animation_asset:item.rarity==='epic'?'Gift12':item.rarity==='rare'?'Gift6':'Gift3',
      collectibleAttributes:undefined
    };
  }

  async getStarGiftOptions():Promise<any[]> {
    return (await this.getGiftCatalog()).map(item=>this.mapGift(item));
  }

  async getGiftBySlug(slug:string):Promise<any> {
    const key=String(slug||'').replace(/^hoviyat-gift-/,'');
    const catalog=await this.getGiftCatalog();
    const row=catalog.find(item=>item.gift_key===key);
    return row?this.mapGift(row):undefined;
  }

  async getSavedGiftBySlug(slug:string):Promise<any> {
    return this.getGiftBySlug(slug);
  }

  async wrapGift(gift:any):Promise<any> {
    const key=String(gift?.hoviyat_gift_key||'');
    if(!key) return {type:'stargift',raw:gift,sticker:gift?.sticker};
    const catalog=await this.getGiftCatalog();
    const row=catalog.find(item=>item.gift_key===key);
    return row?this.mapGift(row):{type:'stargift',raw:gift,sticker:null,hoviyat_emoji:gift?.hoviyat_emoji};
  }

  async wrapGiftFromMessage(message:any):Promise<any> {
    const action=message?.action;
    if(action?._!=='messageActionStarGift') throw new Error('HOVIYAT_UNSUPPORTED_GIFT_SERVICE_ACTION');
    const gift=await this.wrapGift(action.gift);
    const incoming=!Boolean(message?.pFlags?.out);
    const fromPeer=incoming?message.peer_id:message.from_id;
    const saved={
      _:'savedStarGift',
      pFlags:{unsaved:true,can_upgrade:action.pFlags?.can_upgrade||undefined},
      from_id:fromPeer,
      date:Number(message.date||Math.floor(Date.now()/1000)),
      gift:action.gift,
      message:action.message,
      msg_id:Number(message.id||message.mid||0),
      convert_stars:action.gift?.convert_stars,
      upgrade_stars:action.upgrade_stars
    };
    return {
      ...gift,
      saved,
      isIncoming:incoming,
      isConverted:Boolean(action.pFlags?.converted),
      isUpgraded:Boolean(action.pFlags?.upgraded),
      isUpgradedBySender:false,
      ownerId:incoming?undefined:Number(message.peerId)
    };
  }

  saveBoost(_peerId:number,boost:any):any {
    return boost;
  }

  saveBoosts(_peerId:number,boosts:any[]):any[] {
    return asArray<any>(boosts);
  }

  async checkCanSendGift(giftId:string|number):Promise<any> {
    const key=String(giftId);
    const catalog=await this.getGiftCatalog();
    const gift=catalog.find(item=>item.gift_key===key||numericGiftId(item.gift_key)===key);
    if(!gift) throw new Error('HOVIYAT_GIFT_NOT_AVAILABLE');
    const {data,error}=await this.supabase.rpc('check_hoviyat_gift_send_allowed',{
      p_recipient_id:null,
      p_gift_key:gift.gift_key
    });
    if(error) throw error;
    if(!data?.can_send) throw new Error(String(data?.reason||'HOVIYAT_GIFT_SEND_NOT_ALLOWED'));
    return {_:'payments.checkCanSendGiftResultOk'};
  }

  async getChatGiftNotifications(peerId:number):Promise<boolean> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_chat_gift_notifications',{
      p_peer_id:Number(peerId)
    });
    if(error) throw error;
    return Boolean(data);
  }

  async toggleChatGiftNotifications(peerId:number,enabled:boolean):Promise<boolean> {
    const {data,error}=await this.supabase.rpc('set_hoviyat_chat_gift_notifications',{
      p_peer_id:Number(peerId),p_enabled:Boolean(enabled)
    });
    if(error) throw error;
    return Boolean(data);
  }

  async getProfileGifts(params:{peerId:number;offset?:string;limit?:number}):Promise<any> {
    const uid=await this.getUuidForPeer(Number(params.peerId));
    const limit=Math.max(1,Math.min(100,Number(params.limit||50)));
    const {data,error,count}=await this.supabase.from('hoviyat_user_gifts')
      .select('id,gift_key,sender_id,recipient_id,note,stars_spent,created_at,message_id',{count:'exact'})
      .eq('recipient_id',uid)
      .order('created_at',{ascending:false})
      .range(Math.max(0,Number.parseInt(params.offset||'0',10)||0),Math.max(0,Number.parseInt(params.offset||'0',10)||0)+limit-1);
    if(error) throw error;
    const catalog=await this.getGiftCatalog();
    const senderUuids=[...new Set(asArray<any>(data).map(row=>String(row.sender_id)).filter(Boolean))];
    const senderMap=new Map<string,number>();
    if(senderUuids.length) {
      const {data:senderRows,error:senderError}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
        p_entity_type:'user',p_entity_ids:senderUuids
      });
      if(senderError) throw senderError;
      for(const row of asArray<any>(senderRows)) senderMap.set(String(row.entity_uuid),Number(row.peer_id));
    }
    const gifts=asArray<any>(data).flatMap(row=>{
      const item=catalog.find(g=>g.gift_key===row.gift_key);
      if(!item) return [];
      const gift=this.mapGift(item);
      gift.raw.hoviyat_gift_id=row.id;
      gift.raw.hoviyat_sender_id=row.sender_id;
      gift.raw.hoviyat_note=row.note;
      gift.raw.hoviyat_received_at=unix(row.created_at);
      const senderPeer=senderMap.get(String(row.sender_id));
      gift.saved={
        _:'savedStarGift',
        pFlags:{unsaved:true},
        from_id:senderPeer?{_:'peerUser',user_id:senderPeer}:{_:'peerUser',user_id:Number(params.peerId)},
        date:unix(row.created_at),
        gift:gift.raw,
        msg_id:0,
        message:row.note?{_:'textWithEntities',text:String(row.note),entities:[]}:undefined
      };
      return [{...gift,ownerId:params.peerId,input:undefined,isIncoming:true}];
    });
    const offset=Math.max(0,Number.parseInt(params.offset||'0',10)||0);
    return {next:gifts.length===limit?String(offset+limit):'',gifts,count:Number(count||gifts.length),collections:[],chatNotificationsEnabled:await this.getChatGiftNotifications(params.peerId)};
  }

  async getPinnedGifts(peerId:number):Promise<any[]> {
    const result=await this.getProfileGifts({peerId,limit:100});
    return result.gifts;
  }

  async getUuidPeerId(entityUuid:string):Promise<number> {
    const {data,error}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',p_entity_ids:[entityUuid]
    });
    if(error) throw error;
    const row=asArray<any>(data)[0];
    const id=Number(row?.peer_id);
    if(!Number.isSafeInteger(id)||id<=0) throw new Error('HOVIYAT_PEER_ID_UNAVAILABLE');
    return id;
  }

  async getUuidForPeer(peerId:number,entityType='user'):Promise<string> {
    if(!Number.isSafeInteger(peerId)||peerId===0) throw new Error('HOVIYAT_INVALID_PEER_ID');
    if(entityType==='user') {
      const {data:auth,error:authError}=await this.supabase.auth.getUser();
      if(authError) throw authError;
      if(auth.user?.id) {
        const {data:mapped,error}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
          p_entity_type:'user',p_entity_ids:[auth.user.id]
        });
        if(error) throw error;
        if(asArray<any>(mapped).some(row=>Number(row.peer_id)===peerId)) return auth.user.id;
      }
    }
    const {data,error}=await this.supabase.from('hoviyat_peer_identity_map')
      .select('entity_uuid')
      .eq('peer_id',peerId)
      .eq('entity_type',entityType)
      .maybeSingle();
    if(error) throw error;
    if(!data?.entity_uuid) throw new Error('HOVIYAT_ENTITY_NOT_FOUND');
    return String(data.entity_uuid);
  }

  async getTargetForPeer(peerId:number):Promise<{targetId:string;targetType:'group'|'channel'}> {
    const numeric=Number(peerId);
    if(!Number.isSafeInteger(numeric)||numeric===0) throw new Error('HOVIYAT_INVALID_BOOST_TARGET');
    for(const candidate of [numeric,-numeric]) {
      for(const entityType of ['channel','group'] as const) {
        const {data,error}=await this.supabase.from('hoviyat_peer_identity_map')
          .select('entity_uuid')
          .eq('peer_id',candidate)
          .eq('entity_type',entityType)
          .maybeSingle();
        if(error) throw error;
        if(data?.entity_uuid) return {targetId:String(data.entity_uuid),targetType:entityType};
      }
    }
    throw new Error('HOVIYAT_BOOST_TARGET_NOT_FOUND');
  }

  async getBoostsStatus(peerId:number):Promise<any> {
    const {targetId,targetType}=await this.getTargetForPeer(peerId);
    const {data,error}=await this.supabase.rpc('get_hoviyat_target_boost_status',{
      p_target_type:targetType,p_target_id:targetId
    });
    if(error) throw error;
    const count=Math.max(0,Number(data?.active_boosts||0));
    const mine=await this.getMyBoosts();
    const mySlots=asArray<any>(mine.my_boosts)
      .filter(item=>Number(item.peer_id)===Number(peerId))
      .map(item=>Number(item.slot));
    return {
      _:'premium.boostsStatus',
      pFlags:{},
      level:count,
      current_level_boosts:count,
      boosts:count,
      boost_until:data?.boost_until||undefined,
      my_boost_slots:mySlots
    };
  }

  async getBoostsList(options:{peerId:number;limit?:number;offset?:string;gifts?:boolean}):Promise<any> {
    const {targetId,targetType}=await this.getTargetForPeer(options.peerId);
    const offset=Math.max(0,Number.parseInt(options.offset||'0',10)||0);
    const {data,error}=await this.supabase.rpc('get_hoviyat_target_boosts',{
      p_target_type:targetType,p_target_id:targetId,
      p_limit:Math.max(1,Math.min(100,Number(options.limit||50))),p_offset:offset
    });
    if(error) throw error;
    return {
      _:'premium.boostsList',
      count:Number(data?.count||0),
      boosts:asArray<any>(data?.boosts),
      next_offset:String(data?.next_offset||''),
      users:asArray<any>(data?.users),
      chats:asArray<any>(data?.chats)
    };
  }

  async applyBoost(peerId:number):Promise<any> {
    const {targetId,targetType}=await this.getTargetForPeer(peerId);
    const planKey=targetType+'_7d';
    const {data,error}=await this.supabase.rpc('boost_hoviyat_target',{
      p_plan_key:planKey,
      p_target_id:targetId,
      p_operation_id:crypto.randomUUID()
    });
    if(error) throw error;
    this.cachedStarsStatus=undefined;
    const current=await this.getMyBoosts();
    return {...current,hoviyat_result:data};
  }

  async getMyBoosts():Promise<any> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_my_boosts');
    if(error) throw error;
    return {
      _:'premium.myBoosts',
      my_boosts:asArray<any>(data?.my_boosts),
      chats:asArray<any>(data?.chats),
      users:asArray<any>(data?.users)
    };
  }

  async purchasePremiumWithStars(planKey:string):Promise<any> {
    const {data,error}=await this.supabase.rpc('purchase_hoviyat_premium_with_stars',{p_plan_key:planKey});
    if(error) throw error;
    this.cachedStarsStatus=undefined;
    return data;
  }

  async createPremiumPurchaseRequest(planKey:string):Promise<string> {
    const {data,error}=await this.supabase.rpc('create_hoviyat_premium_purchase_request',{
      p_plan_key:planKey,p_payment_method:'manual',p_note:'HOVIYAT Web K'
    });
    if(error) throw error;
    return String(data);
  }

  async createStarsTopupRequest(packageKey:string,note=''):Promise<string> {
    const {data,error}=await this.supabase.rpc('create_hoviyat_stars_topup_request',{
      p_package_key:packageKey,p_note:note
    });
    if(error) throw error;
    return String(data);
  }

  async sendGift(recipientId:string,giftKey:string,note=''):Promise<any> {
    const {data,error}=await this.supabase.rpc('send_hoviyat_gift',{
      p_recipient_id:recipientId,p_gift_key:giftKey,p_note:note,
      p_operation_id:crypto.randomUUID()
    });
    if(error) throw error;
    this.cachedStarsStatus=undefined;
    return data;
  }

  async giftPremium(recipientId:string,planKey:string,note=''):Promise<any> {
    const {data,error}=await this.supabase.rpc('gift_hoviyat_premium',{
      p_recipient_id:recipientId,p_plan_key:planKey,p_note:note,
      p_operation_id:crypto.randomUUID()
    });
    if(error) throw error;
    return data;
  }
}
