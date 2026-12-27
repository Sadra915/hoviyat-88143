-- HOVIYAT management backend for the existing Web K group/channel settings UI.
-- Existing groups/channels rows remain the canonical conversation entities.
create schema if not exists private;

alter table public.groups
  add column if not exists participants_hidden boolean not null default false,
  add column if not exists pre_history_hidden boolean not null default false,
  add column if not exists join_to_send boolean not null default false,
  add column if not exists anti_spam_enabled boolean not null default false,
  add column if not exists view_forum_as_messages boolean not null default false,
  add column if not exists autotranslation_enabled boolean not null default false,
  add column if not exists allowed_reactions jsonb not null default '{"_":"chatReactionsAll","pFlags":{}}'::jsonb,
  add column if not exists reactions_limit integer,
  add column if not exists paid_reactions_enabled boolean not null default false,
  add column if not exists sticker_set jsonb,
  add column if not exists emoji_set jsonb;

alter table public.channels
  add column if not exists participants_hidden boolean not null default false,
  add column if not exists pre_history_hidden boolean not null default false,
  add column if not exists join_to_send boolean not null default false,
  add column if not exists join_approval boolean not null default false,
  add column if not exists anti_spam_enabled boolean not null default false,
  add column if not exists view_forum_as_messages boolean not null default false,
  add column if not exists autotranslation_enabled boolean not null default false,
  add column if not exists signatures_profiles_enabled boolean not null default false,
  add column if not exists allowed_reactions jsonb not null default '{"_":"chatReactionsAll","pFlags":{}}'::jsonb,
  add column if not exists reactions_limit integer,
  add column if not exists paid_reactions_enabled boolean not null default false,
  add column if not exists paid_messages_stars integer not null default 0,
  add column if not exists paid_messages_enabled boolean not null default false,
  add column if not exists sticker_set jsonb,
  add column if not exists emoji_set jsonb,
  add column if not exists discussion_group_id uuid;

create table if not exists public.hoviyat_chat_admin_rights (
  chat_type text not null check (chat_type in ('group','channel')),
  chat_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  rights jsonb not null default '{}'::jsonb check (jsonb_typeof(rights)='object'),
  rank text not null default '',
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (chat_type,chat_id,user_id)
);

create table if not exists public.hoviyat_chat_member_restrictions (
  chat_type text not null check (chat_type in ('group','channel')),
  chat_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  rights jsonb not null default '{}'::jsonb check (jsonb_typeof(rights)='object'),
  until_at timestamptz,
  reason text not null default '',
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (chat_type,chat_id,user_id)
);

create table if not exists public.hoviyat_chat_invite_links (
  id uuid primary key default gen_random_uuid(),
  chat_type text not null check (chat_type in ('group','channel')),
  chat_id uuid not null,
  token text not null unique,
  title text not null default '',
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  usage_limit integer check (usage_limit is null or usage_limit between 1 and 100000),
  usage_count integer not null default 0 check (usage_count >= 0),
  request_needed boolean not null default false,
  revoked_at timestamptz
);

create index if not exists hoviyat_chat_invite_links_chat_idx
  on public.hoviyat_chat_invite_links(chat_type,chat_id,created_at desc);

