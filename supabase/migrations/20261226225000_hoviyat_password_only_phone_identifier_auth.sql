create table if not exists private.hoviyat_phone_auth_attempts (
  id bigint generated always as identity primary key,
  phone_hash text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  action text not null check (action in ('signup')),
  requested_at timestamptz not null default now()
);
create index if not exists hoviyat_phone_auth_attempts_phone_time_idx
  on private.hoviyat_phone_auth_attempts(phone_hash,requested_at desc);
create index if not exists hoviyat_phone_auth_attempts_ip_time_idx
  on private.hoviyat_phone_auth_attempts(ip_hash,requested_at desc);
alter table private.hoviyat_phone_auth_attempts enable row level security;
revoke all on private.hoviyat_phone_auth_attempts from public,anon,authenticated;

create or replace function public.hoviyat_phone_auth_rate_allow(p_phone_hash text,p_ip_hash text,p_action text default 'signup')
returns boolean
language plpgsql security definer
set search_path=public,private,auth,pg_catalog
as $function$
declare
  v_phone_count integer;
  v_ip_count integer;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_phone_hash !~ '^[0-9a-f]{64}$' or p_ip_hash !~ '^[0-9a-f]{64}$' or p_action<>'signup' then
    raise exception 'Invalid rate-limit key' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_phone_hash,0));
  select count(*) into v_phone_count from private.hoviyat_phone_auth_attempts
   where phone_hash=p_phone_hash and requested_at>now()-interval '10 minutes';
  select count(*) into v_ip_count from private.hoviyat_phone_auth_attempts
   where ip_hash=p_ip_hash and requested_at>now()-interval '10 minutes';
  if v_phone_count>=3 or v_ip_count>=20 then return false; end if;
  insert into private.hoviyat_phone_auth_attempts(phone_hash,ip_hash,action) values(p_phone_hash,p_ip_hash,p_action);
  if random()<0.05 then
    delete from private.hoviyat_phone_auth_attempts where requested_at<now()-interval '30 days';
  end if;
  return true;
end;
$function$;
revoke all on function public.hoviyat_phone_auth_rate_allow(text,text,text) from public,anon,authenticated;
grant execute on function public.hoviyat_phone_auth_rate_allow(text,text,text) to service_role;

create or replace function public.sync_profile_phone_from_auth()
returns trigger
language plpgsql security definer
set search_path=public,private,pg_catalog
as $function$
declare
  phone_number text:=coalesce(
    nullif(btrim(new.phone),''),
    nullif(btrim(new.raw_user_meta_data->>'hoviyat_phone_e164'),''),
    ''
  );
  phone_owned boolean:=new.phone is not null and new.phone_confirmed_at is not null;
  phone_changed boolean;
begin
  phone_changed:=tg_op='INSERT'
    or new.phone is distinct from old.phone
    or new.raw_user_meta_data->>'hoviyat_phone_e164' is distinct from old.raw_user_meta_data->>'hoviyat_phone_e164';

  if phone_number='' then
    delete from private.hoviyat_user_phones where user_id=new.id;
    return new;
  end if;
  if phone_number !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'Phone number must be in E.164 format' using errcode='22023';
  end if;

  insert into private.hoviyat_user_phones(user_id,phone_e164,verified_at,discoverable)
  values(new.id,phone_number,case when phone_owned then new.phone_confirmed_at else null end,false)
  on conflict(user_id) do update
    set phone_e164=excluded.phone_e164,
        verified_at=case
          when phone_owned then excluded.verified_at
          when private.hoviyat_user_phones.phone_e164 is distinct from excluded.phone_e164 then null
          else private.hoviyat_user_phones.verified_at
        end,
        discoverable=case when phone_changed or not phone_owned then false
          else private.hoviyat_user_phones.discoverable end,
        updated_at=now();
  return new;
end;
$function$;

drop trigger if exists on_auth_user_phone_verified on auth.users;
create trigger on_auth_user_phone_verified
after insert or update of phone,phone_confirmed_at,raw_user_meta_data on auth.users
for each row execute function public.sync_profile_phone_from_auth();
