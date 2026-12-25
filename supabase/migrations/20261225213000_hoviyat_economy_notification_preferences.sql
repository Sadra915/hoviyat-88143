begin;

alter table public.hoviyat_app_preferences
 alter column notification_preferences set default
 '{"ai":true,"calls":true,"stories":true,"mentions":true,"messages":true,"security":true,"reactions":true,"economy":true}'::jsonb;

update public.hoviyat_app_preferences
 set notification_preferences=notification_preferences || '{"economy":true}'::jsonb
 where not (notification_preferences ? 'economy');

-- Zero-price gifts are permitted; they still create a gift event but do not
-- attempt to insert a zero-amount ledger row (the ledger intentionally rejects it).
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
 if v_gift.price_stars>0 then
   insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
   values(p_operation_id,v_sender,v_gift.price_stars,v_balance,'gift_purchase',v_sender,'ارسال هدیه: '||v_gift.title);
 end if;
 insert into public.hoviyat_user_gifts(operation_id,gift_key,sender_id,recipient_id,note,source,stars_spent)
 values(p_operation_id,p_gift_key,v_sender,p_recipient_id,left(coalesce(p_note,''),240),'user_purchase',v_gift.price_stars)
 returning id into v_id;
 if private.hoviyat_notifications_allowed(p_recipient_id,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(p_recipient_id,v_sender,'gift_received',v_id,jsonb_build_object('gift_key',p_gift_key,'title',v_gift.title,'emoji',v_gift.emoji,'note',left(coalesce(p_note,''),240)));
 end if;
 return jsonb_build_object('gift_id',v_id,'stars_balance',v_balance,'duplicate',false);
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
 if private.hoviyat_notifications_allowed(p_recipient_id,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(p_recipient_id,v_admin,'admin_gift_grant',v_id,jsonb_build_object('gift_key',p_gift_key,'title',v_gift.title,'emoji',v_gift.emoji,'note',left(coalesce(p_note,''),240)));
 end if;
 insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
 values(v_admin,'economy_grant_gift','user',p_recipient_id,jsonb_build_object('gift_key',p_gift_key,'gift_id',v_id,'note',left(coalesce(p_note,''),240)));
 return jsonb_build_object('gift_id',v_id,'duplicate',false);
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
 if private.hoviyat_notifications_allowed(v_post.creator_id,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(v_post.creator_id,v_uid,'paid_post_sale',p_post_id,jsonb_build_object('stars',v_post.price_stars,'creator_share',v_share));
 end if;
 return jsonb_build_object('body',v_body,'already_unlocked',false,'stars_paid',v_post.price_stars,'stars_balance',v_balance);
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
 update public.hoviyat_star_wallets set balance=balance-v_plan.price_stars,updated_at=now()
  where user_id=v_uid and balance>=v_plan.price_stars returning balance into v_balance;
 if not found then raise exception 'موجودی استارز کافی نیست'; end if;
 v_expiry := now()+make_interval(days=>v_plan.duration_days);
 insert into public.hoviyat_boosts(operation_id,plan_key,target_type,target_id,purchaser_id,stars_spent,expires_at)
 values(p_operation_id,p_plan_key,v_plan.target_type,p_target_id,v_uid,v_plan.price_stars,v_expiry)
 returning id into v_boost_id;
 insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
 values(p_operation_id,v_uid,v_plan.price_stars,v_balance,'boost_purchase',v_uid,'ارتقای '||v_plan.title);
 if private.hoviyat_notifications_allowed(v_target_owner,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(v_target_owner,v_uid,'boost_activated',p_target_id,jsonb_build_object('target_type',v_plan.target_type,'plan',v_plan.title,'expires_at',v_expiry));
 end if;
 return jsonb_build_object('boost_id',v_boost_id,'expires_at',v_expiry,'stars_balance',v_balance,'duplicate',false);
end;
$hoviyat$;

revoke all on function public.send_hoviyat_gift(uuid,text,text,uuid) from public,anon;
revoke all on function public.admin_grant_gift(uuid,text,text,uuid) from public,anon;
revoke all on function public.unlock_hoviyat_paid_post(uuid,uuid) from public,anon;
revoke all on function public.boost_hoviyat_target(text,uuid,uuid) from public,anon;
grant execute on function public.send_hoviyat_gift(uuid,text,text,uuid) to authenticated;
grant execute on function public.admin_grant_gift(uuid,text,text,uuid) to authenticated;
grant execute on function public.unlock_hoviyat_paid_post(uuid,uuid) to authenticated;
grant execute on function public.boost_hoviyat_target(text,uuid,uuid) to authenticated;

commit;