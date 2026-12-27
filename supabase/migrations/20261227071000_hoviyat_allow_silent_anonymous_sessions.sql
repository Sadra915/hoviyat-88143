-- Allow invisible, device-scoped anonymous sessions for users who opt for
-- no SMS, email, password, QR, or manual approval. This only relaxes device
-- session registration; every account still receives a distinct auth.uid(),
-- its own profile, JWT, RLS scope, and session revocation record.
--
-- Anonymous Supabase users are not recoverable after app data is cleared or
-- on another device unless the owner later links a recovery identity.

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