create table if not exists public.hoviyat_chat_join_requests (
  id uuid primary key default gen_random_uuid(),
  chat_type text not null check (chat_type in ('group','channel')),
  chat_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  invite_id uuid references public.hoviyat_chat_invite_links(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  unique (chat_type,chat_id,user_id,id)
);

create unique index if not exists hoviyat_chat_join_requests_pending_uidx
  on public.hoviyat_chat_join_requests(chat_type,chat_id,user_id)
  where status='pending';

create index if not exists hoviyat_chat_join_requests_pending_idx
  on public.hoviyat_chat_join_requests(chat_type,chat_id,created_at desc)
  where status='pending';

alter table public.hoviyat_chat_admin_rights enable row level security;
alter table public.hoviyat_chat_member_restrictions enable row level security;
alter table public.hoviyat_chat_invite_links enable row level security;
alter table public.hoviyat_chat_join_requests enable row level security;

revoke all on public.hoviyat_chat_admin_rights from anon, authenticated;
revoke all on public.hoviyat_chat_member_restrictions from anon, authenticated;
revoke all on public.hoviyat_chat_invite_links from anon, authenticated;
revoke all on public.hoviyat_chat_join_requests from anon, authenticated;
grant all on public.hoviyat_chat_admin_rights to service_role;
grant all on public.hoviyat_chat_member_restrictions to service_role;
grant all on public.hoviyat_chat_invite_links to service_role;
grant all on public.hoviyat_chat_join_requests to service_role;

create or replace function private.hoviyat_can_manage_chat(
  p_chat_type text,
  p_chat_id uuid,
  p_actor uuid,
  p_right text default null
) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_admins uuid[];
  v_rights jsonb;
  v_has_rights boolean;
begin
  if p_actor is null or p_chat_type not in ('group','channel') or p_chat_id is null then
    return false;
  end if;

  if p_chat_type='group' then
    select g.owner_id,g.admins into v_owner,v_admins
    from public.groups g where g.id=p_chat_id and not coalesce(g.is_blocked,false);
  else
    select c.owner_id,c.admins into v_owner,v_admins
    from public.channels c where c.id=p_chat_id;
  end if;

  if v_owner is null then return false; end if;
  if p_actor=v_owner then return true; end if;
  if not (p_actor=any(coalesce(v_admins,array[]::uuid[]))) then return false; end if;
  if p_right is null then return true; end if;

  select r.rights into v_rights
  from public.hoviyat_chat_admin_rights r
  where r.chat_type=p_chat_type and r.chat_id=p_chat_id and r.user_id=p_actor;
  v_has_rights := found;

  -- Administrators created before granular rights were ported keep their former admin scope.
  if not v_has_rights then return true; end if;
  return coalesce((v_rights->>p_right)::boolean,false);
end;
$$;

grant usage on schema private to authenticated;
grant execute on function private.hoviyat_can_manage_chat(text,uuid,uuid,text) to authenticated;

create policy hoviyat_chat_admin_rights_select_manage on public.hoviyat_chat_admin_rights
  for select to authenticated
  using (user_id=(select auth.uid()) or private.hoviyat_can_manage_chat(chat_type,chat_id,(select auth.uid()),'add_admins'));

create policy hoviyat_chat_member_restrictions_select_manage on public.hoviyat_chat_member_restrictions
  for select to authenticated
  using (user_id=(select auth.uid()) or private.hoviyat_can_manage_chat(chat_type,chat_id,(select auth.uid()),'ban_users'));

create policy hoviyat_chat_join_requests_select_requester_or_admin on public.hoviyat_chat_join_requests
  for select to authenticated
  using (user_id=(select auth.uid()) or private.hoviyat_can_manage_chat(chat_type,chat_id,(select auth.uid()),'invite_users'));

grant select on public.hoviyat_chat_admin_rights to authenticated;
grant select on public.hoviyat_chat_member_restrictions to authenticated;
grant select on public.hoviyat_chat_join_requests to authenticated;

create or replace function public.hoviyat_update_chat_settings(
  p_chat_type text,
  p_chat_id uuid,
  p_settings jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_value jsonb;
  v_right text;
  v_text text;
  v_int integer;
  v_bool boolean;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null or jsonb_typeof(p_settings)<>'object' then
    raise exception 'INVALID_CHAT_SETTINGS' using errcode='22023';
  end if;
  if jsonb_object_length(p_settings)=0 or jsonb_object_length(p_settings)>32 then
    raise exception 'INVALID_CHAT_SETTINGS_COUNT' using errcode='22023';
  end if;

  for v_key,v_value in select key,value from jsonb_each(p_settings) loop
    v_right := case
      when v_key in ('title','description','about','rules','username','is_public','welcome_message','content_protection','comments_enabled') then 'change_info'
      else 'change_permissions'
    end;

    if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,v_right) then
      raise exception 'CHAT_PERMISSION_DENIED|%',v_right using errcode='42501';
    end if;

    v_text := v_value #>> '{}';
    if v_key in ('slow_mode_seconds','reactions_limit','max_members','paid_messages_stars') then
      if v_text is null or v_text !~ '^[0-9]+$' then raise exception 'INVALID_CHAT_SETTING|%',v_key using errcode='22023'; end if;
      v_int := v_text::integer;
      if v_key='slow_mode_seconds' and v_int not between 0 and 86400 then raise exception 'INVALID_SLOW_MODE' using errcode='22023'; end if;
      if v_key='reactions_limit' and v_int not between 0 and 100 then raise exception 'INVALID_REACTIONS_LIMIT' using errcode='22023'; end if;
      if v_key='max_members' and v_int not between 2 and 200000 then raise exception 'INVALID_MAX_MEMBERS' using errcode='22023'; end if;
      if v_key='paid_messages_stars' and v_int not between 0 and 100000000 then raise exception 'INVALID_PAID_MESSAGE_PRICE' using errcode='22023'; end if;
    end if;
    if v_key in ('is_public','join_approval','content_protection','member_tags_enabled','admin_log_enabled','is_forum',
      'participants_hidden','pre_history_hidden','join_to_send','anti_spam_enabled','view_forum_as_messages',
      'autotranslation_enabled','paid_reactions_enabled','comments_enabled','signatures_enabled',
      'signatures_profiles_enabled','scheduled_posts_enabled','paid_messages_enabled') then
      if jsonb_typeof(v_value)<>'boolean' then raise exception 'INVALID_BOOLEAN_SETTING|%',v_key using errcode='22023'; end if;
      v_bool := (v_text)::boolean;
    end if;

    if v_key='username' then
      if coalesce(v_text,'')<>'' and v_text !~ '^[a-z0-9_]{3,30}$' then
        raise exception 'INVALID_USERNAME' using errcode='22023';
      end if;
      if coalesce(v_text,'')<>'' and (
        exists(select 1 from public.groups g where g.username=v_text and g.id<>p_chat_id)
        or exists(select 1 from public.channels c where c.username=v_text and c.id<>p_chat_id)
      ) then raise exception 'USERNAME_ALREADY_TAKEN' using errcode='23505'; end if;
    end if;

    if v_key='allowed_reactions' and jsonb_typeof(v_value) not in ('array','object') then
      raise exception 'INVALID_ALLOWED_REACTIONS' using errcode='22023';
    end if;
    if v_key in ('sticker_set','emoji_set') and v_value is not null and jsonb_typeof(v_value)<>'object' then
      raise exception 'INVALID_STICKER_SET' using errcode='22023';
    end if;
    if v_key='discussion_group_id' and v_value is not null and jsonb_typeof(v_value)<>'string' then
      raise exception 'INVALID_DISCUSSION_GROUP' using errcode='22023';
    end if;

    if p_chat_type='group' then
      if v_key='title' then update public.groups set name=left(coalesce(v_text,''),80) where id=p_chat_id;
      elsif v_key in ('description','about') then update public.groups set description=left(coalesce(v_text,''),4096) where id=p_chat_id;
      elsif v_key='rules' then update public.groups set rules=left(coalesce(v_text,''),12000) where id=p_chat_id;
      elsif v_key='username' then update public.groups set username=nullif(v_text,'') where id=p_chat_id;
      elsif v_key='is_public' then update public.groups set is_public=v_bool where id=p_chat_id;
      elsif v_key='slow_mode_seconds' then update public.groups set slow_mode_seconds=v_int where id=p_chat_id;
      elsif v_key='join_approval' then update public.groups set join_approval=v_bool where id=p_chat_id;
      elsif v_key='content_protection' then update public.groups set content_protection=v_bool where id=p_chat_id;
      elsif v_key='welcome_message' then update public.groups set welcome_message=left(coalesce(v_text,''),2000) where id=p_chat_id;
      elsif v_key='member_tags_enabled' then update public.groups set member_tags_enabled=v_bool where id=p_chat_id;
      elsif v_key='admin_log_enabled' then update public.groups set admin_log_enabled=v_bool where id=p_chat_id;
      elsif v_key='is_forum' then update public.groups set is_forum=v_bool where id=p_chat_id;
      elsif v_key='participants_hidden' then update public.groups set participants_hidden=v_bool where id=p_chat_id;
      elsif v_key='pre_history_hidden' then update public.groups set pre_history_hidden=v_bool where id=p_chat_id;
      elsif v_key='join_to_send' then update public.groups set join_to_send=v_bool where id=p_chat_id;
      elsif v_key='anti_spam_enabled' then update public.groups set anti_spam_enabled=v_bool where id=p_chat_id;
      elsif v_key='view_forum_as_messages' then update public.groups set view_forum_as_messages=v_bool where id=p_chat_id;
      elsif v_key='autotranslation_enabled' then update public.groups set autotranslation_enabled=v_bool where id=p_chat_id;
      elsif v_key='allowed_reactions' then update public.groups set allowed_reactions=v_value where id=p_chat_id;
      elsif v_key='reactions_limit' then update public.groups set reactions_limit=v_int where id=p_chat_id;
      elsif v_key='paid_reactions_enabled' then update public.groups set paid_reactions_enabled=v_bool where id=p_chat_id;
      elsif v_key='sticker_set' then update public.groups set sticker_set=v_value where id=p_chat_id;
      elsif v_key='emoji_set' then update public.groups set emoji_set=v_value where id=p_chat_id;
      elsif v_key='max_members' then update public.groups set max_members=v_int where id=p_chat_id;
      elsif v_key='permissions' then
        if jsonb_typeof(v_value)<>'object' then raise exception 'INVALID_GROUP_PERMISSIONS' using errcode='22023'; end if;
        update public.groups set permissions=v_value where id=p_chat_id;
      else raise exception 'UNSUPPORTED_GROUP_SETTING|%',v_key using errcode='22023';
      end if;
      if not exists(select 1 from public.groups g where g.id=p_chat_id) then raise exception 'GROUP_NOT_FOUND'; end if;
      select to_jsonb(g) into v_result from public.groups g where g.id=p_chat_id;
    else
      if v_key='title' then update public.channels set name=left(coalesce(v_text,''),80) where id=p_chat_id;
      elsif v_key in ('description','about') then update public.channels set description=left(coalesce(v_text,''),4096) where id=p_chat_id;
      elsif v_key='username' then update public.channels set username=nullif(v_text,'') where id=p_chat_id;
      elsif v_key='is_public' then update public.channels set is_public=v_bool where id=p_chat_id;
      elsif v_key='slow_mode_seconds' then update public.channels set slow_mode_seconds=v_int where id=p_chat_id;
      elsif v_key='join_approval' then update public.channels set join_approval=v_bool where id=p_chat_id;
      elsif v_key='content_protection' then update public.channels set content_protection=v_bool where id=p_chat_id;
      elsif v_key='welcome_message' then update public.channels set welcome_message=left(coalesce(v_text,''),2000) where id=p_chat_id;
      elsif v_key='comments_enabled' then update public.channels set comments_enabled=v_bool where id=p_chat_id;
      elsif v_key='signatures_enabled' then update public.channels set signatures_enabled=v_bool where id=p_chat_id;
      elsif v_key='signatures_profiles_enabled' then update public.channels set signatures_profiles_enabled=v_bool where id=p_chat_id;
      elsif v_key='scheduled_posts_enabled' then update public.channels set scheduled_posts_enabled=v_bool where id=p_chat_id;
      elsif v_key='participants_hidden' then update public.channels set participants_hidden=v_bool where id=p_chat_id;
      elsif v_key='pre_history_hidden' then update public.channels set pre_history_hidden=v_bool where id=p_chat_id;
      elsif v_key='join_to_send' then update public.channels set join_to_send=v_bool where id=p_chat_id;
      elsif v_key='anti_spam_enabled' then update public.channels set anti_spam_enabled=v_bool where id=p_chat_id;
      elsif v_key='view_forum_as_messages' then update public.channels set view_forum_as_messages=v_bool where id=p_chat_id;
      elsif v_key='autotranslation_enabled' then update public.channels set autotranslation_enabled=v_bool where id=p_chat_id;
      elsif v_key='allowed_reactions' then update public.channels set allowed_reactions=v_value where id=p_chat_id;
      elsif v_key='reactions_limit' then update public.channels set reactions_limit=v_int where id=p_chat_id;
      elsif v_key='paid_reactions_enabled' then update public.channels set paid_reactions_enabled=v_bool where id=p_chat_id;
      elsif v_key='paid_messages_stars' then update public.channels set paid_messages_stars=v_int where id=p_chat_id;
      elsif v_key='paid_messages_enabled' then update public.channels set paid_messages_enabled=v_bool where id=p_chat_id;
      elsif v_key='sticker_set' then update public.channels set sticker_set=v_value where id=p_chat_id;
      elsif v_key='emoji_set' then update public.channels set emoji_set=v_value where id=p_chat_id;
      elsif v_key='discussion_group_id' then update public.channels set discussion_group_id=nullif(v_text,'')::uuid where id=p_chat_id;
      else raise exception 'UNSUPPORTED_CHANNEL_SETTING|%',v_key using errcode='22023';
      end if;
      if not exists(select 1 from public.channels c where c.id=p_chat_id) then raise exception 'CHANNEL_NOT_FOUND'; end if;
      select to_jsonb(c) into v_result from public.channels c where c.id=p_chat_id;
    end if;
  end loop;

  return jsonb_build_object('ok',true,'chat_type',p_chat_type,'chat_id',p_chat_id,'chat',v_result);
end;
$$;

create or replace function public.hoviyat_set_chat_admin(
  p_chat_type text,
  p_chat_id uuid,
  p_user_id uuid,
  p_rights jsonb,
  p_rank text default ''
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid:=auth.uid();
  v_owner uuid;
  v_members uuid[];
  v_empty boolean;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null or p_user_id is null or jsonb_typeof(p_rights)<>'object' then
    raise exception 'INVALID_ADMIN_INPUT' using errcode='22023';
  end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'add_admins') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  if p_chat_type='group' then
    select owner_id,members into v_owner,v_members from public.groups where id=p_chat_id for update;
  else
    select owner_id,subscribers into v_owner,v_members from public.channels where id=p_chat_id for update;
  end if;
  if v_owner is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if p_user_id=v_owner then raise exception 'CHAT_OWNER_CANNOT_BE_EDITED'; end if;
  if not (p_user_id=any(coalesce(v_members,array[]::uuid[]))) then raise exception 'TARGET_IS_NOT_A_MEMBER'; end if;

  v_empty := p_rights='{}'::jsonb or not exists(select 1 from jsonb_each(p_rights) e where e.value='true'::jsonb);
  if v_empty then
    delete from public.hoviyat_chat_admin_rights where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
    if p_chat_type='group' then update public.groups set admins=array_remove(admins,p_user_id) where id=p_chat_id;
    else update public.channels set admins=array_remove(admins,p_user_id) where id=p_chat_id;
    end if;
  else
    insert into public.hoviyat_chat_admin_rights(chat_type,chat_id,user_id,rights,rank,assigned_by)
    values(p_chat_type,p_chat_id,p_user_id,p_rights,left(coalesce(p_rank,''),32),v_uid)
    on conflict(chat_type,chat_id,user_id) do update
      set rights=excluded.rights,rank=excluded.rank,assigned_by=v_uid,updated_at=now();
    if p_chat_type='group' then update public.groups set admins=case when p_user_id=any(admins) then admins else admins||p_user_id end where id=p_chat_id;
    else update public.channels set admins=case when p_user_id=any(admins) then admins else admins||p_user_id end where id=p_chat_id;
    end if;
  end if;
  return jsonb_build_object('ok',true,'user_id',p_user_id,'is_admin',not v_empty);
end;
$$;

create or replace function public.hoviyat_set_chat_member_restriction(
  p_chat_type text,
  p_chat_id uuid,
  p_user_id uuid,
  p_rights jsonb,
  p_until_at timestamptz default null,
  p_reason text default ''
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid:=auth.uid();
  v_members uuid[];
  v_empty boolean;
  v_duration integer;
  v_group_moderation_permissions jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null or p_user_id is null or jsonb_typeof(p_rights)<>'object' then
    raise exception 'INVALID_RESTRICTION_INPUT' using errcode='22023';
  end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'ban_users') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  v_empty := p_rights='{}'::jsonb or not exists(select 1 from jsonb_each(p_rights) e where e.value='true'::jsonb);
  if p_chat_type='group' then
    select members into v_members from public.groups where id=p_chat_id for update;
  else
    select subscribers into v_members from public.channels where id=p_chat_id for update;
  end if;
  if v_members is null then raise exception 'CHAT_NOT_FOUND'; end if;

  if v_empty then
    delete from public.hoviyat_chat_member_restrictions where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
    if p_chat_type='group' then
      update public.group_member_moderation set banned_until=null,restricted_until=null,muted_until=null,
        permissions=jsonb_set(coalesce(permissions,'{}'::jsonb),'{send_messages}','true'::jsonb,true),
        updated_by=v_uid where group_id=p_chat_id and user_id=p_user_id;
    end if;
    return jsonb_build_object('ok',true,'restricted',false);
  end if;

  insert into public.hoviyat_chat_member_restrictions(chat_type,chat_id,user_id,rights,until_at,reason,updated_by)
  values(p_chat_type,p_chat_id,p_user_id,p_rights,p_until_at,left(coalesce(p_reason,''),1000),v_uid)
  on conflict(chat_type,chat_id,user_id) do update
    set rights=excluded.rights,until_at=excluded.until_at,reason=excluded.reason,updated_by=v_uid,updated_at=now();

  if p_chat_type='group' then
    if coalesce((p_rights->>'view_messages')::boolean,false) then
      update public.groups set members=array_remove(members,p_user_id),admins=array_remove(admins,p_user_id) where id=p_chat_id;
      insert into public.group_member_moderation(group_id,user_id,role,banned_until,moderation_reason,updated_by)
      values(p_chat_id,p_user_id,'member',coalesce(p_until_at,'infinity'::timestamptz),left(coalesce(p_reason,''),1000),v_uid)
      on conflict(group_id,user_id) do update set banned_until=excluded.banned_until,moderation_reason=excluded.moderation_reason,updated_by=v_uid;
    else
      v_group_moderation_permissions:=jsonb_build_object('send_messages',not coalesce((p_rights->>'send_messages')::boolean,false));
      if p_until_at is not null then
        v_duration:=greatest(1,ceil(extract(epoch from (p_until_at-now()))/60.0)::integer);
      end if;
      perform public.group_moderation_action(p_chat_id,p_user_id,'set_permissions',v_duration,p_reason,v_group_moderation_permissions,'member',false);
    end if;
  else
    if coalesce((p_rights->>'view_messages')::boolean,false) then
      update public.channels set subscribers=array_remove(subscribers,p_user_id),admins=array_remove(admins,p_user_id) where id=p_chat_id;
      delete from public.hoviyat_chat_admin_rights where chat_type='channel' and chat_id=p_chat_id and user_id=p_user_id;
    end if;
  end if;

  return jsonb_build_object('ok',true,'restricted',true,'until_at',p_until_at);
end;
$$;

create or replace function public.hoviyat_remove_chat_member(
  p_chat_type text,p_chat_id uuid,p_user_id uuid
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_uid uuid:=auth.uid(); v_owner uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'ban_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  if p_chat_type='group' then
    select owner_id into v_owner from public.groups where id=p_chat_id for update;
    if v_owner is null then raise exception 'GROUP_NOT_FOUND'; end if;
    if v_owner=p_user_id then raise exception 'CHAT_OWNER_CANNOT_BE_REMOVED'; end if;
    update public.groups set members=array_remove(members,p_user_id),admins=array_remove(admins,p_user_id) where id=p_chat_id;
  elsif p_chat_type='channel' then
    select owner_id into v_owner from public.channels where id=p_chat_id for update;
    if v_owner is null then raise exception 'CHANNEL_NOT_FOUND'; end if;
    if v_owner=p_user_id then raise exception 'CHAT_OWNER_CANNOT_BE_REMOVED'; end if;
    update public.channels set subscribers=array_remove(subscribers,p_user_id),admins=array_remove(admins,p_user_id) where id=p_chat_id;
  else raise exception 'INVALID_CHAT_TYPE'; end if;
  delete from public.hoviyat_chat_admin_rights where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
  delete from public.hoviyat_chat_member_restrictions where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
  return jsonb_build_object('ok',true,'removed_user_id',p_user_id);
end;
$$;

create or replace function public.hoviyat_get_chat_admins(p_chat_type text,p_chat_id uuid)
returns table(user_id uuid,rights jsonb,rank text,is_owner boolean)
language plpgsql security definer
set search_path=''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type='group' then
    if not exists(select 1 from public.groups g where g.id=p_chat_id and auth.uid()=any(g.members)) then raise exception 'CHAT_NOT_FOUND_OR_FORBIDDEN'; end if;
    return query
      select u,true_rights.rights,true_rights.rank,(u=g.owner_id)
      from public.groups g cross join lateral unnest(g.admins||g.owner_id) u
      left join public.hoviyat_chat_admin_rights true_rights
        on true_rights.chat_type='group' and true_rights.chat_id=g.id and true_rights.user_id=u
      where g.id=p_chat_id;
  elsif p_chat_type='channel' then
    if not exists(select 1 from public.channels c where c.id=p_chat_id and (c.is_public or auth.uid()=any(c.subscribers))) then raise exception 'CHAT_NOT_FOUND_OR_FORBIDDEN'; end if;
    return query
      select u,true_rights.rights,true_rights.rank,(u=c.owner_id)
      from public.channels c cross join lateral unnest(c.admins||c.owner_id) u
      left join public.hoviyat_chat_admin_rights true_rights
        on true_rights.chat_type='channel' and true_rights.chat_id=c.id and true_rights.user_id=u
      where c.id=p_chat_id;
  else raise exception 'INVALID_CHAT_TYPE'; end if;
end;
$$;

create or replace function public.hoviyat_create_chat_invite_link(
  p_chat_type text,p_chat_id uuid,p_title text default '',p_expires_at timestamptz default null,
  p_usage_limit integer default null,p_request_needed boolean default false
) returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_uid uuid:=auth.uid(); v_token text; v_row public.hoviyat_chat_invite_links;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  if p_usage_limit is not null and p_usage_limit not between 1 and 100000 then raise exception 'INVALID_INVITE_USAGE_LIMIT'; end if;
  if p_expires_at is not null and p_expires_at<=now() then raise exception 'INVITE_EXPIRY_MUST_BE_FUTURE'; end if;
  v_token:=encode(extensions.gen_random_bytes(24),'hex');
  insert into public.hoviyat_chat_invite_links(chat_type,chat_id,token,title,created_by,expires_at,usage_limit,request_needed)
  values(p_chat_type,p_chat_id,v_token,left(coalesce(p_title,''),128),v_uid,p_expires_at,p_usage_limit,p_request_needed)
  returning * into v_row;
  return jsonb_build_object('id',v_row.id,'link','ir.hoviyat.app://join/'||v_row.token,'title',v_row.title,
    'created_at',v_row.created_at,'expires_at',v_row.expires_at,'usage_limit',v_row.usage_limit,
    'usage_count',v_row.usage_count,'request_needed',v_row.request_needed,'revoked_at',v_row.revoked_at);
end;
$$;

create or replace function public.hoviyat_list_chat_invite_links(p_chat_type text,p_chat_id uuid)
returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_uid uuid:=auth.uid(); v_result jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'link','ir.hoviyat.app://join/'||i.token,'title',i.title,'created_at',i.created_at,
    'expires_at',i.expires_at,'usage_limit',i.usage_limit,'usage_count',i.usage_count,
    'request_needed',i.request_needed,'revoked_at',i.revoked_at
  ) order by i.created_at desc),'[]'::jsonb)
  into v_result from public.hoviyat_chat_invite_links i where i.chat_type=p_chat_type and i.chat_id=p_chat_id;
  return v_result;
