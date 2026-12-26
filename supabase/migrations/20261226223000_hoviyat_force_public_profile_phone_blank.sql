create or replace function private.force_public_profile_phone_empty()
returns trigger
language plpgsql
set search_path = public, private, pg_catalog
as $function$
begin
  new.phone := '';
  return new;
end;
$function$;

drop trigger if exists trg_force_public_profile_phone_empty on public.profiles;
create trigger trg_force_public_profile_phone_empty
before insert or update of phone on public.profiles
for each row execute function private.force_public_profile_phone_empty();

revoke all on function private.force_public_profile_phone_empty() from public, anon, authenticated;
