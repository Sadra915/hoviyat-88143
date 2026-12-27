begin;

-- Restrict Web Push endpoints to recognized browser push gateways. This prevents
-- the Edge Function from becoming a server-side request proxy to arbitrary hosts.
alter table public.hoviyat_push_subscriptions
 drop constraint if exists hoviyat_push_subscriptions_endpoint_check;
alter table public.hoviyat_push_subscriptions
 add constraint hoviyat_push_subscriptions_endpoint_check
 check (
   endpoint ~* '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|web\.push\.apple\.com)(/|\?|$)'
 );

-- Paid channel post previews must also be visible to their owner and admins,
-- even when a channel is private and those roles aren't subscriber rows.
drop policy if exists hoviyat_paid_posts_read_preview on public.hoviyat_paid_posts;
create policy hoviyat_paid_posts_read_preview on public.hoviyat_paid_posts
 for select to authenticated using (
   private.hoviyat_is_billing_admin()
   or exists(
     select 1 from public.channels c
      where c.id=channel_id
        and (c.is_public=true or c.owner_id=(select auth.uid())
             or (select auth.uid())=any(c.admins)
             or (select auth.uid())=any(c.subscribers))
   )
 );

-- Recheck endpoint host in the write RPC as a second independent boundary.
create or replace function public.save_hoviyat_push_subscription(
 p_endpoint text,p_p256dh text,p_auth_key text,
 p_expiration_time bigint default null,p_device_label text default ''
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog
as $hoviyat$
declare v_uid uuid := (select auth.uid()); v_id uuid;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_endpoint is null or length(p_endpoint)>2048 or
    p_endpoint !~* '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|web\.push\.apple\.com)(/|\?|$)'
   or p_p256dh is null or length(p_p256dh) not between 40 and 120
   or p_auth_key is null or length(p_auth_key) not between 16 and 80 then
   raise exception 'اطلاعات اشتراک Push معتبر نیست';
 end if;
 insert into public.hoviyat_push_subscriptions(user_id,endpoint,p256dh,auth_key,expiration_time,device_label,updated_at)
 values(v_uid,p_endpoint,p_p256dh,p_auth_key,p_expiration_time,left(coalesce(p_device_label,''),120),now())
 on conflict(endpoint) do update set
   p256dh=excluded.p256dh,auth_key=excluded.auth_key,expiration_time=excluded.expiration_time,
   device_label=excluded.device_label,updated_at=now()
 where public.hoviyat_push_subscriptions.user_id=v_uid
 returning id into v_id;
 if v_id is null then raise exception 'این اشتراک Push قبلاً به حساب دیگری متصل شده است'; end if;
 return jsonb_build_object('subscription_id',v_id,'saved',true);
end;
$hoviyat$;

revoke all on function public.save_hoviyat_push_subscription(text,text,text,bigint,text) from public,anon;
grant execute on function public.save_hoviyat_push_subscription(text,text,text,bigint,text) to authenticated;

commit;