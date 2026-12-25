begin;

create or replace function public.admin_get_economy_history(
 p_user_id uuid,
 p_limit integer default 30
) returns jsonb
language plpgsql stable security definer set search_path=public,pg_catalog
as $hoviyat$
declare v_limit integer:=least(greatest(coalesce(p_limit,30),1),100);
begin
 if not private.hoviyat_is_billing_admin() then
   raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
 end if;
 if p_user_id is null or not exists(select 1 from public.profiles p where p.id=p_user_id) then
   raise exception 'کاربر پیدا نشد';
 end if;

 return jsonb_build_object(
   'stars',coalesce((
     select jsonb_agg(to_jsonb(row_data))
     from (
       select amount,balance_after,entry_type,reason,actor_id,created_at
       from public.hoviyat_star_ledger where user_id=p_user_id
       order by created_at desc limit v_limit
     ) row_data
   ),'[]'::jsonb),
   'entitlements',coalesce((
     select jsonb_agg(to_jsonb(row_data))
     from (
       select event_type,plan_key,duration_days,previous_expires_at,new_expires_at,reason,actor_id,created_at
       from public.hoviyat_entitlement_events where user_id=p_user_id
       order by created_at desc limit v_limit
     ) row_data
   ),'[]'::jsonb),
   'gifts_sent',coalesce((
     select jsonb_agg(to_jsonb(row_data))
     from (
       select gift_key,recipient_id,note,source,stars_spent,created_at
       from public.hoviyat_user_gifts where sender_id=p_user_id
       order by created_at desc limit v_limit
     ) row_data
   ),'[]'::jsonb),
   'gifts_received',coalesce((
     select jsonb_agg(to_jsonb(row_data))
     from (
       select gift_key,sender_id,note,source,stars_spent,created_at
       from public.hoviyat_user_gifts where recipient_id=p_user_id
       order by created_at desc limit v_limit
     ) row_data
   ),'[]'::jsonb),
   'paid_posts',coalesce((
     select jsonb_agg(to_jsonb(row_data))
     from (
       select post_id,stars_paid,creator_share,created_at
       from public.hoviyat_paid_post_unlocks where buyer_id=p_user_id
       order by created_at desc limit v_limit
     ) row_data
   ),'[]'::jsonb),
   'paid_post_sales',coalesce((
     select jsonb_agg(to_jsonb(row_data))
     from (
       select u.post_id,u.stars_paid,u.creator_share,u.created_at
       from public.hoviyat_paid_post_unlocks u
       join public.hoviyat_paid_posts p on p.id=u.post_id
       where p.creator_id=p_user_id
       order by u.created_at desc limit v_limit
     ) row_data
   ),'[]'::jsonb),
   'boosts',coalesce((
     select jsonb_agg(to_jsonb(row_data))
     from (
       select plan_key,target_type,target_id,stars_spent,starts_at,expires_at,created_at
       from public.hoviyat_boosts where purchaser_id=p_user_id
       order by created_at desc limit v_limit
     ) row_data
   ),'[]'::jsonb)
 );
end;
$hoviyat$;

revoke all on function public.admin_get_economy_history(uuid,integer) from public,anon;
grant execute on function public.admin_get_economy_history(uuid,integer) to authenticated;

commit;