end;
$$;

create or replace function public.hoviyat_edit_chat_invite_link(
  p_chat_type text,p_chat_id uuid,p_token text,p_updates jsonb
) returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_uid uuid:=auth.uid(); v_row public.hoviyat_chat_invite_links; v_key text; v_value jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  if jsonb_typeof(p_updates)<>'object' then raise exception 'INVALID_INVITE_UPDATES'; end if;
  for v_key,v_value in select key,value from jsonb_each(p_updates) loop
    if v_key not in ('title','expires_at','usage_limit','request_needed','revoked') then raise exception 'UNSUPPORTED_INVITE_FIELD|%',v_key; end if;
  end loop;
  update public.hoviyat_chat_invite_links i set
    title=case when p_updates ? 'title' then left(coalesce(p_updates->>'title',''),128) else i.title end,
    expires_at=case when p_updates ? 'expires_at' then nullif(p_updates->>'expires_at','')::timestamptz else i.expires_at end,
    usage_limit=case when p_updates ? 'usage_limit' then nullif(p_updates->>'usage_limit','')::integer else i.usage_limit end,
    request_needed=case when p_updates ? 'request_needed' then (p_updates->>'request_needed')::boolean else i.request_needed end,
    revoked_at=case when coalesce((p_updates->>'revoked')::boolean,false) then coalesce(i.revoked_at,now())
      when p_updates ? 'revoked' then null else i.revoked_at end
  where i.chat_type=p_chat_type and i.chat_id=p_chat_id and i.token=p_token
  returning * into v_row;
  if v_row.id is null then raise exception 'INVITE_NOT_FOUND'; end if;
  if v_row.usage_limit is not null and v_row.usage_limit<v_row.usage_count then raise exception 'INVITE_LIMIT_BELOW_USAGE'; end if;
  return jsonb_build_object('id',v_row.id,'link','ir.hoviyat.app://join/'||v_row.token,'title',v_row.title,
    'created_at',v_row.created_at,'expires_at',v_row.expires_at,'usage_limit',v_row.usage_limit,
    'usage_count',v_row.usage_count,'request_needed',v_row.request_needed,'revoked_at',v_row.revoked_at);
