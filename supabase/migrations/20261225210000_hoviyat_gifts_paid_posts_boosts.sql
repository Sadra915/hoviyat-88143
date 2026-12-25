begin;

-- Catalogs are readable by authenticated members; all writes go through guarded RPCs.
create table if not exists public.hoviyat_gift_catalog (
  gift_key text primary key check (gift_key ~ '^[a-z0-9_]{2,40}$'),
  title text not null check (char_length(title) between 2 and 80),
  emoji text not null check (char_length(emoji) between 1 and 12),
  price_stars bigint not null check (price_stars between 0 and 1000000),
  active boolean not null default true,
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.hoviyat_user_gifts (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique,
  gift_key text not null references public.hoviyat_gift_catalog(gift_key),
  sender_id uuid not null references auth.users(id),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  note text not null default '' check (char_length(note) <= 240),
  source text not null check (source in ('admin_grant','user_purchase')),
  stars_spent bigint not null default 0 check (stars_spent >= 0),
  created_at timestamptz not null default now()
);
create index if not exists hoviyat_user_gifts_recipient_created_idx
  on public.hoviyat_user_gifts(recipient_id,created_at desc);

create table if not exists public.hoviyat_paid_posts (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete cascade,
  creator_id uuid not null references auth.users(id),
  preview text not null check (char_length(preview) between 1 and 500),
  price_stars bigint not null check (price_stars between 1 and 1000000),
  active boolean not null default true,
  create_operation_id uuid not null unique,
  created_at timestamptz not null default now()
);
create index if not exists hoviyat_paid_posts_channel_created_idx
  on public.hoviyat_paid_posts(channel_id,created_at desc);

create table if not exists public.hoviyat_paid_post_content (
  post_id uuid primary key references public.hoviyat_paid_posts(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 20000),
  created_at timestamptz not null default now()
);

create table if not exists public.hoviyat_paid_post_unlocks (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique,
  post_id uuid not null references public.hoviyat_paid_posts(id) on delete cascade,
  buyer_id uuid not null references auth.users(id) on delete cascade,
  stars_paid bigint not null check (stars_paid > 0),
  creator_share bigint not null check (creator_share >= 0),
  created_at timestamptz not null default now(),
  unique(post_id,buyer_id)
);
create index if not exists hoviyat_paid_post_unlocks_buyer_idx
  on public.hoviyat_paid_post_unlocks(buyer_id,created_at desc);

create table if not exists public.hoviyat_boost_catalog (
  plan_key text primary key check (plan_key ~ '^[a-z0-9_]{2,40}$'),
  title text not null check (char_length(title) between 2 and 80),
  price_stars bigint not null check (price_stars between 1 and 1000000),
  duration_days integer not null check (duration_days between 1 and 365),
  target_type text not null check (target_type in ('group','channel')),
  active boolean not null default true,
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.hoviyat_boosts (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique,
  plan_key text not null references public.hoviyat_boost_catalog(plan_key),
  target_type text not null check (target_type in ('group','channel')),
  target_id uuid not null,
  purchaser_id uuid not null references auth.users(id),
  stars_spent bigint not null check (stars_spent > 0),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (expires_at > starts_at)
);
create index if not exists hoviyat_boosts_target_active_idx
  on public.hoviyat_boosts(target_type,target_id,expires_at desc);

alter table public.hoviyat_gift_catalog enable row level security;
alter table public.hoviyat_user_gifts enable row level security;
alter table public.hoviyat_paid_posts enable row level security;
alter table public.hoviyat_paid_post_content enable row level security;
alter table public.hoviyat_paid_post_unlocks enable row level security;
alter table public.hoviyat_boost_catalog enable row level security;
alter table public.hoviyat_boosts enable row level security;

drop policy if exists hoviyat_gift_catalog_read_active on public.hoviyat_gift_catalog;
create policy hoviyat_gift_catalog_read_active on public.hoviyat_gift_catalog
  for select to authenticated using (active or private.hoviyat_is_billing_admin());

drop policy if exists hoviyat_user_gifts_read_participant on public.hoviyat_user_gifts;
create policy hoviyat_user_gifts_read_participant on public.hoviyat_user_gifts
  for select to authenticated using (sender_id=(select auth.uid()) or recipient_id=(select auth.uid()));

drop policy if exists hoviyat_paid_posts_read_preview on public.hoviyat_paid_posts;
create policy hoviyat_paid_posts_read_preview on public.hoviyat_paid_posts
  for select to authenticated using (
    active and exists(select 1 from public.channels c
      where c.id=channel_id and (c.is_public or (select auth.uid())=any(c.subscribers)))
  );

drop policy if exists hoviyat_paid_content_read_owner on public.hoviyat_paid_post_content;
create policy hoviyat_paid_content_read_owner on public.hoviyat_paid_post_content
  for select to authenticated using (
    exists(select 1 from public.hoviyat_paid_posts p
      where p.id=post_id and (p.creator_id=(select auth.uid()) or private.hoviyat_is_billing_admin()))
  );

drop policy if exists hoviyat_paid_unlocks_read_buyer on public.hoviyat_paid_post_unlocks;
create policy hoviyat_paid_unlocks_read_buyer on public.hoviyat_paid_post_unlocks
  for select to authenticated using (buyer_id=(select auth.uid()));

drop policy if exists hoviyat_boost_catalog_read_active on public.hoviyat_boost_catalog;
create policy hoviyat_boost_catalog_read_active on public.hoviyat_boost_catalog
  for select to authenticated using (active or private.hoviyat_is_billing_admin());

drop policy if exists hoviyat_boosts_read_authenticated on public.hoviyat_boosts;
create policy hoviyat_boosts_read_authenticated on public.hoviyat_boosts
  for select to authenticated using (true);

revoke all on public.hoviyat_gift_catalog,public.hoviyat_user_gifts,
  public.hoviyat_paid_posts,public.hoviyat_paid_post_content,
  public.hoviyat_paid_post_unlocks,public.hoviyat_boost_catalog,public.hoviyat_boosts
  from anon,authenticated;
grant select on public.hoviyat_gift_catalog,public.hoviyat_user_gifts,
  public.hoviyat_paid_posts,public.hoviyat_paid_post_unlocks,
  public.hoviyat_boost_catalog,public.hoviyat_boosts to authenticated;

-- Append-only history for all commerce operations.
alter table public.hoviyat_star_ledger
  drop constraint if exists hoviyat_star_ledger_entry_type_check;
alter table public.hoviyat_star_ledger
  add constraint hoviyat_star_ledger_entry_type_check
  check (entry_type = any(array[
    'admin_grant'::text,'admin_adjustment'::text,'admin_debit'::text,'refund'::text,
    'gift_purchase'::text,'paid_post_unlock'::text,'paid_post_sale'::text,'boost_purchase'::text
  ]));

-- Keep the existing immutable-history trigger in force.
insert into public.hoviyat_gift_catalog(gift_key,title,emoji,price_stars,active)
values
 ('orange_flower','گل نارنجی','🌼',5,true),
 ('sparkling_star','ستاره درخشان','🌟',25,true),
 ('golden_crown','تاج طلایی','👑',100,true)
on conflict (gift_key) do nothing;

insert into public.hoviyat_boost_catalog(plan_key,title,price_stars,duration_days,target_type,active)
values
 ('group_7d','ارتقای گروه · ۷ روز',80,7,'group',true),
 ('channel_7d','ارتقای کانال · ۷ روز',120,7,'channel',true),
 ('group_30d','ارتقای گروه · ۳۰ روز',280,30,'group',true),
 ('channel_30d','ارتقای کانال · ۳۰ روز',420,30,'channel',true)
on conflict (plan_key) do nothing;

create or replace function public.admin_set_gift_catalog(
 p_gift_key text,p_title text,p_emoji text,p_price_stars bigint,p_active boolean
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_admin uuid := (select auth.uid());
begin
 if not private.hoviyat_is_billing_admin() then raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است'; end if;
 if p_gift_key !~ '^[a-z0-9_]{2,40}$' or char_length(btrim(coalesce(p_title,''))) not between 2 and 80
    or char_length(coalesce(p_emoji,'')) not between 1 and 12
    or p_price_stars not between 0 and 1000000 then raise exception 'اطلاعات هدیه معتبر نیست'; end if;
 insert into public.hoviyat_gift_catalog(gift_key,title,emoji,price_stars,active,updated_by,updated_at)
 values(p_gift_key,btrim(p_title),p_emoji,p_price_stars,coalesce(p_active,true),v_admin,now())
 on conflict(gift_key) do update set title=excluded.title,emoji=excluded.emoji,
   price_stars=excluded.price_stars,active=excluded.active,updated_by=v_admin,updated_at=now();
 return jsonb_build_object('gift_key',p_gift_key,'saved',true);
end;
$hoviyat$;

create or replace function public.admin_set_boost_catalog(
 p_plan_key text,p_title text,p_target_type text,p_price_stars bigint,p_duration_days integer,p_active boolean
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_admin uuid := (select auth.uid());
begin
 if not private.hoviyat_is_billing_admin() then raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است'; end if;
 if p_plan_key !~ '^[a-z0-9_]{2,40}$' or char_length(btrim(coalesce(p_title,''))) not between 2 and 80
    or p_target_type not in ('group','channel') or p_price_stars not between 1 and 1000000
    or p_duration_days not between 1 and 365 then raise exception 'اطلاعات Boost معتبر نیست'; end if;
 insert into public.hoviyat_boost_catalog(plan_key,title,target_type,price_stars,duration_days,active,updated_by,updated_at)
 values(p_plan_key,btrim(p_title),p_target_type,p_price_stars,p_duration_days,coalesce(p_active,true),v_admin,now())
 on conflict(plan_key) do update set title=excluded.title,target_type=excluded.target_type,
   price_stars=excluded.price_stars,duration_days=excluded.duration_days,
   active=excluded.active,updated_by=v_admin,updated_at=now();
 return jsonb_build_object('plan_key',p_plan_key,'saved',true);
end;
$hoviyat$;

create or replace function public.admin_grant_gift(
 p_recipient_id uuid,p_gift_key text,p_note text,p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_admin uuid := (select auth.uid()); v_gift public.hoviyat_gift_catalog%rowtype;
        v_existing public.hoviyat_user_gifts%rowtype; v_id uuid;
begin
 if not private.hoviyat_is_billing_admin() then raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است'; end if;
 if p_recipient_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;
 if not exists(select 1 from public.profiles p where p.id=p_recipient_id) then raise exception 'کاربر پیدا نشد'; end if;
 select * into v_gift from public.hoviyat_gift_catalog where gift_key=p_gift_key and active=true;
 if not found then raise exception 'هدیه فعال پیدا نشد'; end if;
 select * into v_existing from public.hoviyat_user_gifts where operation_id=p_operation_id;
 if found then
   if v_existing.recipient_id<>p_recipient_id or v_existing.gift_key<>p_gift_key or v_existing.source<>'admin_grant'
     then raise exception 'شناسه عملیات قبلاً استفاده شده است'; end if;
   return jsonb_build_object('gift_id',v_existing.id,'duplicate',true);
 end if;
 insert into public.hoviyat_user_gifts(operation_id,gift_key,sender_id,recipient_id,note,source,stars_spent)
 values(p_operation_id,p_gift_key,v_admin,p_recipient_id,left(coalesce(p_note,''),240),'admin_grant',0)
 returning id into v_id;
 insert into public.notifications(user_id,actor_id,type,target_id,metadata)
 values(p_recipient_id,v_admin,'admin_gift_grant',v_id,jsonb_build_object('gift_key',p_gift_key,'title',v_gift.title,'emoji',v_gift.emoji,'note',left(coalesce(p_note,''),240)));
 insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
 values(v_admin,'economy_grant_gift','user',p_recipient_id,jsonb_build_object('gift_key',p_gift_key,'gift_id',v_id,'note',left(coalesce(p_note,''),240)));
 return jsonb_build_object('gift_id',v_id,'duplicate',false);
end;
$hoviyat$;

create or replace function public.send_hoviyat_gift(
 p_recipient_id uuid,p_gift_key text,p_note text,p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_sender uuid := (select auth.uid()); v_gift public.hoviyat_gift_catalog%rowtype;
        v_existing public.hoviyat_user_gifts%rowtype; v_balance bigint; v_id uuid;
begin
 if v_sender is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_recipient_id is null or p_recipient_id=v_sender or p_operation_id is null then raise exception 'گیرنده یا شناسه عملیات معتبر نیست'; end if;
 if not exists(select 1 from public.profiles p where p.id=p_recipient_id) then raise exception 'کاربر پیدا نشد'; end if;
 select * into v_gift from public.hoviyat_gift_catalog where gift_key=p_gift_key and active=true;
 if not found then raise exception 'هدیه فعال پیدا نشد'; end if;
 select * into v_existing from public.hoviyat_user_gifts where operation_id=p_operation_id;
 if found then
   if v_existing.sender_id<>v_sender or v_existing.recipient_id<>p_recipient_id or v_existing.gift_key<>p_gift_key
     then raise exception 'شناسه عملیات قبلاً استفاده شده است'; end if;
   select balance into v_balance from public.hoviyat_star_wallets where user_id=v_sender;
   return jsonb_build_object('gift_id',v_existing.id,'stars_balance',coalesce(v_balance,0),'duplicate',true);
 end if;
 insert into public.hoviyat_star_wallets(user_id) values(v_sender) on conflict(user_id) do nothing;
 update public.hoviyat_star_wallets set balance=balance-v_gift.price_stars,updated_at=now()
  where user_id=v_sender and balance>=v_gift.price_stars returning balance into v_balance;
 if not found then raise exception 'موجودی استارز کافی نیست'; end if;
 insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
 values(p_operation_id,v_sender,v_gift.price_stars,v_balance,'gift_purchase',v_sender,'ارسال هدیه: '||v_gift.title);
 insert into public.hoviyat_user_gifts(operation_id,gift_key,sender_id,recipient_id,note,source,stars_spent)
 values(p_operation_id,p_gift_key,v_sender,p_recipient_id,left(coalesce(p_note,''),240),'user_purchase',v_gift.price_stars)
 returning id into v_id;
 insert into public.notifications(user_id,actor_id,type,target_id,metadata)
 values(p_recipient_id,v_sender,'gift_received',v_id,jsonb_build_object('gift_key',p_gift_key,'title',v_gift.title,'emoji',v_gift.emoji,'note',left(coalesce(p_note,''),240)));
 return jsonb_build_object('gift_id',v_id,'stars_balance',v_balance,'duplicate',false);
end;
$hoviyat$;

create or replace function public.create_hoviyat_paid_post(
 p_channel_id uuid,p_preview text,p_paid_body text,p_price_stars bigint,p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_uid uuid := (select auth.uid()); v_post_id uuid; v_existing public.hoviyat_paid_posts%rowtype;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_channel_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;
 if char_length(btrim(coalesce(p_preview,''))) not between 1 and 500
    or char_length(btrim(coalesce(p_paid_body,''))) not between 1 and 20000
    or p_price_stars not between 1 and 1000000 then raise exception 'پیش‌نمایش، محتوای ویژه یا قیمت معتبر نیست'; end if;
 if not exists(select 1 from public.channels c where c.id=p_channel_id and
     (c.owner_id=v_uid or v_uid=any(c.admins))) then raise exception 'فقط مدیر کانال می‌تواند محتوای پولی منتشر کند'; end if;
 select * into v_existing from public.hoviyat_paid_posts where create_operation_id=p_operation_id;
 if found then
   if v_existing.channel_id<>p_channel_id or v_existing.creator_id<>v_uid then raise exception 'شناسه عملیات قبلاً استفاده شده است'; end if;
   return jsonb_build_object('post_id',v_existing.id,'duplicate',true);
 end if;
 insert into public.hoviyat_paid_posts(channel_id,creator_id,preview,price_stars,active,create_operation_id)
 values(p_channel_id,v_uid,btrim(p_preview),p_price_stars,true,p_operation_id)
 returning id into v_post_id;
 insert into public.hoviyat_paid_post_content(post_id,body) values(v_post_id,btrim(p_paid_body));
 return jsonb_build_object('post_id',v_post_id,'duplicate',false);
end;
$hoviyat$;

create or replace function public.unlock_hoviyat_paid_post(
 p_post_id uuid,p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_uid uuid := (select auth.uid()); v_post public.hoviyat_paid_posts%rowtype;
        v_existing public.hoviyat_paid_post_unlocks%rowtype; v_balance bigint;
        v_share bigint; v_body text; v_creator_balance bigint;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_post_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;
 select * into v_post from public.hoviyat_paid_posts where id=p_post_id and active=true;
 if not found then raise exception 'محتوای ویژه در دسترس نیست'; end if;
 select c.body into v_body from public.hoviyat_paid_post_content c where c.post_id=p_post_id;
 if v_post.creator_id=v_uid then return jsonb_build_object('body',v_body,'already_unlocked',true); end if;
 select * into v_existing from public.hoviyat_paid_post_unlocks where post_id=p_post_id and buyer_id=v_uid;
 if found then return jsonb_build_object('body',v_body,'already_unlocked',true,'stars_paid',v_existing.stars_paid); end if;
 select * into v_existing from public.hoviyat_paid_post_unlocks where operation_id=p_operation_id;
 if found then
   if v_existing.post_id<>p_post_id or v_existing.buyer_id<>v_uid then raise exception 'شناسه عملیات قبلاً استفاده شده است'; end if;
   return jsonb_build_object('body',v_body,'already_unlocked',true,'stars_paid',v_existing.stars_paid);
 end if;
 insert into public.hoviyat_star_wallets(user_id) values(v_uid) on conflict(user_id) do nothing;
 update public.hoviyat_star_wallets set balance=balance-v_post.price_stars,updated_at=now()
  where user_id=v_uid and balance>=v_post.price_stars returning balance into v_balance;
 if not found then raise exception 'موجودی استارز کافی نیست'; end if;
 v_share := floor(v_post.price_stars*0.80);
 insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
 values(p_operation_id,v_uid,v_post.price_stars,v_balance,'paid_post_unlock',v_uid,'بازکردن محتوای ویژه');
 insert into public.hoviyat_paid_post_unlocks(operation_id,post_id,buyer_id,stars_paid,creator_share)
 values(p_operation_id,p_post_id,v_uid,v_post.price_stars,v_share);
 if v_share>0 then
   insert into public.hoviyat_star_wallets(user_id) values(v_post.creator_id) on conflict(user_id) do nothing;
   update public.hoviyat_star_wallets set balance=balance+v_share,updated_at=now()
    where user_id=v_post.creator_id returning balance into v_creator_balance;
   insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
   values(gen_random_uuid(),v_post.creator_id,v_share,v_creator_balance,'paid_post_sale',v_uid,'درآمد محتوای ویژه');
 end if;
 insert into public.notifications(user_id,actor_id,type,target_id,metadata)
 values(v_post.creator_id,v_uid,'paid_post_sale',p_post_id,jsonb_build_object('stars',v_post.price_stars,'creator_share',v_share));
 return jsonb_build_object('body',v_body,'already_unlocked',false,'stars_paid',v_post.price_stars,'stars_balance',v_balance);
end;
$hoviyat$;

create or replace function public.get_hoviyat_paid_post_content(p_post_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public,pg_catalog as $hoviyat$
declare v_uid uuid := (select auth.uid()); v_body text; v_owner uuid;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 select creator_id into v_owner from public.hoviyat_paid_posts where id=p_post_id and active=true;
 if not found then raise exception 'محتوای ویژه پیدا نشد'; end if;
 if v_owner<>v_uid and not exists(select 1 from public.hoviyat_paid_post_unlocks u where u.post_id=p_post_id and u.buyer_id=v_uid)
   then raise exception 'ابتدا باید محتوا را با استارز باز کنید'; end if;
 select body into v_body from public.hoviyat_paid_post_content where post_id=p_post_id;
 return jsonb_build_object('body',v_body);
end;
$hoviyat$;

create or replace function public.boost_hoviyat_target(
 p_plan_key text,p_target_id uuid,p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_uid uuid := (select auth.uid()); v_plan public.hoviyat_boost_catalog%rowtype;
        v_balance bigint; v_boost_id uuid; v_target_owner uuid; v_expiry timestamptz;
        v_existing public.hoviyat_boosts%rowtype;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_target_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;
 select * into v_plan from public.hoviyat_boost_catalog where plan_key=p_plan_key and active=true;
 if not found then raise exception 'طرح Boost فعال نیست'; end if;
 select * into v_existing from public.hoviyat_boosts where operation_id=p_operation_id;
 if found then
   if v_existing.purchaser_id<>v_uid or v_existing.target_id<>p_target_id or v_existing.plan_key<>p_plan_key
     then raise exception 'شناسه عملیات قبلاً استفاده شده است'; end if;
   return jsonb_build_object('boost_id',v_existing.id,'expires_at',v_existing.expires_at,'duplicate',true);
 end if;
 if v_plan.target_type='group' then
   select owner_id into v_target_owner from public.groups
    where id=p_target_id and not is_blocked and (owner_id=v_uid or v_uid=any(members) or is_public);
 else
   select owner_id into v_target_owner from public.channels
    where id=p_target_id and (owner_id=v_uid or v_uid=any(admins) or v_uid=any(subscribers) or is_public);
 end if;
 if v_target_owner is null then raise exception 'گروه یا کانال پیدا نشد یا قابل ارتقا نیست'; end if;
 insert into public.hoviyat_star_wallets(user_id) values(v_uid) on conflict(user_id) do nothing;
 update public.hoviyat_star_wallets set balance=balance-v_plan.price_stars,updated_at=now()
  where user_id=v_uid and balance>=v_plan.price_stars returning balance into v_balance;
 if not found then raise exception 'موجودی استارز کافی نیست'; end if;
 v_expiry := now()+make_interval(days=>v_plan.duration_days);
 insert into public.hoviyat_boosts(operation_id,plan_key,target_type,target_id,purchaser_id,stars_spent,expires_at)
 values(p_operation_id,p_plan_key,v_plan.target_type,p_target_id,v_uid,v_plan.price_stars,v_expiry)
 returning id into v_boost_id;
 insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
 values(p_operation_id,v_uid,v_plan.price_stars,v_balance,'boost_purchase',v_uid,'ارتقای '||v_plan.title);
 insert into public.notifications(user_id,actor_id,type,target_id,metadata)
 values(v_target_owner,v_uid,'boost_activated',p_target_id,jsonb_build_object('target_type',v_plan.target_type,'plan',v_plan.title,'expires_at',v_expiry));
 return jsonb_build_object('boost_id',v_boost_id,'expires_at',v_expiry,'stars_balance',v_balance,'duplicate',false);
end;
$hoviyat$;

create or replace function public.admin_deactivate_paid_post(p_post_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_admin uuid := (select auth.uid()); v_creator uuid;
begin
 if not private.hoviyat_is_billing_admin() then raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است'; end if;
 update public.hoviyat_paid_posts set active=false where id=p_post_id returning creator_id into v_creator;
 if not found then raise exception 'محتوای ویژه پیدا نشد'; end if;
 insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
 values(v_admin,'economy_deactivate_paid_post','paid_post',p_post_id,jsonb_build_object('reason',left(coalesce(p_reason,''),500)));
 insert into public.notifications(user_id,actor_id,type,target_id,metadata)
 values(v_creator,v_admin,'paid_post_deactivated',p_post_id,jsonb_build_object('reason',left(coalesce(p_reason,''),300)));
 return jsonb_build_object('deactivated',true);
end;
$hoviyat$;

revoke all on function public.admin_set_gift_catalog(text,text,text,bigint,boolean) from public,anon;
revoke all on function public.admin_set_boost_catalog(text,text,text,bigint,integer,boolean) from public,anon;
revoke all on function public.admin_grant_gift(uuid,text,text,uuid) from public,anon;
revoke all on function public.send_hoviyat_gift(uuid,text,text,uuid) from public,anon;
revoke all on function public.create_hoviyat_paid_post(uuid,text,text,bigint,uuid) from public,anon;
revoke all on function public.unlock_hoviyat_paid_post(uuid,uuid) from public,anon;
revoke all on function public.get_hoviyat_paid_post_content(uuid) from public,anon;
revoke all on function public.boost_hoviyat_target(text,uuid,uuid) from public,anon;
revoke all on function public.admin_deactivate_paid_post(uuid,text) from public,anon;
grant execute on function public.admin_set_gift_catalog(text,text,text,bigint,boolean) to authenticated;
grant execute on function public.admin_set_boost_catalog(text,text,text,bigint,integer,boolean) to authenticated;
grant execute on function public.admin_grant_gift(uuid,text,text,uuid) to authenticated;
grant execute on function public.send_hoviyat_gift(uuid,text,text,uuid) to authenticated;
grant execute on function public.create_hoviyat_paid_post(uuid,text,text,bigint,uuid) to authenticated;
grant execute on function public.unlock_hoviyat_paid_post(uuid,uuid) to authenticated;
grant execute on function public.get_hoviyat_paid_post_content(uuid) to authenticated;
grant execute on function public.boost_hoviyat_target(text,uuid,uuid) to authenticated;
grant execute on function public.admin_deactivate_paid_post(uuid,text) to authenticated;

commit;