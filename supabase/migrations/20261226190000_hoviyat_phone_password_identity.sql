-- HOVIYAT phone + password account identity.
-- Phone numbers are user identifiers; passwords still authenticate the real Supabase account.
create unique index if not exists profiles_phone_e164_unique_idx
  on public.profiles (phone)
  where phone is not null and btrim(phone) <> '';

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $function$
declare
  base_username text;
  final_username text;
  suffix text;
  phone_number text := coalesce(nullif(btrim(new.phone), ''), '');
  attempt integer := 0;
begin
  if phone_number <> '' and exists (
    select 1 from public.profiles p where p.phone = phone_number and p.id <> new.id
  ) then
    raise exception 'Phone number already belongs to an account' using errcode = '23505';
  end if;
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
        phone_number
      )
      on conflict (id) do nothing;
      exit;
    exception when unique_violation then
      if phone_number <> '' and exists (
        select 1 from public.profiles p where p.phone = phone_number and p.id <> new.id
      ) then
        raise;
      end if;
      attempt := attempt + 1;
      if attempt > 20 then
        raise exception 'Could not allocate unique username';
      end if;
      suffix := '_' || replace(left(new.id::text, 5), '-', '') || case when attempt > 1 then '_' || attempt::text else '' end;
      final_username := left(base_username, greatest(3, 20 - length(suffix))) || suffix;
    end;
  end loop;
  return new;
end;
$function$;

create or replace function public.sync_profile_phone_from_auth()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $function$
begin
  if new.phone is distinct from old.phone then
    update public.profiles
      set phone = coalesce(nullif(btrim(new.phone), ''), '')
      where id = new.id;
  end if;
  return new;
end;
$function$;

drop trigger if exists on_auth_user_phone_updated on auth.users;
create trigger on_auth_user_phone_updated
after update of phone on auth.users
for each row
when (new.phone is distinct from old.phone)
execute function public.sync_profile_phone_from_auth();

revoke all on function public.sync_profile_phone_from_auth() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
