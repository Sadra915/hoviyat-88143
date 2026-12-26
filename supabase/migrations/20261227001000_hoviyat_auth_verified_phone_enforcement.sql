alter table private.hoviyat_user_phones
  add column if not exists verified_at timestamptz;

create or replace function public.sync_profile_phone_from_auth()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $function$
declare
  phone_number text := coalesce(nullif(btrim(new.phone), ''), '');
  phone_changed boolean;
begin
  phone_changed := tg_op = 'INSERT' or new.phone is distinct from old.phone;

  if phone_number = '' then
    delete from private.hoviyat_user_phones where user_id = new.id;
    return new;
  end if;

  if phone_number !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'Phone number must be in E.164 format' using errcode = '22023';
  end if;

  insert into private.hoviyat_user_phones(user_id, phone_e164, verified_at, discoverable)
  values (
    new.id,
    phone_number,
    new.phone_confirmed_at,
    false
  )
  on conflict (user_id) do update
    set phone_e164 = excluded.phone_e164,
        verified_at = excluded.verified_at,
        discoverable = case
          when phone_changed or excluded.verified_at is null then false
          else private.hoviyat_user_phones.discoverable
        end,
        updated_at = now();

  return new;
end;
$function$;

drop trigger if exists on_auth_user_phone_updated on auth.users;
drop trigger if exists on_auth_user_phone_verified on auth.users;
create trigger on_auth_user_phone_verified
after insert or update of phone, phone_confirmed_at on auth.users
for each row execute function public.sync_profile_phone_from_auth();

create or replace function public.get_my_phone_verification_status()
returns table(phone text, verified boolean, verified_at timestamptz, discoverable boolean)
language sql
stable
security definer
set search_path = public, private, auth, pg_catalog
as $function$
  select
    ph.phone_e164,
    (ph.verified_at is not null and u.phone_confirmed_at is not null and u.phone = ph.phone_e164),
    ph.verified_at,
    ph.discoverable and ph.verified_at is not null
  from private.hoviyat_user_phones ph
  join auth.users u on u.id = ph.user_id
  where ph.user_id = auth.uid();
$function$;

create or replace function public.set_my_phone_discoverability(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = public, private, auth, pg_catalog
as $function$
declare
  v_uid uuid := auth.uid();
  v_verified boolean;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'A boolean value is required' using errcode = '22023';
  end if;

  select
    (ph.verified_at is not null and u.phone_confirmed_at is not null and u.phone = ph.phone_e164)
  into v_verified
  from private.hoviyat_user_phones ph
  join auth.users u on u.id = ph.user_id
  where ph.user_id = v_uid;

  if p_enabled and not coalesce(v_verified, false) then
    raise exception 'A confirmed phone number is required before phone discovery can be enabled' using errcode = '42501';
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
set search_path = public, private, auth, pg_catalog
as $function$
declare
  v_owner uuid := auth.uid();
  v_requests_hour integer;
  v_requests_day integer;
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

  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));

  delete from public.hoviyat_contact_sync_rate
  where owner_id = v_owner and requested_at < now() - interval '24 hours';
  select count(*) into v_requests_hour
  from public.hoviyat_contact_sync_rate
  where owner_id = v_owner and requested_at > now() - interval '1 hour';
  select count(*) into v_requests_day
  from public.hoviyat_contact_sync_rate
  where owner_id = v_owner and requested_at > now() - interval '24 hours';
  if v_requests_hour >= 1 or v_requests_day >= 4 then
    raise exception 'Contact sync rate limit reached; try again later' using errcode = 'P0001';
  end if;
  insert into public.hoviyat_contact_sync_rate(owner_id) values (v_owner);

  with raw_contacts as (
    select
      entry.ordinality,
      left(btrim(coalesce(entry.item->>'name', '')), 80) as contact_name,
      regexp_replace(
        btrim(translate(
          coalesce(entry.item->>'phone', ''),
          '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩',
          '01234567890123456789'
        )),
        '[[:space:]().-]',
        '',
        'g'
      ) as raw_phone
    from jsonb_array_elements(p_contacts) with ordinality as entry(item, ordinality)
  ),
  normalized_contacts as (
    select distinct on (phone_e164)
      phone_e164,
      contact_name
    from (
      select
        case
          when left(raw_phone, 2) = '00' then '+' || substr(raw_phone, 3)
          else raw_phone
        end as phone_e164,
        contact_name,
        ordinality
      from raw_contacts
    ) normalized
    where phone_e164 ~ '^\+[1-9][0-9]{7,14}$'
    order by phone_e164, ordinality
  ),
  matched_contacts as (
    select
      ph.user_id as matched_user_id,
      normalized.contact_name
    from normalized_contacts normalized
    join private.hoviyat_user_phones ph
      on ph.phone_e164 = normalized.phone_e164
     and ph.discoverable = true
     and ph.verified_at is not null
    join auth.users u
      on u.id = ph.user_id
     and u.phone_confirmed_at is not null
     and u.phone = ph.phone_e164
    where ph.user_id <> v_owner
  )
  insert into public.hoviyat_contacts(owner_id, contact_id, nickname)
  select v_owner, matched_user_id, contact_name
  from matched_contacts
  on conflict on constraint hoviyat_contacts_pkey do update
    set nickname = case
      when excluded.nickname <> '' then excluded.nickname
      else public.hoviyat_contacts.nickname
    end,
    updated_at = now();

  return query
    select c.contact_id, c.nickname, p.username, p.display_name, p.photo_url
    from public.hoviyat_contacts c
    join public.profiles p on p.id = c.contact_id
    where c.owner_id = v_owner
    order by coalesce(nullif(c.nickname, ''), p.display_name, p.username);
end;
$function$;

revoke all on function public.sync_profile_phone_from_auth() from public, anon, authenticated;
revoke all on function public.get_my_phone_verification_status() from public, anon;
revoke all on function public.set_my_phone_discoverability(boolean) from public, anon;
revoke all on function public.match_hoviyat_phone_contacts(jsonb) from public, anon;
grant execute on function public.get_my_phone_verification_status() to authenticated;
grant execute on function public.set_my_phone_discoverability(boolean) to authenticated;
grant execute on function public.match_hoviyat_phone_contacts(jsonb) to authenticated;
