create schema if not exists private;

create table if not exists private.hoviyat_user_phones (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone_e164 text not null unique,
  discoverable boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint hoviyat_user_phones_e164_check
    check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$')
);

alter table private.hoviyat_user_phones enable row level security;
revoke all on private.hoviyat_user_phones from public, anon, authenticated;

insert into private.hoviyat_user_phones(user_id, phone_e164, discoverable)
select p.id, p.phone, coalesce(p.phone_discoverable, false)
from public.profiles p
where coalesce(nullif(btrim(p.phone), ''), '') <> ''
on conflict (user_id) do update
set phone_e164 = excluded.phone_e164,
    discoverable = excluded.discoverable,
    updated_at = now();

drop index if exists public.profiles_phone_e164_unique_idx;
update public.profiles set phone = '' where coalesce(phone,'') <> '';
alter table public.profiles drop column if exists phone_discoverable;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $function$
declare
  base_username text;
  final_username text;
  suffix text;
  phone_number text := coalesce(nullif(btrim(new.phone), ''), '');
  attempt integer := 0;
begin
  base_username := lower(coalesce(
    nullif(trim(new.raw_user_meta_data->>'username'), ''),
    'user_' || replace(left(new.id::text, 8), '-', '')
  ));
  base_username := regexp_replace(base_username, '[^a-z0-9_]', '_', 'g');
  base_username := left(base_username, 20);
  if length(base_username) < 3 then
    base_username := 'user_' || replace(left(new.id::text, 8), '-', '');
  end if;

  final_username := base_username;
  loop
    begin
      insert into public.profiles (id, username, display_name, phone)
      values (
        new.id,
        final_username,
        coalesce(
          nullif(trim(new.raw_user_meta_data->>'display_name'), ''),
          nullif(trim(new.raw_user_meta_data->>'username'), ''),
          final_username
        ),
        ''
      )
      on conflict (id) do nothing;
      exit;
    exception when unique_violation then
      attempt := attempt + 1;
      if attempt > 20 then
        raise exception 'Could not allocate unique username';
      end if;
      suffix := '_' || replace(left(new.id::text, 5), '-', '') || case when attempt > 1 then '_' || attempt::text else '' end;
      final_username := left(base_username, greatest(3, 20 - length(suffix))) || suffix;
    end;
  end loop;

  if phone_number <> '' then
    if phone_number !~ '^\+[1-9][0-9]{7,14}$' then
      raise exception 'Phone number must be in E.164 format' using errcode = '22023';
    end if;
    insert into private.hoviyat_user_phones(user_id, phone_e164)
    values (new.id, phone_number);
  end if;
  return new;
end;
$function$;

create or replace function public.sync_profile_phone_from_auth()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $function$
declare
  phone_number text := coalesce(nullif(btrim(new.phone), ''), '');
begin
  if new.phone is distinct from old.phone then
    if phone_number = '' then
      delete from private.hoviyat_user_phones where user_id = new.id;
    else
      if phone_number !~ '^\+[1-9][0-9]{7,14}$' then
        raise exception 'Phone number must be in E.164 format' using errcode = '22023';
      end if;
      insert into private.hoviyat_user_phones(user_id, phone_e164)
      values (new.id, phone_number)
      on conflict (user_id) do update
        set phone_e164 = excluded.phone_e164,
            updated_at = now();
    end if;
  end if;
  return new;
end;
$function$;

create or replace function public.get_my_phone_discoverability()
returns boolean
language sql
stable
security definer
set search_path = public, private, pg_catalog
as $function$
  select coalesce((
    select p.discoverable
    from private.hoviyat_user_phones p
    where p.user_id = auth.uid()
  ), false);
$function$;

