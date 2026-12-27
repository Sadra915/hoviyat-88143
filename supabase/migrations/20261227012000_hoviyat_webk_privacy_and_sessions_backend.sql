alter table public.hoviyat_privacy_preferences
  add column if not exists privacy_rules jsonb not null default '{}'::jsonb,
  add column if not exists global_privacy_settings jsonb not null default
    '{"_":"globalPrivacySettings","pFlags":{},"noncontact_peers_paid_stars":0}'::jsonb,
  add column if not exists default_auto_delete_period integer not null default 0,
  add column if not exists auto_delete_by_peer jsonb not null default '{}'::jsonb,
  add column if not exists content_settings jsonb not null default
    '{"_":"account.contentSettings","pFlags":{}}'::jsonb,
  add column if not exists phone_visibility text not null default 'nobody',
  add column if not exists chat_invite_permission text not null default 'contacts',
  add column if not exists forward_permission text not null default 'everyone';

alter table public.hoviyat_privacy_preferences
  drop constraint if exists hoviyat_privacy_auto_delete_default_check;
alter table public.hoviyat_privacy_preferences
  add constraint hoviyat_privacy_auto_delete_default_check
  check (default_auto_delete_period between 0 and 31536000);

alter table public.hoviyat_privacy_preferences
  drop constraint if exists hoviyat_privacy_phone_visibility_check;
alter table public.hoviyat_privacy_preferences
  add constraint hoviyat_privacy_phone_visibility_check
  check (phone_visibility in ('everyone','contacts','nobody'));

alter table public.hoviyat_privacy_preferences
  drop constraint if exists hoviyat_privacy_chat_invite_check;
alter table public.hoviyat_privacy_preferences
  add constraint hoviyat_privacy_chat_invite_check
  check (chat_invite_permission in ('everyone','contacts','nobody'));

alter table public.hoviyat_privacy_preferences
  drop constraint if exists hoviyat_privacy_forward_check;
alter table public.hoviyat_privacy_preferences
  add constraint hoviyat_privacy_forward_check
  check (forward_permission in ('everyone','contacts','nobody'));

alter table public.user_sessions
  add column if not exists auth_session_id uuid,
  add column if not exists platform text not null default 'unknown',
  add column if not exists system_version text not null default '',
  add column if not exists app_version text not null default '',
  add column if not exists call_requests_disabled boolean not null default false,
  add column if not exists encrypted_requests_disabled boolean not null default false,
  add column if not exists confirmed boolean not null default true;

create unique index if not exists user_sessions_auth_session_id_uidx
  on public.user_sessions(auth_session_id)
  where auth_session_id is not null;

alter table public.security_settings
  add column if not exists authorization_ttl_days integer not null default 0,
  add column if not exists account_ttl_days integer not null default 0;

alter table public.security_settings
  drop constraint if exists security_settings_authorization_ttl_check;
alter table public.security_settings
  add constraint security_settings_authorization_ttl_check
  check (authorization_ttl_days between 0 and 365);

alter table public.security_settings
  drop constraint if exists security_settings_account_ttl_check;
alter table public.security_settings
  add constraint security_settings_account_ttl_check
  check (account_ttl_days between 0 and 3650);

