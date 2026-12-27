alter table public.profiles
  add column if not exists phone_discoverable boolean not null default false;

create or replace function public.get_my_phone_discoverability()
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $function$
  select coalesce((select p.phone_discoverable from public.profiles p where p.id = auth.uid()), false);
$function$;

create or replace function public.set_my_phone_discoverability(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = public, pg_catalog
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
  update public.profiles
    set phone_discoverable = p_enabled
    where id = v_uid;
  if not found then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  return p_enabled;
end;
$function$;

create or replace function public.match_hoviyat_phone_contacts(p_contacts jsonb)
returns table(contact_id uuid, nickname text, username text, display_name text, photo_url text)
language plpgsql
security definer
set search_path = public, pg_catalog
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

    select p.id into v_match
    from public.profiles p
    where p.phone = v_phone
      and p.id <> v_owner
      and p.phone_discoverable = true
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

revoke all on function public.get_my_phone_discoverability() from public, anon;
revoke all on function public.set_my_phone_discoverability(boolean) from public, anon;
revoke all on function public.match_hoviyat_phone_contacts(jsonb) from public, anon;
grant execute on function public.get_my_phone_discoverability() to authenticated;
grant execute on function public.set_my_phone_discoverability(boolean) to authenticated;
grant execute on function public.match_hoviyat_phone_contacts(jsonb) to authenticated;