create or replace function public.set_my_phone_discoverability(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'A boolean value is required' using errcode = '22023';
  end if;
  update private.hoviyat_user_phones
    set discoverable = p_enabled,
        updated_at = now()
    where user_id = v_uid;
  if not found then
    if p_enabled then
      raise exception 'No phone number is attached to this account' using errcode = 'P0002';
    end if;
    return false;
  end if;
  return p_enabled;
end;
$function$;

create or replace function public.match_hoviyat_phone_contacts(p_contacts jsonb)
returns table(contact_id uuid, nickname text, username text, display_name text, photo_url text)
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $function$
declare
  v_owner uuid := auth.uid();
  v_requests_hour integer;
  v_requests_day integer;
  v_item jsonb;
  v_phone text;
  v_name text;
  v_match uuid;
begin
  if v_owner is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_contacts is null or jsonb_typeof(p_contacts) <> 'array' then
    raise exception 'Contacts must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_contacts) > 500 then
    raise exception 'A maximum of 500 phone contacts can be synced at once' using errcode = '22023';
  end if;

  delete from public.hoviyat_contact_sync_rate
  where owner_id = v_owner and requested_at < now() - interval '24 hours';
  select count(*) into v_requests_hour
  from public.hoviyat_contact_sync_rate
  where owner_id = v_owner and requested_at > now() - interval '1 hour';
  select count(*) into v_requests_day
  from public.hoviyat_contact_sync_rate
  where owner_id = v_owner and requested_at > now() - interval '24 hours';
  if v_requests_hour >= 6 or v_requests_day >= 20 then
    raise exception 'Contact sync rate limit reached; try again later' using errcode = 'P0001';
  end if;
  insert into public.hoviyat_contact_sync_rate(owner_id) values (v_owner);

  for v_item in select value from jsonb_array_elements(p_contacts)
  loop
    v_phone := coalesce(v_item->>'phone', '');
    v_phone := translate(v_phone,'۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩','01234567890123456789');
    v_phone := regexp_replace(btrim(v_phone), '[[:space:]().-]', '', 'g');
    if left(v_phone, 2) = '00' then
      v_phone := '+' || substr(v_phone, 3);
    end if;
    if v_phone !~ '^\+[1-9][0-9]{7,14}$' then
      continue;
    end if;

    select p.user_id into v_match
    from private.hoviyat_user_phones p
    where p.phone_e164 = v_phone
      and p.user_id <> v_owner
      and p.discoverable = true
    limit 1;

    if v_match is not null then
      v_name := left(btrim(coalesce(v_item->>'name', '')), 80);
      insert into public.hoviyat_contacts(owner_id, contact_id, nickname)
      values (v_owner, v_match, v_name)
      on conflict (owner_id, contact_id) do update
        set nickname = case when excluded.nickname <> '' then excluded.nickname else public.hoviyat_contacts.nickname end,
            updated_at = now();
    end if;
    v_match := null;
  end loop;

  return query
    select c.contact_id, c.nickname, p.username, p.display_name, p.photo_url
    from public.hoviyat_contacts c
    join public.profiles p on p.id = c.contact_id
    where c.owner_id = v_owner
    order by coalesce(nullif(c.nickname, ''), p.display_name, p.username);
end;
$function$;

create or replace function public.admin_search_profiles_by_phone(p_query text)
returns table(
  id uuid,
  username text,
  display_name text,
  phone text,
  verified boolean,
  online boolean,
  suspended_until timestamptz,
  suspension_reason text
)
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $function$
declare
  q text := coalesce(btrim(p_query), '');
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if length(q) < 3 then
    raise exception 'Search query is too short' using errcode = '22023';
  end if;
  return query
    select p.id,p.username,p.display_name,ph.phone_e164,p.verified,p.online,p.suspended_until,p.suspension_reason
    from private.hoviyat_user_phones ph
    join public.profiles p on p.id=ph.user_id
    where ph.phone_e164 ilike '%' || q || '%'
    order by p.created_at desc
    limit 30;
end;
$function$;

revoke all on function public.sync_profile_phone_from_auth() from public, anon, authenticated;
revoke all on function public.get_my_phone_discoverability() from public, anon;
revoke all on function public.set_my_phone_discoverability(boolean) from public, anon;
revoke all on function public.match_hoviyat_phone_contacts(jsonb) from public, anon;
revoke all on function public.admin_search_profiles_by_phone(text) from public, anon;
grant execute on function public.get_my_phone_discoverability() to authenticated;
grant execute on function public.set_my_phone_discoverability(boolean) to authenticated;
grant execute on function public.match_hoviyat_phone_contacts(jsonb) to authenticated;
grant execute on function public.admin_search_profiles_by_phone(text) to authenticated;