create or replace function private.hoviyat_auth_session_allowed(p_uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, private, auth, pg_catalog
as $function$
declare
  v_session_text text;
  v_session_id uuid;
  v_revoked_at timestamptz;
  v_last_active_at timestamptz;
  v_ttl integer := 0;
begin
  if p_uid is null then
    return false;
  end if;

  -- Enforce only the caller's own JWT session. Service-role maintenance remains independent.
  if auth.uid() is distinct from p_uid then
    return true;
  end if;

  v_session_text := auth.jwt()->>'session_id';
  if v_session_text is null or v_session_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return true;
  end if;
  v_session_id := v_session_text::uuid;

  select s.revoked_at,s.last_active_at
    into v_revoked_at,v_last_active_at
  from public.user_sessions s
  where s.uid=p_uid and s.auth_session_id=v_session_id
  limit 1;

  -- Existing legacy sessions remain usable until they register a device session.
  if not found then
    return true;
  end if;
  if v_revoked_at is not null then
    return false;
  end if;

  select coalesce(ss.authorization_ttl_days,0) into v_ttl
  from public.security_settings ss where ss.uid=p_uid;
  if v_ttl > 0 and v_last_active_at < now() - make_interval(days => v_ttl) then
    return false;
  end if;
  return true;
end;
$function$;

create or replace function private.user_action_allowed(p_uid uuid,p_action text)
returns boolean
language sql
stable
security definer
set search_path = public, private, auth, pg_catalog
as $function$
  select case
    when p_uid is null then false
    when p_uid=auth.uid() and not private.hoviyat_auth_session_allowed(p_uid) then false
    when exists (
      select 1 from public.profiles p
      where p.id=p_uid and p.suspended_until is not null and p.suspended_until>now()
    ) then false
    else coalesce((
      select (ur.restrictions->>p_action)::boolean
      from public.user_restrictions ur
      where ur.user_id=p_uid and (ur.expires_at is null or ur.expires_at>now())
      limit 1
    ),true)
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
set search_path = public, private, auth, pg_catalog
as $function$
declare
  v_uid uuid := auth.uid();
  v_auth_session_id uuid;
  v_phone_verified boolean;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  select (u.phone_confirmed_at is not null and coalesce(u.phone,'')<>'')
    into v_phone_verified from auth.users u where u.id=v_uid;
  if not coalesce(v_phone_verified,false) then
    raise exception 'Verified phone required' using errcode='42501';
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

create or replace function public.get_my_hoviyat_device_sessions()
returns table(
  id uuid,
  auth_session_id uuid,
  device_id text,
  device_label text,
  user_agent text,
  platform text,
  system_version text,
  app_version text,
  created_at timestamptz,
  last_active_at timestamptz,
  revoked_at timestamptz,
  call_requests_disabled boolean,
  encrypted_requests_disabled boolean,
  confirmed boolean,
  is_current boolean
)
language sql
stable
security definer
set search_path = public, auth, pg_catalog
as $function$
  select s.id,s.auth_session_id,s.device_id,s.device_label,s.user_agent,s.platform,s.system_version,s.app_version,
    s.created_at,s.last_active_at,s.revoked_at,s.call_requests_disabled,s.encrypted_requests_disabled,s.confirmed,
    s.auth_session_id=(auth.jwt()->>'session_id')::uuid
  from public.user_sessions s
  where s.uid=auth.uid()
  order by s.last_active_at desc;
$function$;

create or replace function public.get_my_hoviyat_device_session_status()
returns table(active boolean, last_active_at timestamptz)
language sql
stable
security definer
set search_path = public, auth, pg_catalog
as $function$
  select
    (s.revoked_at is null and (
      coalesce((select ss.authorization_ttl_days from public.security_settings ss where ss.uid=s.uid),0)=0
      or s.last_active_at >= now() - make_interval(days => (select ss.authorization_ttl_days from public.security_settings ss where ss.uid=s.uid))
    )),
    s.last_active_at
  from public.user_sessions s
  where s.uid=auth.uid()
    and s.auth_session_id=(auth.jwt()->>'session_id')::uuid
  limit 1;
$function$;

create or replace function public.revoke_hoviyat_device_session(p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  update public.user_sessions
    set revoked_at=coalesce(revoked_at,now())
    where id=p_session_id and uid=v_uid;
  return found;
end;
$function$;

create or replace function public.revoke_other_hoviyat_device_sessions()
returns integer
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $function$
declare
  v_uid uuid := auth.uid();
  v_current_session_id uuid := (auth.jwt()->>'session_id')::uuid;
  v_count integer;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  update public.user_sessions
    set revoked_at=coalesce(revoked_at,now())
    where uid=v_uid
      and auth_session_id is distinct from v_current_session_id
      and revoked_at is null;
  get diagnostics v_count=row_count;
  return v_count;
end;
$function$;

create or replace function public.change_hoviyat_device_session_settings(
  p_session_id uuid,
  p_call_requests_disabled boolean default null,
  p_encrypted_requests_disabled boolean default null,
  p_confirmed boolean default null
)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  update public.user_sessions
    set call_requests_disabled=coalesce(p_call_requests_disabled,call_requests_disabled),
        encrypted_requests_disabled=coalesce(p_encrypted_requests_disabled,encrypted_requests_disabled),
        confirmed=coalesce(p_confirmed,confirmed)
    where id=p_session_id and uid=v_uid and revoked_at is null;
  return found;
end;
$function$;

create or replace function public.get_hoviyat_device_session_preferences()
returns table(authorization_ttl_days integer,account_ttl_days integer)
language sql
stable
security definer
set search_path = public, auth, pg_catalog
as $function$
  select coalesce(s.authorization_ttl_days,0),coalesce(s.account_ttl_days,0)
  from public.security_settings s where s.uid=auth.uid()
  union all
  select 0,0 where not exists(select 1 from public.security_settings s where s.uid=auth.uid())
  limit 1;
$function$;

create or replace function public.set_hoviyat_authorization_ttl(p_days integer)
returns integer
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_days is null or p_days not between 0 and 365 then
    raise exception 'Authorization TTL must be between 0 and 365 days' using errcode='22023';
  end if;
  insert into public.security_settings(uid,authorization_ttl_days)
  values(v_uid,p_days)
  on conflict(uid) do update set authorization_ttl_days=excluded.authorization_ttl_days,updated_at=now();
  return p_days;
end;
$function$;

create or replace function public.set_hoviyat_default_account_ttl(p_days integer)
returns integer
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_days is null or p_days <> 0 then
    raise exception 'Automatic account deletion is not enabled for HOVIYAT. Choose Never.' using errcode='0A000';
  end if;
  insert into public.security_settings(uid,account_ttl_days)
  values(v_uid,0)
  on conflict(uid) do update set account_ttl_days=0,updated_at=now();
  return 0;
end;
$function$;

revoke all on function private.hoviyat_auth_session_allowed(uuid) from public,anon,authenticated;
revoke all on function private.user_action_allowed(uuid,text) from public,anon;
revoke all on function public.sync_hoviyat_device_session(text,text,text,text,text) from public,anon;
revoke all on function public.get_my_hoviyat_device_sessions() from public,anon;
revoke all on function public.get_my_hoviyat_device_session_status() from public,anon;
revoke all on function public.revoke_hoviyat_device_session(uuid) from public,anon;
revoke all on function public.revoke_other_hoviyat_device_sessions() from public,anon;
revoke all on function public.change_hoviyat_device_session_settings(uuid,boolean,boolean,boolean) from public,anon;
revoke all on function public.get_hoviyat_device_session_preferences() from public,anon;
revoke all on function public.set_hoviyat_authorization_ttl(integer) from public,anon;
revoke all on function public.set_hoviyat_default_account_ttl(integer) from public,anon;

grant execute on function public.sync_hoviyat_device_session(text,text,text,text,text) to authenticated;
grant execute on function public.get_my_hoviyat_device_sessions() to authenticated;
grant execute on function public.get_my_hoviyat_device_session_status() to authenticated;
grant execute on function public.revoke_hoviyat_device_session(uuid) to authenticated;
grant execute on function public.revoke_other_hoviyat_device_sessions() to authenticated;
grant execute on function public.change_hoviyat_device_session_settings(uuid,boolean,boolean,boolean) to authenticated;
grant execute on function public.get_hoviyat_device_session_preferences() to authenticated;
grant execute on function public.set_hoviyat_authorization_ttl(integer) to authenticated;
grant execute on function public.set_hoviyat_default_account_ttl(integer) to authenticated;
