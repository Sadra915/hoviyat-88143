import {hoviyatSupabase} from './supabaseClient';

type Plan={plan_key:string;title:string;duration_days:number;price_stars:number|null;premium_bot_url:string;features:any[]};

function node<K extends keyof HTMLElementTagNameMap>(tag:K,className?:string):HTMLElementTagNameMap[K]{
  const el=document.createElement(tag);if(className)el.className=className;return el;
}
function btn(text:string,fn:()=>void,secondary=false):HTMLButtonElement{
  const el=node('button','hv-premium-button'+(secondary?' secondary':''));
  el.type='button';el.textContent=text;el.addEventListener('click',fn);return el;
}
function installStyles(){
  if(document.getElementById('hoviyat-premium-ui-style'))return;
  const style=node('style');style.id='hoviyat-premium-ui-style';
  style.textContent=[
    '.hv-premium-overlay{position:fixed;inset:0;z-index:2147482100;background:#090d13f7;color:#f7f5f2;font:14px/1.7 system-ui,sans-serif;display:flex;align-items:center;justify-content:center;padding:16px}',
    '.hv-premium-panel{width:min(100%,560px);max-height:92dvh;overflow:auto;background:#151c27;border:1px solid #ffffff20;border-radius:24px;padding:20px;box-shadow:0 24px 80px #000a}',
    '.hv-premium-head{display:flex;align-items:center;gap:12px}.hv-premium-head h2{margin:0;font-size:22px}.hv-premium-close{margin-inline-start:auto;background:#ffffff12;border:0;color:white;border-radius:10px;padding:8px 12px}',
    '.hv-premium-balance{margin:16px 0;padding:14px;border-radius:16px;background:#f0641b18;border:1px solid #f0641b55}',
    '.hv-premium-plans{display:grid;grid-template-columns:1fr;gap:10px;margin:12px 0}',
    '.hv-premium-plan{padding:14px;border:1px solid #ffffff20;border-radius:16px;background:#0f151e}',
    '.hv-premium-plan h3{margin:0;font-size:16px}.hv-premium-plan p{margin:6px 0;color:#b9c3cf;font-size:12px}',
    '.hv-premium-button{width:100%;border:0;border-radius:12px;background:#f0641b;color:white;font-weight:700;padding:12px;cursor:pointer}',
    '.hv-premium-button.secondary{background:#ffffff14;color:#ffd2b6}.hv-premium-button:disabled{opacity:.5}',
    '.hv-premium-note{color:#aab5c3;font-size:12px}',
    '.hv-premium-field{width:100%;border-radius:11px;border:1px solid #ffffff25;background:#080e15;color:white;padding:11px;margin:8px 0}',
    '.hv-premium-order{padding:12px;border:1px solid #ffffff20;border-radius:14px;margin:8px 0}'
  ].join('\n');
  document.head.append(style);
}

