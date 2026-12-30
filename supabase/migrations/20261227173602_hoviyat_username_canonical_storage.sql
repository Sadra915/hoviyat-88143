create or replace function private.hoviyat_group_username_guard()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  new.username:=nullif(lower(trim(coalesce(new.username,''))),'');
  if tg_op='INSERT' or new.username is distinct from old.username then
    perform private.hoviyat_assert_unique_username('group',new.id,new.username);
  end if;
  return new;
end;
$$;

create or replace function private.hoviyat_channel_username_guard()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  new.username:=nullif(lower(trim(coalesce(new.username,''))),'');
  if tg_op='INSERT' or new.username is distinct from old.username then
    perform private.hoviyat_assert_unique_username('channel',new.id,new.username);
  end if;
  return new;
end;
$$;

create or replace function private.hoviyat_profile_username_guard()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  new.username:=nullif(lower(trim(coalesce(new.username,''))),'');
  if tg_op='INSERT' or new.username is distinct from old.username then
    perform private.hoviyat_assert_unique_username('user',new.id,new.username);
  end if;
  return new;
end;
$$;
