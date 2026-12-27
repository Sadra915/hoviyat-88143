create table if not exists private.hoviyat_phone_auth_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone_e164 text not null unique check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email_alias text not null unique,
  created_at timestamptz not null default now()
);
alter table private.hoviyat_phone_auth_accounts enable row level security;
revoke all on private.hoviyat_phone_auth_accounts from public,anon,authenticated;

create or replace function public.register_hoviyat_password_phone_account(p_user_id uuid,p_phone_e164 text,p_email_alias text)
returns boolean
language plpgsql security definer
set search_path=public,private,auth,pg_catalog
as $function$
declare v_user auth.users%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  if p_user_id is null or p_phone_e164 !~ '^\+[1-9][0-9]{7,14}$'
    or p_email_alias !~ '^[0-9a-f]{64}@accounts\.hoviyat\.invalid$' then
    raise exception 'Invalid HOVIYAT phone account mapping' using errcode='22023';
  end if;
  select * into v_user from auth.users where id=p_user_id;
  if not found or v_user.email<>p_email_alias or v_user.email_confirmed_at is null
    or coalesce(v_user.app_metadata->>'hoviyat_phone_login','false')<>'true' then
    raise exception 'Auth account metadata mismatch' using errcode='42501';
  end if;
  insert into private.hoviyat_phone_auth_accounts(user_id,phone_e164,email_alias)
  values(p_user_id,p_phone_e164,p_email_alias);
  insert into private.hoviyat_user_phones(user_id,phone_e164,verified_at,discoverable)
  values(p_user_id,p_phone_e164,null,false)
  on conflict(user_id) do update set phone_e164=excluded.phone_e164,verified_at=null,discoverable=false,updated_at=now();
  return true;
end;
$function$;
revoke all on function public.register_hoviyat_password_phone_account(uuid,text,text) from public,anon,authenticated;
grant execute on function public.register_hoviyat_password_phone_account(uuid,text,text) to service_role;

create or replace function public.is_my_hoviyat_password_phone_account()
returns boolean language sql stable security definer
set search_path=public,private,auth,pg_catalog
as $function$
  select exists(
    select 1 from private.hoviyat_phone_auth_accounts a
    join auth.users u on u.id=a.user_id
    where a.user_id=auth.uid()
      and u.email=a.email_alias
      and coalesce(u.app_metadata->>'hoviyat_phone_login','false')='true'
  );
$function$;
revoke all on function public.is_my_hoviyat_password_phone_account() from public,anon;
grant execute on function public.is_my_hoviyat_password_phone_account() to authenticated;

create or replace function public.sync_profile_phone_from_auth()
returns trigger language plpgsql security definer
set search_path=public,private,pg_catalog
as $function$
declare
  phone_number text:=coalesce(nullif(btrim(new.phone),''),'');
  phone_changed boolean;
begin
  phone_changed:=tg_op='INSERT' or new.phone is distinct from old.phone;
  if phone_number='' then
    if not exists(select 1 from private.hoviyat_phone_auth_accounts a where a.user_id=new.id) then
      delete from private.hoviyat_user_phones where user_id=new.id;
    end if;
    return new;
  end if;
  if phone_number !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'Phone number must be in E.164 format' using errcode='22023';
  end if;
  insert into private.hoviyat_user_phones(user_id,phone_e164,verified_at,discoverable)
  values(new.id,phone_number,new.phone_confirmed_at,false)
  on conflict(user_id) do update
    set phone_e164=excluded.phone_e164,
        verified_at=excluded.verified_at,
        discoverable=case when phone_changed or excluded.verified_at is null then false
          else private.hoviyat_user_phones.discoverable end,
        updated_at=now();
  return new;
end;
$function$;

drop trigger if exists on_auth_user_phone_verified on auth.users;
create trigger on_auth_user_phone_verified
after insert or update of phone,phone_confirmed_at on auth.users
for each row execute function public.sync_profile_phone_from_auth();

create or replace function public.sync_hoviyat_device_session(
  p_device_id text,
  p_device_label text default 'هویت برای Android/Web',
  p_platform text default 'unknown',
  p_system_version text default '',
  p_app_version text default ''
)
returns uuid language plpgsql security definer
set search_path=public,private,auth,pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid(); v_auth_session_id uuid; v_allowed boolean; v_id uuid;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select (
    (u.phone_confirmed_at is not null and coalesce(u.phone,'')<>'')
    or (
      coalesce(u.app_metadata->>'hoviyat_phone_login','false')='true'
      and exists(select 1 from private.hoviyat_phone_auth_accounts a where a.user_id=u.id and a.email_alias=u.email)
    )
  ) into v_allowed from auth.users u where u.id=v_uid;
  if not coalesce(v_allowed,false) then raise exception 'HOVIYAT_ACCOUNT_IDENTIFIER_REQUIRED' using errcode='42501'; end if;
  if coalesce(btrim(p_device_id),'')='' or length(p_device_id)>128 then raise exception 'Invalid device id' using errcode='22023'; end if;
  if coalesce(auth.jwt()->>'session_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Supabase auth session id is missing' using errcode='42501';
  end if;
  v_auth_session_id:=(auth.jwt()->>'session_id')::uuid;
  insert into public.user_sessions(uid,device_id,auth_session_id,device_label,user_agent,platform,system_version,app_version,created_at,last_active_at,revoked_at)
  values(
    v_uid,left(p_device_id,128),v_auth_session_id,
    left(coalesce(nullif(btrim(p_device_label),''),'هویت'),80),
    left(coalesce(current_setting('request.headers',true)::jsonb->>'user-agent',''),512),
    left(coalesce(p_platform,'unknown'),32),left(coalesce(p_system_version,''),64),left(coalesce(p_app_version,''),64),
    now(),now(),null
  )
  on conflict(auth_session_id) do update
    set device_id=excluded.device_id,device_label=excluded.device_label,user_agent=excluded.user_agent,
        platform=excluded.platform,system_version=excluded.system_version,app_version=excluded.app_version,last_active_at=now()
    where public.user_sessions.uid=v_uid and public.user_sessions.revoked_at is null
  returning id into v_id;
  if v_id is null then raise exception 'This Supabase session has been revoked. Sign in again.' using errcode='42501'; end if;
  return v_id;
end;
$function$;