export async function openHoviyatPremium():Promise<void>{
  installStyles();
  document.getElementById('hoviyat-premium-overlay')?.remove();
  const overlay=node('div','hv-premium-overlay');overlay.id='hoviyat-premium-overlay';overlay.dir='rtl';
  const panel=node('section','hv-premium-panel');
  const head=node('header','hv-premium-head');
  const title=node('h2');title.textContent='هویت پرمیوم';
  const close=btn('بستن',()=>overlay.remove(),true);close.className='hv-premium-close';
  head.append(title,close);
  const balance=node('div','hv-premium-balance');
  const status=node('p','hv-premium-note');
  const plansHolder=node('div','hv-premium-plans');
  const orders=node('div');
  panel.append(head,balance,status,plansHolder,orders);
  overlay.append(panel);document.body.append(overlay);
  overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});

  try{
    const [economyResult,plansResult,ordersResult]=await Promise.all([
      hoviyatSupabase.rpc('get_my_economy'),
      hoviyatSupabase.rpc('get_hoviyat_premium_plans'),
      hoviyatSupabase.rpc('get_my_hoviyat_purchase_requests')
    ]);
    if(economyResult.error)throw economyResult.error;
    if(plansResult.error)throw plansResult.error;
    if(ordersResult.error)throw ordersResult.error;
    const economy=economyResult.data;
    const planList=(Array.isArray(plansResult.data)?plansResult.data:[]) as Plan[];
    const premiumUntil=economy?.premium_until;
    balance.textContent='موجودی: '+Number(economy?.stars_balance||0).toLocaleString('fa-IR')+' استارز · '+(economy?.premium_active?'پرمیوم فعال تا '+new Date(premiumUntil).toLocaleDateString('fa-IR'):'حساب عادی');
    status.textContent='قابلیت‌های پرمیوم هویت در همین پیام‌رسان فعال می‌شوند. خرید از Premium Bot تلگرام به‌صورت خودکار اشتراک هویت را تأیید نمی‌کند.';
    for(const plan of planList){
      const card=node('article','hv-premium-plan');
      const h=node('h3');h.textContent=plan.title;
      const details=node('p');details.textContent=String(plan.duration_days)+' روز · '+(plan.price_stars?Number(plan.price_stars).toLocaleString('fa-IR')+' استارز':'پرداخت با Premium Bot');
      const buyStars=btn('خرید با استارز',async()=>{
        buyStars.disabled=true;
        try{
          const {data,error}=await hoviyatSupabase.rpc('purchase_hoviyat_premium_with_stars',{p_plan_key:plan.plan_key});
          if(error)throw error;
          status.textContent='پرمیوم هویت فعال شد تا '+new Date(data.premium_until).toLocaleString('fa-IR')+' · موجودی '+data.stars_balance+' استارز';
          balance.textContent='موجودی: '+Number(data.stars_balance||0).toLocaleString('fa-IR')+' استارز';
        }catch(error){status.textContent=error instanceof Error?error.message:'خرید با استارز ناموفق بود.';}
        finally{buyStars.disabled=false;}
      });
      const buyBot=btn('پرداخت با Premium Bot',async()=>{
        buyBot.disabled=true;
        try{
          const {data,error}=await hoviyatSupabase.rpc('create_hoviyat_premium_purchase_request',{
            p_plan_key:plan.plan_key,p_payment_method:'premium_bot',p_note:'PremiumBot payment requested from HOVIYAT'
          });
          if(error)throw error;
          const requestId=String(data);
          status.textContent='درخواست ثبت شد. پس از پرداخت در ربات رسمی، شناسهٔ رسید را در بخش زیر ثبت کن؛ فعال‌سازی پس از بررسی هویت انجام می‌شود.';
          const reference=node('input','hv-premium-field');reference.placeholder='شناسه رسید یا مرجع پرداخت';reference.maxLength=300;
          const submit=btn('ثبت مرجع پرداخت',async()=>{
            submit.disabled=true;
            try{
              const {error:submitError}=await hoviyatSupabase.rpc('submit_hoviyat_premium_purchase_reference',{
                p_request_id:requestId,p_reference:reference.value,p_note:'مرجع پرداخت Premium Bot'
              });
              if(submitError)throw submitError;
              status.textContent='مرجع پرداخت برای بررسی هویت ثبت شد؛ فعال‌سازی تا تأیید مدیریت در انتظار می‌ماند.';
            }catch(error){status.textContent=error instanceof Error?error.message:'ثبت مرجع ناموفق بود.';}
            finally{submit.disabled=false;}
          },true);
          card.append(reference,submit);
          window.open('https://t.me/PremiumBot','_blank','noopener,noreferrer');
        }catch(error){status.textContent=error instanceof Error?error.message:'ثبت سفارش Premium ناموفق بود.';}
        finally{buyBot.disabled=false;}
      },true);
      card.append(h,details,buyStars,buyBot);
      plansHolder.append(card);
    }

    const orderTitle=node('h3');orderTitle.textContent='سفارش‌های من';
    orders.append(orderTitle);
    const requestList=[...(ordersResult.data?.premium||[]),...(ordersResult.data?.stars||[])];
    if(!requestList.length){const empty=node('p','hv-premium-note');empty.textContent='سفارشی ثبت نشده است.';orders.append(empty);}
    for(const request of requestList.slice(0,20)){
      const line=node('div','hv-premium-order');
      line.textContent=(request.plan_key||request.package_key||'خرید')+' · وضعیت: '+request.status+' · '+new Date(request.created_at).toLocaleString('fa-IR');
      orders.append(line);
    }
  }catch(error){
    status.textContent=error instanceof Error?error.message:'بارگذاری وضعیت پرمیوم ناموفق بود.';
  }
}
