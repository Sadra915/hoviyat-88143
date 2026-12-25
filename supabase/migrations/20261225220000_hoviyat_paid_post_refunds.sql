begin;

create table if not exists public.hoviyat_paid_post_refunds (
 id uuid primary key default gen_random_uuid(),
 paid_post_unlock_id uuid not null unique references public.hoviyat_paid_post_unlocks(id),
 refund_operation_id uuid not null unique,
 buyer_id uuid not null references auth.users(id),
 post_id uuid not null references public.hoviyat_paid_posts(id),
 refund_stars bigint not null check (refund_stars > 0),
 reason text not null,
 actor_id uuid not null references auth.users(id),
 created_at timestamptz not null default now()
);
create index if not exists hoviyat_paid_post_refunds_buyer_created_idx
 on public.hoviyat_paid_post_refunds(buyer_id,created_at desc);

alter table public.hoviyat_paid_post_refunds enable row level security;
drop policy if exists hoviyat_paid_post_refunds_read_participant on public.hoviyat_paid_post_refunds;
create policy hoviyat_paid_post_refunds_read_participant on public.hoviyat_paid_post_refunds
 for select to authenticated using (
   buyer_id=(select auth.uid()) or private.hoviyat_is_billing_admin()
 );
revoke all on public.hoviyat_paid_post_refunds from anon,authenticated;
grant select on public.hoviyat_paid_post_refunds to authenticated;

drop trigger if exists hoviyat_paid_post_refunds_immutable on public.hoviyat_paid_post_refunds;
create trigger hoviyat_paid_post_refunds_immutable
 before update or delete on public.hoviyat_paid_post_refunds
 for each row execute function private.hoviyat_prevent_commerce_history_mutation();

alter table public.notifications
 drop constraint if exists notifications_type_check;
alter table public.notifications
 add constraint notifications_type_check
 check (type = any(array[
  'story_like'::text,'story_reply'::text,'story_view'::text,'system'::text,
  'new_message'::text,'group_message'::text,'admin_stars_grant'::text,
  'admin_premium_grant'::text,'admin_premium_revoke'::text,
  'gift_received'::text,'admin_gift_grant'::text,
  'paid_post_sale'::text,'paid_post_deactivated'::text,'paid_post_refund'::text,
  'boost_activated'::text
 ]));

create or replace function public.admin_deactivate_paid_post(p_post_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path=public,pg_catalog
as $hoviyat$
declare
 v_admin uuid := (select auth.uid());
 v_creator uuid;
 v_reason text := left(btrim(coalesce(p_reason,'')),500);
 v_unlock record;
 v_refund_balance bigint;
 v_refund_operation uuid;
 v_refund_count integer := 0;
begin
 if not private.hoviyat_is_billing_admin() then
   raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
 end if;
 if char_length(v_reason)<3 then raise exception 'دلیل غیرفعال‌سازی الزامی است'; end if;

 update public.hoviyat_paid_posts
    set active=false
  where id=p_post_id and active=true
  returning creator_id into v_creator;

 if not found then
   if exists(select 1 from public.hoviyat_paid_posts where id=p_post_id and active=false) then
     return jsonb_build_object('deactivated',true,'already_deactivated',true,'refunded',0);
   end if;
   raise exception 'محتوای ویژه پیدا نشد';
 end if;

 -- Refund every buyer in the same transaction. Each refund is uniquely tied
 -- to the immutable purchase receipt so repeated moderation requests cannot pay twice.
 for v_unlock in
   select u.id,u.buyer_id,u.stars_paid
     from public.hoviyat_paid_post_unlocks u
    where u.post_id=p_post_id
      and not exists(
        select 1 from public.hoviyat_paid_post_refunds r
         where r.paid_post_unlock_id=u.id
      )
    order by u.created_at
    for update
 loop
   insert into public.hoviyat_star_wallets(user_id) values(v_unlock.buyer_id)
   on conflict(user_id) do nothing;

   update public.hoviyat_star_wallets
      set balance=balance+v_unlock.stars_paid,updated_at=now()
    where user_id=v_unlock.buyer_id
    returning balance into v_refund_balance;

   v_refund_operation := gen_random_uuid();

   insert into public.hoviyat_star_ledger(
     operation_id,user_id,amount,balance_after,entry_type,actor_id,reason
   ) values (
     v_refund_operation,v_unlock.buyer_id,v_unlock.stars_paid,v_refund_balance,
     'refund',v_admin,'بازپرداخت محتوای ویژهٔ غیرفعال‌شده'
   );

   insert into public.hoviyat_paid_post_refunds(
     paid_post_unlock_id,refund_operation_id,buyer_id,post_id,refund_stars,reason,actor_id
   ) values (
     v_unlock.id,v_refund_operation,v_unlock.buyer_id,p_post_id,v_unlock.stars_paid,v_reason,v_admin
   );

   if private.hoviyat_notifications_allowed(v_unlock.buyer_id,'economy') then
     insert into public.notifications(user_id,actor_id,type,target_id,metadata)
     values(
       v_unlock.buyer_id,v_admin,'paid_post_refund',p_post_id,
       jsonb_build_object('refund_stars',v_unlock.stars_paid,'reason',left(v_reason,300))
     );
   end if;

   v_refund_count := v_refund_count+1;
 end loop;

 insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
 values(v_admin,'economy_deactivate_paid_post','paid_post',p_post_id,
   jsonb_build_object('reason',v_reason,'refunded_buyers',v_refund_count));

 if private.hoviyat_notifications_allowed(v_creator,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(v_creator,v_admin,'paid_post_deactivated',p_post_id,
     jsonb_build_object('reason',left(v_reason,300),'refunded_buyers',v_refund_count));
 end if;

 return jsonb_build_object('deactivated',true,'already_deactivated',false,'refunded',v_refund_count);
end;
$hoviyat$;

create or replace function public.admin_get_platform_revenue(
 p_from timestamptz default now()-interval '30 days',
 p_to timestamptz default now()
) returns jsonb
language plpgsql stable security definer set search_path=public,pg_catalog
as $hoviyat$
declare
 v_result jsonb;
 v_refunds bigint;
begin
 if not private.hoviyat_is_billing_admin() then
   raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
 end if;
 if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '366 days' then
   raise exception 'بازه گزارش درآمد معتبر نیست';
 end if;

 select coalesce(sum(refund_stars),0) into v_refunds
 from public.hoviyat_paid_post_refunds where created_at>=p_from and created_at<p_to;

 select jsonb_build_object(
   'gross_stars',coalesce(sum(r.gross_stars),0),
   'platform_stars',coalesce(sum(r.platform_share),0)-v_refunds,
   'creator_stars',coalesce(sum(r.creator_share),0),
   'refund_stars',v_refunds,
   'net_platform_stars',coalesce(sum(r.platform_share),0)-v_refunds,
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
 from public.hoviyat_platform_revenue r
 where r.created_at>=p_from and r.created_at<p_to;

 return v_result;
end;
$hoviyat$;

revoke all on function public.admin_deactivate_paid_post(uuid,text) from public,anon;
grant execute on function public.admin_deactivate_paid_post(uuid,text) to authenticated;
revoke all on function public.admin_get_platform_revenue(timestamptz,timestamptz) from public,anon;
grant execute on function public.admin_get_platform_revenue(timestamptz,timestamptz) to authenticated;

commit;