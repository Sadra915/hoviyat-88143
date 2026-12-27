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

    select ph.user_id into v_match
    from private.hoviyat_user_phones ph
    where ph.phone_e164 = v_phone
      and ph.user_id <> v_owner
      and ph.discoverable = true
    limit 1;

    if v_match is not null then
      v_name := left(btrim(coalesce(v_item->>'name', '')), 80);
      insert into public.hoviyat_contacts(owner_id, contact_id, nickname)
      values (v_owner, v_match, v_name)
      on conflict on constraint hoviyat_contacts_pkey do update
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

revoke all on function public.match_hoviyat_phone_contacts(jsonb) from public, anon;
grant execute on function public.match_hoviyat_phone_contacts(jsonb) to authenticated;
