-- Record the HOVIYAT-owned Mini App bridge, session revocation and retired external Premium Bot flow.
update public.hoviyat_premium_purchase_requests
set status='cancelled',
    payment_method='manual',
    admin_note=concat_ws(E'\n',nullif(admin_note,''),'Legacy external payment flow retired; use HOVIYAT Stars.')
where payment_method='premium_bot' and status in ('pending_payment','submitted');
update public.hoviyat_premium_purchase_requests set payment_method='manual' where payment_method='premium_bot';
alter table public.hoviyat_premium_purchase_requests drop constraint if exists hoviyat_premium_purchase_requests_payment_method_check;
alter table public.hoviyat_premium_purchase_requests add constraint hoviyat_premium_purchase_requests_payment_method_check
  check (payment_method = any(array['manual','stars']::text[]));
alter table public.hoviyat_premium_plans alter column premium_bot_url set default '';
update public.hoviyat_premium_plans set premium_bot_url='';

update public.hoviyat_premium_catalog
set active=false,updated_at=now()
where plan_key in ('premium_monthly','premium_plus_monthly','premium_annual','premium_plus_annual');
insert into public.hoviyat_premium_catalog(plan_key,title,description,duration_days,price_stars,active,sort_order)
select p.plan_key,p.title,'اشتراک هویت؛ خرید و فعال‌سازی مستقیم با Stars در داخل برنامه',
       p.duration_days,p.price_stars,p.active,p.sort_order
from public.hoviyat_premium_plans p
where p.price_stars is not null
on conflict(plan_key) do update set title=excluded.title,description=excluded.description,
  duration_days=excluded.duration_days,price_stars=excluded.price_stars,
  active=excluded.active,sort_order=excluded.sort_order,updated_at=now();

create or replace function public.admin_upsert_hoviyat_mini_app(
  p_id uuid,p_slug text,p_title text,p_description text,p_category text,
  p_launch_url text,p_origin text,p_icon_path text,p_banner_path text,
  p_capabilities text[],p_status text,p_version text,p_sort_order integer
)
returns uuid language plpgsql security definer
set search_path = public,auth,pg_catalog
as $function$
declare v_uid uuid:=auth.uid(); v_id uuid:=coalesce(p_id,gen_random_uuid()); v_host text; v_origin_host text;
begin
  if not public.is_admin() then raise exception 'فقط مدیران هویت مجاز هستند' using errcode='42501'; end if;
  if p_slug !~ '^[a-z0-9][a-z0-9_-]{1,39}$' or char_length(coalesce(p_title,'')) not between 2 and 80
    or char_length(coalesce(p_description,''))>1000 or p_launch_url !~* '^https://[^[:space:]]+$'
    or p_origin !~* '^https://[^/[:space:]]+$' or p_status not in ('draft','published','suspended') then
    raise exception 'اطلاعات Mini App معتبر نیست' using errcode='22023';
  end if;
  v_host:=lower(split_part(split_part(p_launch_url,'://',2),'/',1));
  v_origin_host:=lower(split_part(split_part(p_origin,'://',2),'/',1));
  if v_host<>v_origin_host then raise exception 'Launch URL must match the registered exact origin' using errcode='22023'; end if;
  if v_host in ('localhost','localhost.localdomain','0.0.0.0','metadata.google.internal')
     or v_host ~ '^(127\.|10\.|192\.168\.|169\.254\.)'
     or v_host ~ '^172\.(1[6-9]|2[0-9]|3[01])\.'
     or v_host like '%.local' or v_host like '%.internal'
     or v_host like '%telegram.org' or v_host like '%t.me' or v_host like '%telegram.me' or v_host like '%telegram.dog' then
    raise exception 'This host is not allowed for HOVIYAT Mini Apps' using errcode='22023';
  end if;
  if exists(select 1 from unnest(coalesce(p_capabilities,'{}'::text[])) c where c not in (
    'profile.read','economy.read','premium.request','stars.topup.request','storage.read','storage.write',
    'gift.send','notifications.send','theme.apply','share'
  )) then raise exception 'Unsupported Mini App capability' using errcode='22023'; end if;
  insert into public.hoviyat_mini_apps(
    id,slug,title,description,category,launch_url,origin,icon_path,banner_path,capabilities,status,version,sort_order,created_by,updated_by
  )
  values(v_id,lower(p_slug),btrim(p_title),coalesce(p_description,''),coalesce(nullif(p_category,''),'general'),
    p_launch_url,p_origin,p_icon_path,p_banner_path,coalesce(p_capabilities,'{}'::text[]),p_status,
    coalesce(p_version,'1.0.0'),coalesce(p_sort_order,1000),v_uid,v_uid)
  on conflict(id) do update set slug=excluded.slug,title=excluded.title,description=excluded.description,
    category=excluded.category,launch_url=excluded.launch_url,origin=excluded.origin,icon_path=excluded.icon_path,
    banner_path=excluded.banner_path,capabilities=excluded.capabilities,status=excluded.status,
    version=excluded.version,sort_order=excluded.sort_order,updated_by=v_uid,updated_at=now();
  return v_id;