end;
$$;

create or replace function public.hoviyat_delete_chat_invite_link(p_chat_type text,p_chat_id uuid,p_token text)
returns boolean
language plpgsql security definer
set search_path=''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,auth.uid(),'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  delete from public.hoviyat_chat_invite_links where chat_type=p_chat_type and chat_id=p_chat_id and token=p_token;
  return found;
end;
$$;

create or replace function public.hoviyat_delete_revoked_chat_invites(p_chat_type text,p_chat_id uuid,p_admin_id uuid default null)
returns integer
language plpgsql security definer
set search_path=''
as $$
declare v_count integer;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,auth.uid(),'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  delete from public.hoviyat_chat_invite_links
    where chat_type=p_chat_type and chat_id=p_chat_id and revoked_at is not null
      and (p_admin_id is null or created_by=p_admin_id);
  get diagnostics v_count=row_count;
  return v_count;
end;
$$;

create or replace function public.hoviyat_submit_chat_join_request(p_token text)
returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_uid uuid:=auth.uid(); v_inv public.hoviyat_chat_invite_links; v_member boolean; v_join_required boolean; v_request_id uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  select * into v_inv from public.hoviyat_chat_invite_links where token=p_token for update;
  if v_inv.id is null or v_inv.revoked_at is not null then raise exception 'INVITE_INVALID'; end if;
  if v_inv.expires_at is not null and v_inv.expires_at<=now() then raise exception 'INVITE_EXPIRED'; end if;
  if v_inv.usage_limit is not null and v_inv.usage_count>=v_inv.usage_limit then raise exception 'INVITE_USAGE_LIMIT_REACHED'; end if;
  if v_inv.chat_type='group' then
    select v_uid=any(members),join_approval into v_member,v_join_required from public.groups where id=v_inv.chat_id;
  else
    select v_uid=any(subscribers),join_approval into v_member,v_join_required from public.channels where id=v_inv.chat_id;
  end if;
  if v_member is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if v_member then return jsonb_build_object('status','already_member','chat_type',v_inv.chat_type,'chat_id',v_inv.chat_id); end if;

  if v_inv.request_needed or coalesce(v_join_required,false) then
    select id into v_request_id from public.hoviyat_chat_join_requests
      where chat_type=v_inv.chat_type and chat_id=v_inv.chat_id and user_id=v_uid and status='pending';
    if v_request_id is null then
      insert into public.hoviyat_chat_join_requests(chat_type,chat_id,user_id,invite_id)
      values(v_inv.chat_type,v_inv.chat_id,v_uid,v_inv.id)
      returning id into v_request_id;
    end if;
    return jsonb_build_object('status','pending','request_id',v_request_id);
  end if;

  if v_inv.chat_type='group' then update public.groups set members=case when v_uid=any(members) then members else members||v_uid end where id=v_inv.chat_id;
  else update public.channels set subscribers=case when v_uid=any(subscribers) then subscribers else subscribers||v_uid end where id=v_inv.chat_id;
  end if;
  update public.hoviyat_chat_invite_links set usage_count=usage_count+1 where id=v_inv.id;
  return jsonb_build_object('status','joined','chat_type',v_inv.chat_type,'chat_id',v_inv.chat_id);
