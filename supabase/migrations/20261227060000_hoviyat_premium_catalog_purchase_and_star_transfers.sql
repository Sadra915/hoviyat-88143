create table if not exists public.hoviyat_premium_catalog (
  plan_key text primary key check (plan_key ~ '^[a-z0-9_]{2,40}$'),
  title text not null check (char_length(btrim(title)) between 2 and 80),
  description text not null default '' check (char_length(description)<=500),
  duration_days integer not null check (duration_days between 1 and 3650),
  price_stars bigint not null check (price_stars between 1 and 1000000),
  active boolean not null default true,
  sort_order integer not null default 100,
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.hoviyat_premium_catalog enable row level security;
revoke all on public.hoviyat_premium_catalog from public,anon,authenticated;
grant select on public.hoviyat_premium_catalog to authenticated;
drop policy if exists "active premium plans are readable" on public.hoviyat_premium_catalog;
create policy "active premium plans are readable"
on public.hoviyat_premium_catalog for select to authenticated using (active=true);

create table if not exists public.hoviyat_premium_orders (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique,
  purchaser_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  plan_key text not null references public.hoviyat_premium_catalog(plan_key),
  order_type text not null check (order_type in ('purchase','gift')),
  duration_days integer not null check (duration_days between 1 and 3650),
  stars_spent bigint not null check (stars_spent between 1 and 1000000),
  previous_expires_at timestamptz,
  new_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (order_type<>'purchase' or purchaser_id=recipient_id),
  check (order_type<>'gift' or purchaser_id<>recipient_id)
);
create index if not exists hoviyat_premium_orders_purchaser_time_idx on public.hoviyat_premium_orders(purchaser_id,created_at desc);
create index if not exists hoviyat_premium_orders_recipient_time_idx on public.hoviyat_premium_orders(recipient_id,created_at desc);
alter table public.hoviyat_premium_orders enable row level security;
revoke all on public.hoviyat_premium_orders from public,anon,authenticated;
grant select on public.hoviyat_premium_orders to authenticated;
drop policy if exists "users can read their premium orders" on public.hoviyat_premium_orders;
create policy "users can read their premium orders"
on public.hoviyat_premium_orders for select to authenticated using (purchaser_id=auth.uid() or recipient_id=auth.uid());

create table if not exists public.hoviyat_star_transfers (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  amount bigint not null check (amount between 1 and 100000),
  note text not null default '' check (char_length(note)<=240),
  created_at timestamptz not null default now(),
  check (sender_id<>recipient_id)
);
create index if not exists hoviyat_star_transfers_sender_time_idx on public.hoviyat_star_transfers(sender_id,created_at desc);
create index if not exists hoviyat_star_transfers_recipient_time_idx on public.hoviyat_star_transfers(recipient_id,created_at desc);
alter table public.hoviyat_star_transfers enable row level security;
revoke all on public.hoviyat_star_transfers from public,anon,authenticated;
grant select on public.hoviyat_star_transfers to authenticated;
drop policy if exists "users can read their star transfers" on public.hoviyat_star_transfers;
create policy "users can read their star transfers"
on public.hoviyat_star_transfers for select to authenticated using (sender_id=auth.uid() or recipient_id=auth.uid());

alter table public.hoviyat_star_ledger drop constraint if exists hoviyat_star_ledger_entry_type_check;
alter table public.hoviyat_star_ledger add constraint hoviyat_star_ledger_entry_type_check check (
  entry_type = any(array[
    'admin_grant','admin_adjustment','admin_debit','refund','gift_purchase','paid_post_unlock',
    'paid_post_sale','boost_purchase','premium_purchase','premium_gift_purchase',
    'user_transfer_debit','user_transfer_credit'
  ]::text[])
);
alter table public.hoviyat_entitlement_events drop constraint if exists hoviyat_entitlement_events_event_type_check;
alter table public.hoviyat_entitlement_events add constraint hoviyat_entitlement_events_event_type_check check (
  event_type = any(array['premium_grant','premium_revoke','premium_purchase','premium_gift']::text[])
);
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (
  type = any(array[
    'story_like','story_reply','story_view','system','new_message','group_message',
    'admin_stars_grant','admin_premium_grant','admin_premium_revoke','gift_received',
    'admin_gift_grant','paid_post_sale','paid_post_deactivated','paid_post_refund',
    'boost_activated','security_login','premium_purchase','premium_gift_received','stars_received'
  ]::text[])
);

insert into public.hoviyat_premium_catalog(plan_key,title,description,duration_days,price_stars,active,sort_order)
values
 ('premium_monthly','هویت پرمیوم','امکانات ویژهٔ هویت برای ۳۰ روز',30,250,true,10),
 ('premium_plus_monthly','هویت پرمیوم پلاس','امکانات پیشرفتهٔ هویت برای ۳۰ روز',30,400,true,20),
 ('premium_annual','هویت پرمیوم سالانه','اشتراک هویت پرمیوم برای ۳۶۵ روز',365,2500,true,30),
 ('premium_plus_annual','هویت پرمیوم پلاس سالانه','اشتراک پیشرفته برای ۳۶۵ روز',365,4000,true,40)
on conflict(plan_key) do nothing;

create or replace function public.get_hoviyat_premium_catalog()
returns table(plan_key text,title text,description text,duration_days integer,price_stars bigint)
language sql stable security definer
set search_path = public,auth,pg_catalog
as $function$
  select c.plan_key,c.title,c.description,c.duration_days,c.price_stars
  from public.hoviyat_premium_catalog c where c.active=true
  order by c.sort_order,c.price_stars,c.plan_key;
$function$;

create or replace function public.admin_set_hoviyat_premium_plan(
  p_plan_key text,p_title text,p_description text,p_duration_days integer,
  p_price_stars bigint,p_active boolean,p_sort_order integer default 100
)
returns jsonb language plpgsql security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare v_admin uuid:=auth.uid();
begin
  if not private.hoviyat_is_billing_admin() then raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است' using errcode='42501'; end if;
  if p_plan_key !~ '^[a-z0-9_]{2,40}$'
    or char_length(btrim(coalesce(p_title,''))) not between 2 and 80
    or char_length(coalesce(p_description,''))>500
    or p_duration_days not between 1 and 3650
    or p_price_stars not between 1 and 1000000 then
    raise exception 'اطلاعات طرح پرمیوم معتبر نیست' using errcode='22023';
  end if;
  insert into public.hoviyat_premium_catalog(plan_key,title,description,duration_days,price_stars,active,sort_order,updated_by,updated_at)
  values(p_plan_key,btrim(p_title),coalesce(p_description,''),p_duration_days,p_price_stars,coalesce(p_active,true),coalesce(p_sort_order,100),v_admin,now())
  on conflict(plan_key) do update set title=excluded.title,description=excluded.description,
    duration_days=excluded.duration_days,price_stars=excluded.price_stars,active=excluded.active,
    sort_order=excluded.sort_order,updated_by=v_admin,updated_at=now();
  return jsonb_build_object('plan_key',p_plan_key,'saved',true);
end;
$function$;

create or replace function public.buy_hoviyat_premium(p_plan_key text,p_operation_id uuid)
returns jsonb language plpgsql security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid(); v_plan public.hoviyat_premium_catalog%rowtype;
  v_order public.hoviyat_premium_orders%rowtype; v_balance bigint;
  v_previous timestamptz; v_until timestamptz;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_operation_id is null or p_plan_key is null then raise exception 'INVALID_PREMIUM_ORDER' using errcode='22023'; end if;
  if not private.user_action_allowed(v_uid,'purchase_premium') then raise exception 'PURCHASE_NOT_ALLOWED' using errcode='42501'; end if;

  select * into v_order from public.hoviyat_premium_orders where operation_id=p_operation_id;
  if found then
    if v_order.purchaser_id<>v_uid or v_order.recipient_id<>v_uid or v_order.order_type<>'purchase' then
      raise exception 'DUPLICATE_OPERATION_MISMATCH' using errcode='23505';
    end if;
    select balance into v_balance from public.hoviyat_star_wallets where user_id=v_uid;
    return jsonb_build_object('duplicate',true,'stars_balance',coalesce(v_balance,0),'premium_until',v_order.new_expires_at,'plan_key',v_order.plan_key);
  end if;

  select * into v_plan from public.hoviyat_premium_catalog where plan_key=p_plan_key and active=true for share;
  if not found then raise exception 'PREMIUM_PLAN_UNAVAILABLE' using errcode='P0002'; end if;
  insert into public.hoviyat_star_wallets(user_id,balance) values(v_uid,0) on conflict(user_id) do nothing;
  select balance into v_balance from public.hoviyat_star_wallets where user_id=v_uid for update;
  if coalesce(v_balance,0)<v_plan.price_stars then raise exception 'INSUFFICIENT_STARS' using errcode='P0001'; end if;

  insert into public.hoviyat_user_entitlements(user_id) values(v_uid) on conflict(user_id) do nothing;
  select premium_until into v_previous from public.hoviyat_user_entitlements where user_id=v_uid for update;
  v_until:=greatest(coalesce(v_previous,now()),now())+make_interval(days=>v_plan.duration_days);
  update public.hoviyat_star_wallets set balance=balance-v_plan.price_stars,updated_at=now() where user_id=v_uid returning balance into v_balance;
  update public.hoviyat_user_entitlements set premium_plan=v_plan.plan_key,premium_until=v_until,updated_by=v_uid,updated_at=now() where user_id=v_uid;

  insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
  values(p_operation_id,v_uid,v_plan.price_stars,v_balance,'premium_purchase',v_uid,'خرید '||v_plan.title);
  insert into public.hoviyat_premium_orders(operation_id,purchaser_id,recipient_id,plan_key,order_type,duration_days,stars_spent,previous_expires_at,new_expires_at)
  values(p_operation_id,v_uid,v_uid,v_plan.plan_key,'purchase',v_plan.duration_days,v_plan.price_stars,v_previous,v_until);
  insert into public.hoviyat_entitlement_events(operation_id,user_id,event_type,plan_key,duration_days,previous_expires_at,new_expires_at,actor_id,reason)
  values(p_operation_id,v_uid,'premium_purchase',v_plan.plan_key,v_plan.duration_days,v_previous,v_until,v_uid,'خرید اشتراک با استارز');
  insert into public.notifications(user_id,actor_id,type,metadata)
  values(v_uid,v_uid,'premium_purchase',jsonb_build_object('plan',v_plan.plan_key,'days',v_plan.duration_days,'premium_until',v_until,'stars_spent',v_plan.price_stars,'brand','HOVIYAT'));
  return jsonb_build_object('duplicate',false,'stars_balance',v_balance,'premium_until',v_until,'plan_key',v_plan.plan_key,'stars_spent',v_plan.price_stars);
end;
$function$;

create or replace function public.gift_hoviyat_premium(p_recipient_id uuid,p_plan_key text,p_note text,p_operation_id uuid)
returns jsonb language plpgsql security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid(); v_plan public.hoviyat_premium_catalog%rowtype;
  v_order public.hoviyat_premium_orders%rowtype; v_balance bigint;
  v_previous timestamptz; v_until timestamptz; v_note text:=left(btrim(coalesce(p_note,'')),240);
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_recipient_id is null or p_recipient_id=v_uid or p_operation_id is null then raise exception 'INVALID_PREMIUM_GIFT' using errcode='22023'; end if;
  if length(v_note)=0 then raise exception 'PREMIUM_GIFT_NOTE_REQUIRED' using errcode='22023'; end if;
  if not private.user_action_allowed(v_uid,'send_messages') then raise exception 'GIFT_NOT_ALLOWED' using errcode='42501'; end if;

  select * into v_order from public.hoviyat_premium_orders where operation_id=p_operation_id;
  if found then
    if v_order.purchaser_id<>v_uid or v_order.recipient_id<>p_recipient_id or v_order.order_type<>'gift' then
      raise exception 'DUPLICATE_OPERATION_MISMATCH' using errcode='23505';
    end if;
    select balance into v_balance from public.hoviyat_star_wallets where user_id=v_uid;
    return jsonb_build_object('duplicate',true,'stars_balance',coalesce(v_balance,0),'premium_until',v_order.new_expires_at,'plan_key',v_order.plan_key);
  end if;
  if not exists(select 1 from public.profiles p where p.id=p_recipient_id) then raise exception 'PREMIUM_GIFT_RECIPIENT_NOT_FOUND' using errcode='P0002'; end if;
  select * into v_plan from public.hoviyat_premium_catalog where plan_key=p_plan_key and active=true for share;
  if not found then raise exception 'PREMIUM_PLAN_UNAVAILABLE' using errcode='P0002'; end if;

  insert into public.hoviyat_star_wallets(user_id,balance) values(v_uid,0) on conflict(user_id) do nothing;
  select balance into v_balance from public.hoviyat_star_wallets where user_id=v_uid for update;
  if coalesce(v_balance,0)<v_plan.price_stars then raise exception 'INSUFFICIENT_STARS' using errcode='P0001'; end if;

  insert into public.hoviyat_user_entitlements(user_id) values(p_recipient_id) on conflict(user_id) do nothing;
  select premium_until into v_previous from public.hoviyat_user_entitlements where user_id=p_recipient_id for update;
  v_until:=greatest(coalesce(v_previous,now()),now())+make_interval(days=>v_plan.duration_days);
  update public.hoviyat_star_wallets set balance=balance-v_plan.price_stars,updated_at=now() where user_id=v_uid returning balance into v_balance;
  update public.hoviyat_user_entitlements set premium_plan=v_plan.plan_key,premium_until=v_until,updated_by=v_uid,updated_at=now() where user_id=p_recipient_id;

  insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
  values(gen_random_uuid(),v_uid,v_plan.price_stars,v_balance,'premium_gift_purchase',v_uid,'هدیه '||v_plan.title);
  insert into public.hoviyat_premium_orders(operation_id,purchaser_id,recipient_id,plan_key,order_type,duration_days,stars_spent,previous_expires_at,new_expires_at)
  values(p_operation_id,v_uid,p_recipient_id,v_plan.plan_key,'gift',v_plan.duration_days,v_plan.price_stars,v_previous,v_until);
  insert into public.hoviyat_entitlement_events(operation_id,user_id,event_type,plan_key,duration_days,previous_expires_at,new_expires_at,actor_id,reason)
  values(p_operation_id,p_recipient_id,'premium_gift',v_plan.plan_key,v_plan.duration_days,v_previous,v_until,v_uid,v_note);
  insert into public.notifications(user_id,actor_id,type,metadata)
  values(p_recipient_id,v_uid,'premium_gift_received',jsonb_build_object('plan',v_plan.plan_key,'days',v_plan.duration_days,'premium_until',v_until,'note',v_note,'brand','HOVIYAT'));
  return jsonb_build_object('duplicate',false,'stars_balance',v_balance,'premium_until',v_until,'plan_key',v_plan.plan_key,'stars_spent',v_plan.price_stars);
end;
$function$;

create or replace function public.transfer_hoviyat_stars(p_recipient_id uuid,p_amount bigint,p_note text default '',p_operation_id uuid default gen_random_uuid())
returns jsonb language plpgsql security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid(); v_existing public.hoviyat_star_transfers%rowtype;
  v_sender_balance bigint; v_receiver_balance bigint; v_note text:=left(btrim(coalesce(p_note,'')),240);
  v_sender_op uuid:=gen_random_uuid(); v_receiver_op uuid:=gen_random_uuid();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_recipient_id is null or p_recipient_id=v_uid or p_operation_id is null or p_amount is null or p_amount not between 1 and 100000 then
    raise exception 'INVALID_STAR_TRANSFER' using errcode='22023';
  end if;
  if not private.user_action_allowed(v_uid,'send_messages') then raise exception 'TRANSFER_NOT_ALLOWED' using errcode='42501'; end if;
  if not exists(select 1 from public.profiles p where p.id=p_recipient_id) then raise exception 'TRANSFER_RECIPIENT_NOT_FOUND' using errcode='P0002'; end if;

  select * into v_existing from public.hoviyat_star_transfers where operation_id=p_operation_id;
  if found then
    if v_existing.sender_id<>v_uid or v_existing.recipient_id<>p_recipient_id or v_existing.amount<>p_amount then
      raise exception 'DUPLICATE_OPERATION_MISMATCH' using errcode='23505';
    end if;
    select balance into v_sender_balance from public.hoviyat_star_wallets where user_id=v_uid;
    return jsonb_build_object('duplicate',true,'stars_balance',coalesce(v_sender_balance,0));
  end if;

  insert into public.hoviyat_star_wallets(user_id,balance) values(v_uid,0),(p_recipient_id,0) on conflict(user_id) do nothing;
  perform 1 from public.hoviyat_star_wallets where user_id in (v_uid,p_recipient_id) order by user_id for update;
  select balance into v_sender_balance from public.hoviyat_star_wallets where user_id=v_uid;
  if coalesce(v_sender_balance,0)<p_amount then raise exception 'INSUFFICIENT_STARS' using errcode='P0001'; end if;

  update public.hoviyat_star_wallets set balance=balance-p_amount,updated_at=now() where user_id=v_uid returning balance into v_sender_balance;
  update public.hoviyat_star_wallets set balance=balance+p_amount,updated_at=now() where user_id=p_recipient_id returning balance into v_receiver_balance;
  insert into public.hoviyat_star_transfers(operation_id,sender_id,recipient_id,amount,note)
  values(p_operation_id,v_uid,p_recipient_id,p_amount,v_note);
  insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
  values
   (v_sender_op,v_uid,p_amount,v_sender_balance,'user_transfer_debit',v_uid,'انتقال استارز به '||p_recipient_id::text),
   (v_receiver_op,p_recipient_id,p_amount,v_receiver_balance,'user_transfer_credit',v_uid,'دریافت استارز از '||v_uid::text);
  insert into public.notifications(user_id,actor_id,type,metadata)
  values(p_recipient_id,v_uid,'stars_received',jsonb_build_object('amount',p_amount,'note',v_note,'brand','HOVIYAT'));
  return jsonb_build_object('duplicate',false,'stars_balance',v_sender_balance,'transferred',p_amount);
end;
$function$;

revoke all on function public.get_hoviyat_premium_catalog() from public,anon;
revoke all on function public.admin_set_hoviyat_premium_plan(text,text,text,integer,bigint,boolean,integer) from public,anon,authenticated;
revoke all on function public.buy_hoviyat_premium(text,uuid) from public,anon;
revoke all on function public.gift_hoviyat_premium(uuid,text,text,uuid) from public,anon;
revoke all on function public.transfer_hoviyat_stars(uuid,bigint,text,uuid) from public,anon;
grant execute on function public.get_hoviyat_premium_catalog() to authenticated;
grant execute on function public.admin_set_hoviyat_premium_plan(text,text,text,integer,bigint,boolean,integer) to authenticated;
grant execute on function public.buy_hoviyat_premium(text,uuid) to authenticated;
grant execute on function public.gift_hoviyat_premium(uuid,text,text,uuid) to authenticated;
grant execute on function public.transfer_hoviyat_stars(uuid,bigint,text,uuid) to authenticated;