end;
$function$;

create or replace function public.get_my_hoviyat_mini_app_context(p_session_id uuid)
returns jsonb language plpgsql security definer
set search_path = public,auth,pg_catalog
as $function$
declare v_uid uuid:=auth.uid(); v_session public.hoviyat_mini_app_sessions%rowtype;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_session from public.hoviyat_mini_app_sessions s
  where s.id=p_session_id and s.user_id=v_uid and s.revoked_at is null and s.expires_at>now() for update;
  if not found then raise exception 'Mini App session expired or revoked' using errcode='42501'; end if;
  if not exists(select 1 from public.hoviyat_mini_apps a where a.id=v_session.app_id and a.status='published') then
    raise exception 'Mini App is not published' using errcode='P0002';
  end if;
  update public.hoviyat_mini_app_sessions set last_used_at=now() where id=p_session_id;
  insert into public.hoviyat_mini_app_events(app_id,user_id,session_id,event_type,event_data)
  values(v_session.app_id,v_uid,p_session_id,'api_call',jsonb_build_object('method','context.get'));
  return public.hoviyat_mini_app_context(p_session_id,v_uid);
end;
$function$;

create or replace function public.hoviyat_mini_app_request(p_session_id uuid,p_method text,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer
set search_path = public,auth,pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid(); v_session public.hoviyat_mini_app_sessions%rowtype;
  v_result jsonb; v_key text; v_count integer; v_operation uuid:=coalesce(nullif(p_payload->>'operation_id','')::uuid,gen_random_uuid());
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_method is null or char_length(p_method)>80 or p_payload is null or octet_length(p_payload::text)>20000 then
    raise exception 'Invalid Mini App request' using errcode='22023';
  end if;
  select * into v_session from public.hoviyat_mini_app_sessions s
  where s.id=p_session_id and s.user_id=v_uid and s.revoked_at is null and s.expires_at>now() for update;
  if not found then raise exception 'Mini App session expired or revoked' using errcode='42501'; end if;
  if not exists(select 1 from public.hoviyat_mini_apps a where a.id=v_session.app_id and a.status='published') then
    raise exception 'Mini App is not available' using errcode='P0002';
  end if;
  case p_method
    when 'profile.get' then
      if not ('profile.read'=any(v_session.capabilities)) then raise exception 'Mini App profile.read scope required' using errcode='42501'; end if;
      v_result:=public.hoviyat_mini_app_context(p_session_id,v_uid)->'user';
    when 'economy.get' then
      if not ('economy.read'=any(v_session.capabilities)) then raise exception 'Mini App economy.read scope required' using errcode='42501'; end if;
      v_result:=public.hoviyat_mini_app_context(p_session_id,v_uid)->'economy';
    when 'wallet.get' then
      if not ('economy.read'=any(v_session.capabilities)) then raise exception 'Mini App economy.read scope required' using errcode='42501'; end if;
      select jsonb_build_object('stars_balance',coalesce(w.balance,0)) into v_result from public.hoviyat_star_wallets w where w.user_id=v_uid;
      if v_result is null then v_result:=jsonb_build_object('stars_balance',0); end if;
    when 'storage.get' then
      if not ('storage.read'=any(v_session.capabilities)) then raise exception 'Mini App storage.read scope required' using errcode='42501'; end if;
      v_key:=coalesce(p_payload->>'key','');
      if v_key !~ '^[a-zA-Z0-9._:-]{1,100}$' then raise exception 'Invalid Mini App storage key' using errcode='22023'; end if;
      v_result:=public.hoviyat_mini_app_storage_get(p_session_id,v_session.app_id,v_uid,v_key);
    when 'storage.set' then
      if not ('storage.write'=any(v_session.capabilities)) then raise exception 'Mini App storage.write scope required' using errcode='42501'; end if;
      v_key:=coalesce(p_payload->>'key','');
      if v_key !~ '^[a-zA-Z0-9._:-]{1,100}$' then raise exception 'Invalid Mini App storage key' using errcode='22023'; end if;
      perform public.hoviyat_mini_app_storage_set(p_session_id,v_session.app_id,v_uid,v_key,p_payload->'value');
      v_result:=jsonb_build_object('saved',true);
    when 'premium.buy' then
      if not ('premium.request'=any(v_session.capabilities)) then raise exception 'Mini App premium.request scope required' using errcode='42501'; end if;
      v_result:=public.buy_hoviyat_premium(coalesce(p_payload->>'plan_key',''),v_operation);
    when 'gift.send' then
      if not ('gift.send'=any(v_session.capabilities)) then raise exception 'Mini App gift.send scope required' using errcode='42501'; end if;
      v_result:=public.send_hoviyat_gift(nullif(p_payload->>'recipient_id','')::uuid,coalesce(p_payload->>'gift_key',''),
        left(btrim(coalesce(p_payload->>'note','')),240),v_operation);
    when 'notification.send' then
      if not ('notifications.send'=any(v_session.capabilities)) then raise exception 'Mini App notifications.send scope required' using errcode='42501'; end if;
      select count(*) into v_count from public.hoviyat_mini_app_events e
      where e.app_id=v_session.app_id and e.user_id=v_uid and e.event_type='api_call'
        and e.event_data->>'method'='notification.send' and e.created_at>now()-interval '10 minutes';
      if v_count>=5 then raise exception 'MINI_APP_NOTIFICATION_RATE_LIMITED' using errcode='54000'; end if;
      insert into public.notifications(user_id,actor_id,type,metadata)
      values(v_uid,v_uid,'system',jsonb_build_object('title',left(btrim(coalesce(p_payload->>'title','پیام از مینی‌اپ هویت')),80),
        'body',left(btrim(coalesce(p_payload->>'body','')),240),'mini_app_id',v_session.app_id,'brand','HOVIYAT'));
      v_result:=jsonb_build_object('sent',true);
    when 'theme.apply' then
      if not ('theme.apply'=any(v_session.capabilities)) then raise exception 'Mini App theme.apply scope required' using errcode='42501'; end if;
      if coalesce(p_payload->>'theme','') not in ('system','light','dark') then raise exception 'Unsupported HOVIYAT theme' using errcode='22023'; end if;
      insert into public.hoviyat_app_preferences(uid,theme) values(v_uid,p_payload->>'theme')
      on conflict(uid) do update set theme=excluded.theme,updated_at=now();
      v_result:=jsonb_build_object('applied',true,'theme',p_payload->>'theme');
    else raise exception 'MINI_APP_METHOD_NOT_SUPPORTED' using errcode='22023';
  end case;
  update public.hoviyat_mini_app_sessions set last_used_at=now() where id=p_session_id;
  insert into public.hoviyat_mini_app_events(app_id,user_id,session_id,event_type,event_data)
  values(v_session.app_id,v_uid,p_session_id,'api_call',jsonb_build_object('method',p_method));
  return coalesce(v_result,'{}'::jsonb);
end;
$function$;

create or replace function public.hoviyat_mini_app_request_premium(p_session_id uuid,p_plan_key text)
returns uuid language plpgsql security definer
set search_path = public,auth,pg_catalog
as $function$
declare v_uid uuid:=auth.uid(); v_session public.hoviyat_mini_app_sessions%rowtype; v_operation uuid:=gen_random_uuid(); v_order uuid;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_session from public.hoviyat_mini_app_sessions s where s.id=p_session_id and s.user_id=v_uid
    and s.revoked_at is null and s.expires_at>now() and 'premium.request'=any(s.capabilities) for update;
  if not found then raise exception 'Mini App Premium capability denied' using errcode='42501'; end if;
  if not exists(select 1 from public.hoviyat_mini_apps a where a.id=v_session.app_id and a.status='published') then
    raise exception 'Mini App not published' using errcode='P0002';
  end if;
  perform public.buy_hoviyat_premium(p_plan_key,v_operation);
  select o.id into v_order from public.hoviyat_premium_orders o where o.operation_id=v_operation;
  return v_order;
end;
$function$;

create or replace function public.revoke_hoviyat_mini_app_session(p_session_id uuid)
returns boolean language plpgsql security definer
set search_path = public,auth,pg_catalog
as $function$
declare v_uid uuid:=auth.uid(); v_app uuid;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  update public.hoviyat_mini_app_sessions s set revoked_at=coalesce(s.revoked_at,now())
   where s.id=p_session_id and s.user_id=v_uid and s.revoked_at is null returning app_id into v_app;
  if v_app is null then return false; end if;
  insert into public.hoviyat_mini_app_events(app_id,user_id,session_id,event_type,event_data)
  values(v_app,v_uid,p_session_id,'close','{}'::jsonb);
  return true;
end;
$function$;

create or replace function public.launch_hoviyat_mini_app(p_app_id uuid,p_token text)
returns jsonb language plpgsql security definer
set search_path = public,auth,pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid(); v_app public.hoviyat_mini_apps%rowtype; v_hash text;
  v_session uuid; v_expiry timestamptz:=now()+interval '15 minutes'; v_count integer;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_token is null or length(p_token)<40 or length(p_token)>160 or p_token !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'Invalid Mini App session token' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text||':mini-app-launch',0));
  select count(*) into v_count from public.hoviyat_mini_app_sessions s
    where s.user_id=v_uid and s.created_at>now()-interval '5 minutes';
  if v_count>=30 then raise exception 'MINI_APP_RATE_LIMITED' using errcode='54000'; end if;
  select * into v_app from public.hoviyat_mini_apps where id=p_app_id and status='published';
  if not found then raise exception 'Mini App not found' using errcode='P0002'; end if;
  insert into public.hoviyat_mini_app_installs(user_id,app_id) values(v_uid,p_app_id)
    on conflict(user_id,app_id) do update set last_opened_at=now();
  v_hash:=encode(extensions.digest(p_token,'sha256'),'hex');
  insert into public.hoviyat_mini_app_sessions(app_id,user_id,token_hash,capabilities,expires_at)
  values(v_app.id,v_uid,v_hash,v_app.capabilities,v_expiry) returning id into v_session;
  insert into public.hoviyat_mini_app_events(app_id,user_id,session_id,event_type,event_data)
  values(v_app.id,v_uid,v_session,'launch',jsonb_build_object('version',v_app.version));
  return jsonb_build_object('session_id',v_session,'session_token',p_token,'expires_at',v_expiry,
    'launch_url',v_app.launch_url,'origin',v_app.origin,'slug',v_app.slug,'title',v_app.title,'capabilities',v_app.capabilities);
end;
$function$;

revoke all on function public.get_my_hoviyat_mini_app_context(uuid) from public,anon,service_role;
revoke all on function public.hoviyat_mini_app_request(uuid,text,jsonb) from public,anon,service_role;
revoke all on function public.hoviyat_mini_app_request_premium(uuid,text) from public,anon,service_role;
revoke all on function public.revoke_hoviyat_mini_app_session(uuid) from public,anon,service_role;
grant execute on function public.get_my_hoviyat_mini_app_context(uuid) to authenticated;
grant execute on function public.hoviyat_mini_app_request(uuid,text,jsonb) to authenticated;
grant execute on function public.hoviyat_mini_app_request_premium(uuid,text) to authenticated;
grant execute on function public.revoke_hoviyat_mini_app_session(uuid) to authenticated;
revoke all on function public.launch_hoviyat_mini_app(uuid,text) from public,anon;
grant execute on function public.launch_hoviyat_mini_app(uuid,text) to authenticated;
