import {describe,expect,it,vi} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatEconomyManager} from '../hoviyat/economyManager';

const TARGET_ID='00000000-0000-4000-8000-000000000099';

function makeBackend() {
  const calls:{name:string;args:any}[]=[];
  const rpc=vi.fn(async(name:string,args:any={})=>{
    calls.push({name,args});
    switch(name) {
      case 'get_hoviyat_premium_plans':
        return {data:[
          {plan_key:'premium_1m',title:'یک ماه',duration_days:30,price_stars:250,active:true},
          {plan_key:'premium_3m',title:'سه ماه',duration_days:90,price_stars:650,active:true},
          {plan_key:'premium_12m',title:'یک سال',duration_days:365,price_stars:2200,active:true}
        ],error:null};
      case 'get_hoviyat_gift_catalog':
        return {data:[{
          gift_key:'gift_test',title:'هدیه آزمایشی',emoji:'🎁',
          price_stars:75,active:true,rarity:'common'
        }],error:null};
      case 'check_hoviyat_gift_send_allowed':
        return {data:{
          can_send:true,price_stars:75,stars_balance:120,
          gift_key:'gift_test',recipient_id:null
        },error:null};
      case 'get_hoviyat_chat_gift_notifications':
        return {data:true,error:null};
      case 'set_hoviyat_chat_gift_notifications':
        return {data:args.p_enabled,error:null};
      case 'get_hoviyat_target_boost_status':
        return {data:{active_boosts:3,boosted:true,boost_until:'2027-01-03T00:00:00.000Z'},error:null};
      case 'get_hoviyat_target_boosts':
        return {data:{
          count:3,
          boosts:[{_:'boost',slot:1,user_id:{_:'peerUser',user_id:17},date:100,expires:200}],
          users:[{_:'user',id:17,first_name:'Test User'}],
          chats:[],
          next_offset:''
        },error:null};
      case 'get_hoviyat_my_boosts':
        return {data:{
          my_boosts:[{_:'myBoost',slot:1,peer_id:42,date:100,expires:200}],
          chats:[],users:[]
        },error:null};
      default:
        return {data:null,error:{message:'Unexpected RPC: '+name}};
    }
  });

  const from=vi.fn((table:string)=>{
    const values:Record<string,unknown>={};
    const chain:any={
      select:vi.fn(()=>chain),
      eq:vi.fn((key:string,value:unknown)=>{values[key]=value;return chain;}),
      maybeSingle:vi.fn(async()=>{
        if(table==='hoviyat_peer_identity_map'&&values.peer_id===42&&values.entity_type==='channel') {
          return {data:{entity_uuid:TARGET_ID},error:null};
        }
        return {data:null,error:null};
      })
    };
    return chain;
  });
  const client={rpc,from,auth:{getUser:vi.fn(async()=>({data:{user:{id:'user-uuid'}},error:null}))}} as any;
  return {client:client as SupabaseClient,rpc,from,calls};
}

describe('HOVIYAT economy manager',()=>{
  it('checks a catalog gift and the current Stars balance before a recipient is selected',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatEconomyManager(client);
    const result=await manager.checkCanSendGift('gift_test');
    expect(result).toEqual({_:'payments.checkCanSendGiftResultOk'});
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_gift_catalog');
    expect(rpc).toHaveBeenCalledWith('check_hoviyat_gift_send_allowed',{
      p_recipient_id:null,p_gift_key:'gift_test'
    });
  });

  it('reads and persists the per-chat gift notification preference',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatEconomyManager(client);
    expect(await manager.getChatGiftNotifications(42)).toBe(true);
    expect(await manager.toggleChatGiftNotifications(42,false)).toBe(false);
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_chat_gift_notifications',{p_peer_id:42});
    expect(rpc).toHaveBeenCalledWith('set_hoviyat_chat_gift_notifications',{p_peer_id:42,p_enabled:false});
  });

  it('returns actual boost rows and user identities rather than an empty success object',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatEconomyManager(client);
    const result=await manager.getBoostsList({peerId:42,limit:20,offset:'0'});
    expect(result.count).toBe(3);
    expect(result.boosts).toHaveLength(1);
    expect(result.users[0].id).toBe(17);
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_target_boosts',{
      p_target_type:'channel',p_target_id:TARGET_ID,p_limit:20,p_offset:0
    });
  });

  it('loads the purchaser boost list from the HOVIYAT backend',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatEconomyManager(client);
    const result=await manager.getMyBoosts();
    expect(result.my_boosts).toHaveLength(1);
    expect(result.my_boosts[0].peer_id).toBe(42);
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_my_boosts');
  });

  it('returns the native Premium gift options from the HOVIYAT plan catalog',async()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatEconomyManager(client);
    const options=await manager.getPremiumGiftOptions();

    expect(rpc).toHaveBeenCalledWith('get_hoviyat_premium_plans');
    expect(options.map((option:any)=>option.months)).toEqual([3,12]);
    expect(options[0]).toMatchObject({
      type:'premium',months:3,discountPercent:0,price:'650',currency:'XTR',priceStars:'650',
      raw:{_:'premiumGiftCodeOption',users:1,months:3,currency:'XTR',amount:'650',hoviyat_plan_key:'premium_3m'}
    });
    expect(options[1]).toMatchObject({
      type:'premium',months:12,price:'2200',currency:'XTR',
      raw:{_:'premiumGiftCodeOption',users:1,months:12,currency:'XTR',amount:'2200',hoviyat_plan_key:'premium_12m'}
    });
    expect(options[1].discountPercent).toBeCloseTo(15.38,1);
  });

  it('provides a self-contained HOVIYAT API config without Telegram DC endpoints',()=>{
    const {client,rpc}=makeBackend();
    const manager=new HoviyatEconomyManager(client);
    const config=manager.getConfig();

    expect(config).toMatchObject({
      _: 'config',
      test_mode:false,
      this_dc:0,
      dc_options:[],
      reactions_default:{_:'reactionEmoji',emoticon:'👍'},
      message_length_max:4096,
      me_url_prefix:''
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns valid empty peer color catalogues while HOVIYAT profile colors are unsupported',()=>{
    const {client}=makeBackend();
    const manager=new HoviyatEconomyManager(client);

    expect(manager.getPeerColors()).toEqual({_:'help.peerColors',hash:0,colors:[]});
    expect(manager.getPeerProfileColors()).toEqual({_:'help.peerColors',hash:0,colors:[]});
  });

  it('fails closed when unsupported TON and recurring Stars subscription services are requested',async()=>{
    const {client}=makeBackend();
    const manager=new HoviyatEconomyManager(client);
    await expect(manager.getStarsStatusTon()).rejects.toThrow('HOVIYAT_TON_WALLET_NOT_CONFIGURED');
    await expect(manager.getStarsSubscriptions()).rejects.toThrow('HOVIYAT_STARS_SUBSCRIPTIONS_NOT_AVAILABLE');
  });
});
