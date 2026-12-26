-- Server-side bootstrap for users who must not see an authentication screen.
-- This creates a normal Supabase auth user with a server-generated internal email
-- and random password. The client receives only a standard session. The account
-- remains device-scoped and is not recoverable after local session data is lost.

create table if not exists private.hoviyat_device_bootstrap_limits (
  fingerprint_hash text primary key check (fingerprint_hash ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  updated_at timestamptz not null default now()
);

alter table private.hoviyat_device_bootstrap_limits enable row level security;
revoke all on private.hoviyat_device_bootstrap_limits from public, anon, authenticated;
grant all on private.hoviyat_device_bootstrap_limits to service_role;
grant usage on schema private to service_role;

create or replace function public.hoviyat_device_bootstrap_allow(
  p_fingerprint_hash text,
  p_limit integer default 5
)
returns boolean
language plpgsql
security definer
set search_path to 'public','private','pg_catalog'
as $function$
declare
  v_attempts integer;
  v_limit integer := least(greatest(coalesce(p_limit,5),1),20);
begin
  if coalesce(p_fingerprint_hash,'') !~ '^[a-f0-9]{64}$' then
    return false;
  end if;

  insert into private.hoviyat_device_bootstrap_limits(
    fingerprint_hash,window_started_at,attempts,updated_at
  )
  values(p_fingerprint_hash,now(),1,now())
  on conflict(fingerprint_hash) do update
    set window_started_at=case
          when private.hoviyat_device_bootstrap_limits.window_started_at < now()-interval '1 hour' then now()
          else private.hoviyat_device_bootstrap_limits.window_started_at
        end,
        attempts=case
          when private.hoviyat_device_bootstrap_limits.window_started_at < now()-interval '1 hour' then 1
          else private.hoviyat_device_bootstrap_limits.attempts+1
        end,
        updated_at=now()
  returning attempts into v_attempts;

  return v_attempts <= v_limit;
end;
$function$;

revoke all on function public.hoviyat_device_bootstrap_allow(text,integer) from public,anon,authenticated;
grant execute on function public.hoviyat_device_bootstrap_allow(text,integer) to service_role;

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
set search_path to 'public','private','auth','pg_catalog'
as $function$
declare
  v_uid uuid := auth.uid();
  v_auth_session_id uuid;
  v_allowed boolean;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select (
    coalesce(u.is_anonymous,false)
    or coalesce(u.raw_app_meta_data->>'hoviyat_identity_mode','')='device'
    or (u.phone_confirmed_at is not null and coalesce(u.phone,'')<>'')
    or exists(
      select 1
      from private.hoviyat_user_phones ph
      where ph.user_id=u.id
        and ph.verified_at is null
        and u.email='p'||encode(extensions.digest('HOVIYAT_PHONE_LOGIN_V1:'||ph.phone_e164,'sha256'),'hex')||'@login.hoviyat.invalid'
    )
  )
  into v_allowed
  from auth.users u
  where u.id=v_uid;

  if not coalesce(v_allowed,false) then
    raise exception 'HOVIYAT_ACCOUNT_IDENTIFIER_REQUIRED' using errcode='42501';
  end if;

  if coalesce(btrim(p_device_id),'')='' or length(p_device_id)>128 then
    raise exception 'Invalid device id' using errcode='22023';
  end if;

  if coalesce(auth.jwt()->>'session_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Supabase auth session id is missing' using errcode='42501';
  end if;

  v_auth_session_id := (auth.jwt()->>'session_id')::uuid;

  insert into public.user_sessions(
    uid,device_id,auth_session_id,device_label,user_agent,platform,
    system_version,app_version,created_at,last_active_at,revoked_at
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

revoke all on function public.sync_hoviyat_device_session(text,text,text,text,text) from public,anon;
grant execute on function public.sync_hoviyat_device_session(text,text,text,text,text) to authenticated;
