begin;

create table if not exists public.hoviyat_platform_revenue (
 id uuid primary key default gen_random_uuid(),
 operation_id uuid not null unique,
 product_type text not null check (product_type in ('gift_purchase','paid_post_unlock','boost_purchase')),
 user_id uuid not null references auth.users(id),
 target_id uuid,
 gross_stars bigint not null check (gross_stars > 0),
 platform_share bigint not null check (platform_share >= 0),
 creator_share bigint not null default 0 check (creator_share >= 0),
 created_at timestamptz not null default now(),
 check (platform_share + creator_share = gross_stars)
);
create index if not exists hoviyat_platform_revenue_created_idx
 on public.hoviyat_platform_revenue(created_at desc);
create index if not exists hoviyat_platform_revenue_product_idx
 on public.hoviyat_platform_revenue(product_type,created_at desc);

alter table public.hoviyat_platform_revenue enable row level security;
drop policy if exists hoviyat_platform_revenue_admin_read on public.hoviyat_platform_revenue;
create policy hoviyat_platform_revenue_admin_read on public.hoviyat_platform_revenue
 for select to authenticated using (private.hoviyat_is_billing_admin());
revoke all on public.hoviyat_platform_revenue from anon,authenticated;
grant select on public.hoviyat_platform_revenue to authenticated;

drop trigger if exists hoviyat_platform_revenue_immutable on public.hoviyat_platform_revenue;
create trigger hoviyat_platform_revenue_immutable
 before update or delete on public.hoviyat_platform_revenue
 for each row execute function private.hoviyat_prevent_commerce_history_mutation();

create or replace function public.send_hoviyat_gift(
 p_recipient_id uuid,p_gift_key text,p_note text,p_operation_id uuid
) returns jsonb
language plpgsql security definer set search_path=public,pg_catalog
as $hoviyat$
declare
 v_sender uuid := (select auth.uid());
 v_gift public.hoviyat_gift_catalog%rowtype;
 v_existing public.hoviyat_user_gifts%rowtype;
 v_balance bigint;
 v_id uuid;
