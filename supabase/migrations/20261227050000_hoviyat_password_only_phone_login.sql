create table if not exists private.hoviyat_auth_signup_attempts (
  id bigint generated always as identity primary key,
  phone_hash text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists hoviyat_auth_signup_phone_time_idx
  on private.hoviyat_auth_signup_attempts(phone_hash,created_at desc);
create index if not exists hoviyat_auth_signup_ip_time_idx
  on private.hoviyat_auth_signup_attempts(ip_hash,created_at desc);
alter table private.hoviyat_auth_signup_attempts enable row level security;
revoke all on private.hoviyat_auth_signup_attempts from public,anon,authenticated;

create or replace function public.hoviyat_check_auth_signup_rate(
  p_phone_hash text,
  p_ip_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare
  v_role text:=auth.jwt()->>'role';
  v_phone_count integer;
  v_ip_count integer;
begin
  if v_role is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_phone_hash !~ '^[0-9a-f]{64}$' or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid rate-limit key' using errcode='22023';
  end if;

  delete from private.hoviyat_auth_signup_attempts
   where created_at < now() - interval '48 hours';

  perform pg_advisory_xact_lock(hashtextextended(p_ip_hash,0));
  select count(*) into v_phone_count
    from private.hoviyat_auth_signup_attempts
   where phone_hash=p_phone_hash and created_at > now()-interval '24 hours';
  select count(*) into v_ip_count
    from private.hoviyat_auth_signup_attempts
   where ip_hash=p_ip_hash and created_at > now()-interval '1 hour';

  if v_phone_count>=3 or v_ip_count>=10 then
    return false;
  end if;

  insert into private.hoviyat_auth_signup_attempts(phone_hash,ip_hash)
  values(p_phone_hash,p_ip_hash);
  return true;
end;
$function$;

create or replace function public.service_bind_hoviyat_phone_login_identifier(
  p_user_id uuid,
  p_phone_e164 text
)
returns jsonb
language plpgsql
security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare
  v_role text:=auth.jwt()->>'role';
  v_existing private.hoviyat_user_phones%rowtype;
begin
  if v_role is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_user_id is null or p_phone_e164 !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'Invalid HOVIYAT login identity' using errcode='22023';
  end if;
  if not exists(select 1 from auth.users u where u.id=p_user_id) then
    raise exception 'Auth user not found' using errcode='P0002';
  end if;

  select * into v_existing
    from private.hoviyat_user_phones
   where user_id=p_user_id
   for update;

  if found and v_existing.verified_at is not null and v_existing.phone_e164<>p_phone_e164 then
    raise exception 'A verified phone identity cannot be replaced without verification' using errcode='42501';
  end if;

  insert into private.hoviyat_user_phones(user_id,phone_e164,verified_at,discoverable,updated_at)
  values(p_user_id,p_phone_e164,null,false,now())
  on conflict(user_id) do update
    set phone_e164=excluded.phone_e164,
        verified_at=case
          when private.hoviyat_user_phones.phone_e164=excluded.phone_e164
            then private.hoviyat_user_phones.verified_at
          else null
        end,
        discoverable=false,
        updated_at=now();

  return jsonb_build_object('bound',true,'phone_verified',false);
end;
$function$;

create or replace function public.get_my_phone_login_identifier()
returns table(phone text,phone_verified boolean,phone_discoverable boolean)
language plpgsql
stable
security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  return query
  select ph.phone_e164,
    (ph.verified_at is not null and u.phone_confirmed_at is not null and u.phone=ph.phone_e164),
    (ph.discoverable and ph.verified_at is not null)
  from private.hoviyat_user_phones ph
  join auth.users u on u.id=ph.user_id
  where ph.user_id=v_uid;
end;
$function$;

create or replace function public.sync_hoviyat_device_session(
  p_device_id text,
  p_device_label text default 'هویت برای Android/Web',
  p_platform text default 'unknown',
  p_system_version text default '',
  p_app_version text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare
  v_uid uuid := auth.uid();
  v_auth_session_id uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not exists(select 1 from private.hoviyat_user_phones ph where ph.user_id=v_uid) then
    raise exception 'HOVIYAT phone login identifier is missing' using errcode='42501';
  end if;
  if coalesce(btrim(p_device_id),'')='' or length(p_device_id)>128 then
    raise exception 'Invalid device id' using errcode='22023';
  end if;
  if coalesce(auth.jwt()->>'session_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Supabase auth session id is missing' using errcode='42501';
  end if;
  v_auth_session_id := (auth.jwt()->>'session_id')::uuid;

  insert into public.user_sessions(
    uid,device_id,auth_session_id,device_label,user_agent,platform,system_version,app_version,
    created_at,last_active_at,revoked_at
  )
  values(
    v_uid,left(p_device_id,128),v_auth_session_id,
    left(coalesce(nullif(btrim(p_device_label),''),'هویت'),80),
    left(coalesce(current_setting('request.headers',true)::jsonb->>'user-agent',''),512),
    left(coalesce(p_platform,'unknown'),32),
    left(coalesce(p_system_version,''),64),
    left(coalesce(p_app_version,''),64),
    now(),now(),null
  )
  on conflict(auth_session_id) do update
    set device_id=excluded.device_id,
        device_label=excluded.device_label,
        user_agent=excluded.user_agent,
        platform=excluded.platform,
        system_version=excluded.system_version,
        app_version=excluded.app_version,
        last_active_at=now()
    where public.user_sessions.uid=v_uid
      and public.user_sessions.revoked_at is null
  returning id into v_id;

  if v_id is null then
    raise exception 'This Supabase session has been revoked. Sign in again.' using errcode='42501';
  end if;
  return v_id;
end;
$function$;

revoke all on function public.hoviyat_check_auth_signup_rate(text,text) from public,anon,authenticated;
revoke all on function public.service_bind_hoviyat_phone_login_identifier(uuid,text) from public,anon,authenticated;
revoke all on function public.get_my_phone_login_identifier() from public,anon;
grant execute on function public.hoviyat_check_auth_signup_rate(text,text) to service_role;
grant execute on function public.service_bind_hoviyat_phone_login_identifier(uuid,text) to service_role;
grant execute on function public.get_my_phone_login_identifier() to authenticated;
