-- Enforce globally unique HOVIYAT usernames across profiles, groups and channels.
create or replace function private.hoviyat_assert_unique_username(
  p_entity_type text,p_entity_id uuid,p_username text
) returns void
language plpgsql
security definer
set search_path=''
as $$
declare
  v_username text:=lower(trim(coalesce(p_username,'')));
begin
  if v_username='' then return; end if;
  if v_username !~ '^[a-z0-9_]{3,30}$' then
    raise exception 'USERNAME_INVALID' using errcode='22023';
  end if;
  if v_username=any(array[
    'admin','administrator','support','help','hoviyat','hovi','settings',
    'security','notifications','premium','stars','gift','gifts','boost',
    'channel','group','groups','users','api','www','mail','root','system'
  ]) then
    raise exception 'USERNAME_RESERVED' using errcode='23505';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_username,0));

  if p_entity_type<>'user' and exists(
    select 1 from public.profiles p
    where lower(p.username)=v_username and p.id is distinct from p_entity_id
  ) then raise exception 'USERNAME_ALREADY_TAKEN' using errcode='23505'; end if;
  if p_entity_type<>'group' and exists(
    select 1 from public.groups g
    where lower(g.username)=v_username and g.id is distinct from p_entity_id
  ) then raise exception 'USERNAME_ALREADY_TAKEN' using errcode='23505'; end if;
  if p_entity_type<>'channel' and exists(
    select 1 from public.channels c
    where lower(c.username)=v_username and c.id is distinct from p_entity_id
  ) then raise exception 'USERNAME_ALREADY_TAKEN' using errcode='23505'; end if;
end;
$$;
revoke all on function private.hoviyat_assert_unique_username(text,uuid,text) from public,anon,authenticated;

create or replace function private.hoviyat_group_username_guard()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if new.username is distinct from old.username or tg_op='INSERT' then
    perform private.hoviyat_assert_unique_username('group',new.id,new.username);
  end if;
  return new;
end;
$$;
create or replace function private.hoviyat_channel_username_guard()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if new.username is distinct from old.username or tg_op='INSERT' then
    perform private.hoviyat_assert_unique_username('channel',new.id,new.username);
  end if;
  return new;
end;
$$;
create or replace function private.hoviyat_profile_username_guard()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if new.username is distinct from old.username or tg_op='INSERT' then
    perform private.hoviyat_assert_unique_username('user',new.id,new.username);
  end if;
  return new;
end;
$$;

drop trigger if exists hoviyat_groups_username_unique_guard on public.groups;
create trigger hoviyat_groups_username_unique_guard
  before insert or update of username on public.groups
  for each row execute function private.hoviyat_group_username_guard();
drop trigger if exists hoviyat_channels_username_unique_guard on public.channels;
create trigger hoviyat_channels_username_unique_guard
  before insert or update of username on public.channels
  for each row execute function private.hoviyat_channel_username_guard();
drop trigger if exists hoviyat_profiles_username_unique_guard on public.profiles;
create trigger hoviyat_profiles_username_unique_guard
  before insert or update of username on public.profiles
  for each row execute function private.hoviyat_profile_username_guard();

create or replace function public.hoviyat_check_chat_username(
  p_chat_type text,p_chat_id uuid,p_username text
) returns boolean
language plpgsql
security definer
set search_path=''
as $$
declare
  v_username text:=lower(trim(coalesce(p_username,'')));
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') then raise exception 'INVALID_CHAT_TYPE'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,auth.uid(),'change_info') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  if v_username !~ '^[a-z0-9_]{3,30}$' then return false; end if;
  if v_username=any(array[
    'admin','administrator','support','help','hoviyat','hovi','settings',
    'security','notifications','premium','stars','gift','gifts','boost',
    'channel','group','groups','users','api','www','mail','root','system'
  ]) then return false; end if;
  return not exists(select 1 from public.profiles p where lower(p.username)=v_username)
    and not exists(select 1 from public.groups g where lower(g.username)=v_username and (p_chat_type<>'group' or g.id<>p_chat_id))
    and not exists(select 1 from public.channels c where lower(c.username)=v_username and (p_chat_type<>'channel' or c.id<>p_chat_id));
end;
$$;
revoke all on function public.hoviyat_check_chat_username(text,uuid,text) from public,anon;
grant execute on function public.hoviyat_check_chat_username(text,uuid,text) to authenticated;
