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

  -- Serialize this user's contact-sync requests so concurrent calls cannot bypass the rate limit.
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

revoke all on function public.match_hoviyat_phone_contacts(jsonb) from public, anon;
grant execute on function public.match_hoviyat_phone_contacts(jsonb) to authenticated;