begin
 if v_sender is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_recipient_id is null or p_recipient_id=v_sender or p_operation_id is null then
   raise exception 'گیرنده یا شناسه عملیات معتبر نیست';
 end if;
 if not exists(select 1 from public.profiles p where p.id=p_recipient_id) then
   raise exception 'کاربر پیدا نشد';
 end if;
 select * into v_gift from public.hoviyat_gift_catalog
  where gift_key=p_gift_key and active=true;
 if not found then raise exception 'هدیه فعال پیدا نشد'; end if;

 insert into public.hoviyat_star_wallets(user_id) values(v_sender)
 on conflict(user_id) do nothing;
 select balance into v_balance from public.hoviyat_star_wallets
  where user_id=v_sender for update;

 select * into v_existing from public.hoviyat_user_gifts where operation_id=p_operation_id;
 if found then
   if v_existing.sender_id<>v_sender or v_existing.recipient_id<>p_recipient_id or v_existing.gift_key<>p_gift_key then
     raise exception 'شناسه عملیات قبلاً استفاده شده است';
   end if;
   return jsonb_build_object('gift_id',v_existing.id,'stars_balance',v_balance,'duplicate',true);
 end if;

 if v_balance < v_gift.price_stars then raise exception 'موجودی استارز کافی نیست'; end if;
 update public.hoviyat_star_wallets
  set balance=balance-v_gift.price_stars,updated_at=now()
  where user_id=v_sender returning balance into v_balance;

 if v_gift.price_stars>0 then
   insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
   values(p_operation_id,v_sender,v_gift.price_stars,v_balance,'gift_purchase',v_sender,'ارسال هدیه: '||v_gift.title);

   insert into public.hoviyat_platform_revenue(operation_id,product_type,user_id,target_id,gross_stars,platform_share,creator_share)
   values(p_operation_id,'gift_purchase',v_sender,p_recipient_id,v_gift.price_stars,v_gift.price_stars,0);
 end if;

 insert into public.hoviyat_user_gifts(operation_id,gift_key,sender_id,recipient_id,note,source,stars_spent)
 values(p_operation_id,p_gift_key,v_sender,p_recipient_id,left(coalesce(p_note,''),240),'user_purchase',v_gift.price_stars)
 returning id into v_id;

 if private.hoviyat_notifications_allowed(p_recipient_id,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(p_recipient_id,v_sender,'gift_received',v_id,
     jsonb_build_object('gift_key',p_gift_key,'title',v_gift.title,'emoji',v_gift.emoji,'note',left(coalesce(p_note,''),240)));
 end if;
 return jsonb_build_object('gift_id',v_id,'stars_balance',v_balance,'duplicate',false);
end;
$hoviyat$;

create or replace function public.unlock_hoviyat_paid_post(
 p_post_id uuid,p_operation_id uuid
) returns jsonb
language plpgsql security definer set search_path=public,pg_catalog
as $hoviyat$
declare
 v_uid uuid := (select auth.uid());
 v_post public.hoviyat_paid_posts%rowtype;
 v_existing public.hoviyat_paid_post_unlocks%rowtype;
 v_balance bigint;
 v_share bigint;
 v_platform_share bigint;
 v_body text;
 v_creator_balance bigint;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_post_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;

 select * into v_post from public.hoviyat_paid_posts where id=p_post_id and active=true;
 if not found then raise exception 'محتوای ویژه در دسترس نیست'; end if;

 if not exists(
   select 1 from public.channels c
   where c.id=v_post.channel_id
     and (c.is_public=true or c.owner_id=v_uid or v_uid=any(c.admins) or v_uid=any(c.subscribers))
 ) then
   raise exception 'برای مشاهده و خرید این محتوا باید به کانال دسترسی داشته باشی';
 end if;

 select c.body into v_body from public.hoviyat_paid_post_content c where c.post_id=p_post_id;
 if v_post.creator_id=v_uid then
   return jsonb_build_object('body',v_body,'already_unlocked',true);
 end if;

 insert into public.hoviyat_star_wallets(user_id) values(v_uid) on conflict(user_id) do nothing;
 select balance into v_balance from public.hoviyat_star_wallets where user_id=v_uid for update;

 -- Recheck purchase and operation after locking the buyer wallet to serialize
 -- concurrent double-taps and network retries without double charging.
 select * into v_existing from public.hoviyat_paid_post_unlocks
  where post_id=p_post_id and buyer_id=v_uid;
 if found then
   return jsonb_build_object('body',v_body,'already_unlocked',true,'stars_paid',v_existing.stars_paid);
 end if;
 select * into v_existing from public.hoviyat_paid_post_unlocks where operation_id=p_operation_id;
 if found then
   if v_existing.post_id<>p_post_id or v_existing.buyer_id<>v_uid then
     raise exception 'شناسه عملیات قبلاً استفاده شده است';
   end if;
   return jsonb_build_object('body',v_body,'already_unlocked',true,'stars_paid',v_existing.stars_paid);
 end if;

 if v_balance < v_post.price_stars then raise exception 'موجودی استارز کافی نیست'; end if;
 update public.hoviyat_star_wallets
  set balance=balance-v_post.price_stars,updated_at=now()
  where user_id=v_uid returning balance into v_balance;

 v_share := floor(v_post.price_stars*0.80);
 v_platform_share := v_post.price_stars-v_share;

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

 if v_platform_share>0 then
   insert into public.hoviyat_platform_revenue(operation_id,product_type,user_id,target_id,gross_stars,platform_share,creator_share)
   values(p_operation_id,'paid_post_unlock',v_uid,p_post_id,v_post.price_stars,v_platform_share,v_share);
 end if;

 if private.hoviyat_notifications_allowed(v_post.creator_id,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(v_post.creator_id,v_uid,'paid_post_sale',p_post_id,
     jsonb_build_object('stars',v_post.price_stars,'creator_share',v_share));
 end if;
 return jsonb_build_object('body',v_body,'already_unlocked',false,'stars_paid',v_post.price_stars,'stars_balance',v_balance);
end;
$hoviyat$;

create or replace function public.boost_hoviyat_target(
 p_plan_key text,p_target_id uuid,p_operation_id uuid
) returns jsonb
language plpgsql security definer set search_path=public,pg_catalog
as $hoviyat$
declare
 v_uid uuid := (select auth.uid());
 v_plan public.hoviyat_boost_catalog%rowtype;
 v_balance bigint;
 v_boost_id uuid;
 v_target_owner uuid;
 v_start timestamptz;
 v_expiry timestamptz;
 v_existing public.hoviyat_boosts%rowtype;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_target_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;
 select * into v_plan from public.hoviyat_boost_catalog where plan_key=p_plan_key and active=true;
 if not found then raise exception 'طرح Boost فعال نیست'; end if;

 if v_plan.target_type='group' then
   select owner_id into v_target_owner from public.groups
    where id=p_target_id and not is_blocked
      and (owner_id=v_uid or v_uid=any(members) or is_public);
 else
   select owner_id into v_target_owner from public.channels
    where id=p_target_id
      and (owner_id=v_uid or v_uid=any(admins) or v_uid=any(subscribers) or is_public);
 end if;
 if v_target_owner is null then raise exception 'گروه یا کانال پیدا نشد یا قابل ارتقا نیست'; end if;

 insert into public.hoviyat_star_wallets(user_id) values(v_uid) on conflict(user_id) do nothing;
 select balance into v_balance from public.hoviyat_star_wallets where user_id=v_uid for update;

 select * into v_existing from public.hoviyat_boosts where operation_id=p_operation_id;
 if found then
   if v_existing.purchaser_id<>v_uid or v_existing.target_id<>p_target_id or v_existing.plan_key<>p_plan_key then
     raise exception 'شناسه عملیات قبلاً استفاده شده است';
   end if;
   return jsonb_build_object('boost_id',v_existing.id,'expires_at',v_existing.expires_at,'duplicate',true);
 end if;

 if v_balance < v_plan.price_stars then raise exception 'موجودی استارز کافی نیست'; end if;
 update public.hoviyat_star_wallets
  set balance=balance-v_plan.price_stars,updated_at=now()
  where user_id=v_uid returning balance into v_balance;

 select greatest(coalesce(max(expires_at),now()),now()) into v_start
  from public.hoviyat_boosts
  where target_type=v_plan.target_type and target_id=p_target_id and expires_at>now();
 v_expiry := v_start+make_interval(days=>v_plan.duration_days);

 insert into public.hoviyat_boosts(operation_id,plan_key,target_type,target_id,purchaser_id,stars_spent,starts_at,expires_at)
 values(p_operation_id,p_plan_key,v_plan.target_type,p_target_id,v_uid,v_plan.price_stars,v_start,v_expiry)
 returning id into v_boost_id;

 insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
 values(p_operation_id,v_uid,v_plan.price_stars,v_balance,'boost_purchase',v_uid,'ارتقای '||v_plan.title);

 insert into public.hoviyat_platform_revenue(operation_id,product_type,user_id,target_id,gross_stars,platform_share,creator_share)
 values(p_operation_id,'boost_purchase',v_uid,p_target_id,v_plan.price_stars,v_plan.price_stars,0);

 if private.hoviyat_notifications_allowed(v_target_owner,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(v_target_owner,v_uid,'boost_activated',p_target_id,
     jsonb_build_object('target_type',v_plan.target_type,'plan',v_plan.title,'expires_at',v_expiry));
 end if;
 return jsonb_build_object('boost_id',v_boost_id,'starts_at',v_start,'expires_at',v_expiry,'stars_balance',v_balance,'duplicate',false);
end;
$hoviyat$;

create or replace function public.get_hoviyat_target_boost_status(p_target_type text,p_target_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public,pg_catalog
as $hoviyat$
declare v_uid uuid := (select auth.uid()); v_visible boolean; v_count bigint; v_until timestamptz;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_target_type not in ('group','channel') or p_target_id is null then raise exception 'مقصد نامعتبر است'; end if;
 if p_target_type='group' then
   select exists(select 1 from public.groups g where g.id=p_target_id
     and (g.is_public or v_uid=g.owner_id or v_uid=any(g.members))) into v_visible;
 else
   select exists(select 1 from public.channels c where c.id=p_target_id
     and (c.is_public or v_uid=c.owner_id or v_uid=any(c.subscribers))) into v_visible;
 end if;
 if not v_visible then raise exception 'به این مقصد دسترسی نداری'; end if;
 select count(*),max(expires_at) into v_count,v_until
  from public.hoviyat_boosts
  where target_type=p_target_type and target_id=p_target_id
    and starts_at<=now() and expires_at>now();
 return jsonb_build_object('active_boosts',v_count,'boosted',v_count>0,'boost_until',v_until);
end;
$hoviyat$;

create or replace function public.admin_get_platform_revenue(
 p_from timestamptz default now()-interval '30 days',
 p_to timestamptz default now()
) returns jsonb
language plpgsql stable security definer set search_path=public,pg_catalog
as $hoviyat$
declare v_result jsonb;
begin
 if not private.hoviyat_is_billing_admin() then raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است'; end if;
 if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '366 days' then
   raise exception 'بازه گزارش درآمد معتبر نیست';
 end if;
 select jsonb_build_object(
   'gross_stars',coalesce(sum(gross_stars),0),
   'platform_stars',coalesce(sum(platform_share),0),
   'creator_stars',coalesce(sum(creator_share),0),
   'transactions',count(*),
   'by_product',coalesce((
     select jsonb_object_agg(product_type,jsonb_build_object(
       'transactions',tx_count,'gross_stars',gross,'platform_stars',platform,'creator_stars',creator
     ))
     from (
       select product_type,count(*) tx_count,sum(gross_stars) gross,
              sum(platform_share) platform,sum(creator_share) creator
       from public.hoviyat_platform_revenue
       where created_at>=p_from and created_at<p_to
       group by product_type
     ) product_totals
   ),'{}'::jsonb)
 ) into v_result
 from public.hoviyat_platform_revenue
 where created_at>=p_from and created_at<p_to;
 return v_result;
end;
$hoviyat$;

revoke all on function public.get_hoviyat_target_boost_status(text,uuid) from public,anon;
revoke all on function public.admin_get_platform_revenue(timestamptz,timestamptz) from public,anon;
grant execute on function public.get_hoviyat_target_boost_status(text,uuid) to authenticated;
grant execute on function public.admin_get_platform_revenue(timestamptz,timestamptz) to authenticated;

commit;