end;
$$;

create or replace function public.hoviyat_list_chat_join_requests(p_chat_type text,p_chat_id uuid)
returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_result jsonb;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,auth.uid(),'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'user_id',r.user_id,'display_name',p.display_name,'username',p.username,
    'photo_url',p.photo_url,'created_at',r.created_at,'status',r.status
  ) order by r.created_at),'[]'::jsonb)
  into v_result
  from public.hoviyat_chat_join_requests r
  join public.profiles p on p.id=r.user_id
  where r.chat_type=p_chat_type and r.chat_id=p_chat_id and r.status='pending';
  return v_result;
end;
$$;

create or replace function public.hoviyat_review_chat_join_request(p_request_id uuid,p_approved boolean)
returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare
  v_req public.hoviyat_chat_join_requests;
  v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  select * into v_req from public.hoviyat_chat_join_requests where id=p_request_id for update;
  if v_req.id is null then raise exception 'JOIN_REQUEST_NOT_FOUND'; end if;
  if v_req.status<>'pending' then raise exception 'JOIN_REQUEST_ALREADY_REVIEWED'; end if;
  if not private.hoviyat_can_manage_chat(v_req.chat_type,v_req.chat_id,v_uid,'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;

  if p_approved then
    if v_req.chat_type='group' then update public.groups set members=case when v_req.user_id=any(members) then members else members||v_req.user_id end where id=v_req.chat_id;
    else update public.channels set subscribers=case when v_req.user_id=any(subscribers) then subscribers else subscribers||v_req.user_id end where id=v_req.chat_id;
    end if;
    if v_req.invite_id is not null then update public.hoviyat_chat_invite_links set usage_count=usage_count+1 where id=v_req.invite_id; end if;
  end if;
  update public.hoviyat_chat_join_requests set status=case when p_approved then 'approved' else 'rejected' end,
    reviewed_at=now(),reviewed_by=v_uid where id=p_request_id;
  return jsonb_build_object('ok',true,'approved',p_approved,'user_id',v_req.user_id);
end;
$$;

create or replace function private.hoviyat_guard_chat_member_restriction()
returns trigger
language plpgsql security definer
set search_path=''
as $$
declare
  v_type text;
  v_chat_id uuid;
  v_rights jsonb;
  v_until timestamptz;
  v_message_type text;
begin
  if tg_table_name='group_messages' then
    v_type:='group'; v_chat_id:=new.group_id; v_message_type:=coalesce(new.type,'text');
  else
    v_type:='channel'; v_chat_id:=new.channel_id; v_message_type:=coalesce(new.type,'text');
  end if;

  select r.rights,r.until_at into v_rights,v_until
  from public.hoviyat_chat_member_restrictions r
  where r.chat_type=v_type and r.chat_id=v_chat_id and r.user_id=new.sender_id;
  if not found or (v_until is not null and v_until<=now()) then return new; end if;
  if coalesce((v_rights->>'view_messages')::boolean,false) then raise exception 'HOVIYAT_MEMBER_BANNED'; end if;
  if coalesce((v_rights->>'send_messages')::boolean,false) then raise exception 'HOVIYAT_SEND_MESSAGES_RESTRICTED'; end if;
  if v_message_type in ('photo','image','video','document','file','audio','voice','sticker','gif','media')
     and coalesce((v_rights->>'send_media')::boolean,false) then
    raise exception 'HOVIYAT_SEND_MEDIA_RESTRICTED';
  end if;
  if v_message_type in ('poll','quiz') and coalesce((v_rights->>'send_polls')::boolean,false) then
    raise exception 'HOVIYAT_SEND_POLLS_RESTRICTED';
  end if;
  if v_message_type in ('link','webpage') and coalesce((v_rights->>'embed_links')::boolean,false) then
    raise exception 'HOVIYAT_EMBED_LINKS_RESTRICTED';
  end if;
  return new;
end;
$$;

drop trigger if exists hoviyat_group_member_restriction_guard on public.group_messages;
create trigger hoviyat_group_member_restriction_guard
  before insert on public.group_messages
  for each row execute function private.hoviyat_guard_chat_member_restriction();

drop trigger if exists hoviyat_channel_member_restriction_guard on public.channel_posts;
create trigger hoviyat_channel_member_restriction_guard
  before insert on public.channel_posts
  for each row execute function private.hoviyat_guard_chat_member_restriction();

revoke all on function public.hoviyat_update_chat_settings(text,uuid,jsonb) from public,anon;
revoke all on function public.hoviyat_set_chat_admin(text,uuid,uuid,jsonb,text) from public,anon;
revoke all on function public.hoviyat_set_chat_member_restriction(text,uuid,uuid,jsonb,timestamptz,text) from public,anon;
revoke all on function public.hoviyat_remove_chat_member(text,uuid,uuid) from public,anon;
revoke all on function public.hoviyat_get_chat_admins(text,uuid) from public,anon;
revoke all on function public.hoviyat_create_chat_invite_link(text,uuid,text,timestamptz,integer,boolean) from public,anon;
revoke all on function public.hoviyat_list_chat_invite_links(text,uuid) from public,anon;
revoke all on function public.hoviyat_edit_chat_invite_link(text,uuid,text,jsonb) from public,anon;
revoke all on function public.hoviyat_delete_chat_invite_link(text,uuid,text) from public,anon;
revoke all on function public.hoviyat_delete_revoked_chat_invites(text,uuid,uuid) from public,anon;
revoke all on function public.hoviyat_submit_chat_join_request(text) from public,anon;
revoke all on function public.hoviyat_list_chat_join_requests(text,uuid) from public,anon;
revoke all on function public.hoviyat_review_chat_join_request(uuid,boolean) from public,anon;
grant execute on function public.hoviyat_update_chat_settings(text,uuid,jsonb) to authenticated;
grant execute on function public.hoviyat_set_chat_admin(text,uuid,uuid,jsonb,text) to authenticated;
grant execute on function public.hoviyat_set_chat_member_restriction(text,uuid,uuid,jsonb,timestamptz,text) to authenticated;
grant execute on function public.hoviyat_remove_chat_member(text,uuid,uuid) to authenticated;
grant execute on function public.hoviyat_get_chat_admins(text,uuid) to authenticated;
grant execute on function public.hoviyat_create_chat_invite_link(text,uuid,text,timestamptz,integer,boolean) to authenticated;
grant execute on function public.hoviyat_list_chat_invite_links(text,uuid) to authenticated;
grant execute on function public.hoviyat_edit_chat_invite_link(text,uuid,text,jsonb) to authenticated;
grant execute on function public.hoviyat_delete_chat_invite_link(text,uuid,text) to authenticated;
grant execute on function public.hoviyat_delete_revoked_chat_invites(text,uuid,uuid) to authenticated;
grant execute on function public.hoviyat_submit_chat_join_request(text) to authenticated;
grant execute on function public.hoviyat_list_chat_join_requests(text,uuid) to authenticated;
grant execute on function public.hoviyat_review_chat_join_request(uuid,boolean) to authenticated;

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_chat_join_requests') then
    alter publication supabase_realtime add table public.hoviyat_chat_join_requests;
  end if;
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_chat_admin_rights') then
    alter publication supabase_realtime add table public.hoviyat_chat_admin_rights;
  end if;
end $$;
