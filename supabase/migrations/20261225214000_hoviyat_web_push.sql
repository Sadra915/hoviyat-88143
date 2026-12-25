begin;

create schema if not exists net;
create extension if not exists pg_net with schema net;

create table if not exists public.hoviyat_push_subscriptions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 endpoint text not null unique check (endpoint ~ '^https://'),
 p256dh text not null check (char_length(p256dh) between 40 and 120),
 auth_key text not null check (char_length(auth_key) between 16 and 80),
 expiration_time bigint,
 device_label text not null default '' check (char_length(device_label)<=120),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists hoviyat_push_subscriptions_user_idx
 on public.hoviyat_push_subscriptions(user_id,updated_at desc);

alter table public.hoviyat_push_subscriptions enable row level security;
drop policy if exists hoviyat_push_subscriptions_read_own on public.hoviyat_push_subscriptions;
create policy hoviyat_push_subscriptions_read_own on public.hoviyat_push_subscriptions
 for select to authenticated using(user_id=(select auth.uid()));

revoke all on public.hoviyat_push_subscriptions from anon,authenticated;
grant select on public.hoviyat_push_subscriptions to authenticated;

create or replace function public.get_hoviyat_push_public_key()
returns text language sql stable security definer set search_path=public,pg_catalog as $hoviyat$
 select 'BM6zh2EhJA7fh_neLz9d355phPZzzYb0W-RJxCjyMiXC_3wQj0VlC_3PEiXO-29UBOHfpwzm0yqfN5bXJtx52Z4'::text;
$hoviyat$;

create or replace function public.save_hoviyat_push_subscription(
 p_endpoint text,p_p256dh text,p_auth_key text,p_expiration_time bigint default null,p_device_label text default ''
) returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_uid uuid := (select auth.uid()); v_id uuid;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 if p_endpoint is null or length(p_endpoint)>2048 or p_endpoint !~ '^https://'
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

create or replace function public.remove_hoviyat_push_subscription(p_endpoint text)
returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare v_uid uuid := (select auth.uid()); v_count integer;
begin
 if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
 delete from public.hoviyat_push_subscriptions where user_id=v_uid and endpoint=p_endpoint;
 get diagnostics v_count=row_count;
 return jsonb_build_object('removed',v_count>0);
end;
$hoviyat$;

-- This secret-returning RPC is accessible only to the Supabase service role used by
-- the Edge Function. It returns VAPID private material and is never callable by users.
create or replace function public.hoviyat_get_push_server_config()
returns jsonb language plpgsql security definer set search_path=public,pg_catalog,vault as $hoviyat$
declare v_config jsonb;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
   raise exception 'SERVICE_ROLE_REQUIRED';
 end if;
 select decrypted_secret::jsonb into v_config
   from vault.decrypted_secrets where name='hoviyat_push_server_config' limit 1;
 if v_config is null then raise exception 'PUSH_SERVER_CONFIG_MISSING'; end if;
 return v_config;
end;
$hoviyat$;

revoke all on function public.get_hoviyat_push_public_key() from public,anon;
revoke all on function public.save_hoviyat_push_subscription(text,text,text,bigint,text) from public,anon;
revoke all on function public.remove_hoviyat_push_subscription(text) from public,anon;
revoke all on function public.hoviyat_get_push_server_config() from public,anon,authenticated;
grant execute on function public.get_hoviyat_push_public_key() to authenticated;
grant execute on function public.save_hoviyat_push_subscription(text,text,text,bigint,text) to authenticated;
grant execute on function public.remove_hoviyat_push_subscription(text) to authenticated;
grant execute on function public.hoviyat_get_push_server_config() to service_role;

create or replace function private.hoviyat_queue_background_push()
returns trigger language plpgsql security definer set search_path=public,pg_catalog,net,vault as $hoviyat$
declare v_token text; v_config jsonb;
begin
 if new.user_id is null then return new; end if;
 select decrypted_secret::jsonb into v_config
   from vault.decrypted_secrets where name='hoviyat_push_server_config' limit 1;
 v_token := v_config ->> 'webhookToken';
 if coalesce(v_token,'')='' then return new; end if;
 if not private.hoviyat_notifications_allowed(new.user_id,
   case
    when new.type in ('new_message','group_message') then 'messages'
    when new.type in ('story_like') then 'reactions'
    when new.type in ('story_reply','story_view') then 'stories'
    when new.type in ('admin_stars_grant','admin_premium_grant','admin_premium_revoke','gift_received','admin_gift_grant','paid_post_sale','paid_post_deactivated','boost_activated') then 'economy'
    else 'security'
   end
 ) then return new; end if;

 perform net.http_post(
   url := 'https://ejftgzrrjttntbsapjgz.supabase.co/functions/v1/hoviyat-push',
   body := jsonb_build_object('notification_id',new.id),
   headers := jsonb_build_object(
     'Content-Type','application/json',
     'x-hoviyat-push-token',v_token
   ),
   timeout_milliseconds := 3000
 );
 return new;
end;
$hoviyat$;

drop trigger if exists hoviyat_notifications_background_push on public.notifications;
create trigger hoviyat_notifications_background_push
 after insert on public.notifications
 for each row execute function private.hoviyat_queue_background_push();

revoke all on function private.hoviyat_queue_background_push() from public,anon,authenticated;

commit;