-- Tighten row-level writes to per-field chat rights, support native discussion links,
-- and persist the existing channel Boost restriction threshold.
alter table public.channels
  add column if not exists linked_channel_id uuid references public.channels(id) on delete set null,
  add column if not exists boosts_to_unblock_restrictions integer not null default 0
    check (boosts_to_unblock_restrictions between 0 and 100000);
alter table public.groups
  add column if not exists linked_channel_id uuid references public.channels(id) on delete set null;

create index if not exists channels_linked_channel_idx on public.channels(linked_channel_id);
create index if not exists groups_linked_channel_idx on public.groups(linked_channel_id);

create or replace function public._groups_guard()
returns trigger
language plpgsql
security definer
set search_path = public, private, auth, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_right text;
  v_allowed boolean;
begin
  if coalesce(auth.role(),'')='service_role' or coalesce(public.is_admin(),false) then
    return new;
  end if;
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if v_uid=old.owner_id then return new; end if;

  for v_key in
    select key from jsonb_each(v_new)
    where v_old->key is distinct from v_new->key
  loop
    v_right := null;
    case v_key
      when 'name','description','photo_url','rules','username','is_public',
           'member_tags_enabled','admin_log_enabled','linked_channel_id' then v_right:='change_info';
      when 'invite_code' then v_right:='invite_users';
      when 'pinned_message_id' then v_right:='pin_messages';
      when 'welcome_message' then v_right:='manage_welcome_messages';
      when 'permissions','max_members','slow_mode_seconds','is_forum','join_approval',
           'content_protection','participants_hidden','pre_history_hidden','join_to_send',
           'anti_spam_enabled','view_forum_as_messages','autotranslation_enabled',
           'allowed_reactions','reactions_limit','paid_reactions_enabled','sticker_set','emoji_set'
        then v_right:='change_permissions';
      when 'admins' then v_right:='add_admins';
      when 'members' then
        if v_new->'members'=to_jsonb(array_remove(old.members,v_uid)) then
          v_right:=null; -- a member may leave without administrator rights
        elsif old.members <@ new.members
           and cardinality(new.members)=coalesce(cardinality(old.members),0)+1
           and coalesce((old.permissions->>'add_users')::boolean,true) then
          v_right:=null; -- one member may be added under the existing add-users permission
        elsif cardinality(new.members)<cardinality(old.members) then
          v_right:='ban_users';
        else
          v_right:='invite_users';
        end if;
      when 'last_message','last_message_at','last_sender_id','unread_counts' then
        if new.last_sender_id is distinct from v_uid
           or not exists(
             select 1 from public.group_messages m
             where m.group_id=old.id and m.sender_id=v_uid
               and m.created_at>now()-interval '2 minutes'
           ) then
          raise exception 'GROUP_MESSAGE_METADATA_IS_SERVER_MANAGED' using errcode='42501';
        end if;
        v_right:=null;
      when 'is_blocked','blocked_reason','blocked_at','owner_id' then
        raise exception 'SYSTEM_ADMIN_REQUIRED_FOR_GROUP_FIELD|%',v_key using errcode='42501';
      else
        raise exception 'UNSUPPORTED_GROUP_ROW_FIELD|%',v_key using errcode='42501';
    end case;

    if v_right is not null
       and not private.hoviyat_can_manage_chat('group',old.id,v_uid,v_right) then
      raise exception 'GROUP_PERMISSION_DENIED|%|%',v_key,v_right using errcode='42501';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function public._channels_guard()
returns trigger
language plpgsql
security definer
set search_path = public, private, auth, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_right text;
begin
  if coalesce(auth.role(),'')='service_role' or coalesce(public.is_admin(),false) then
    return new;
  end if;
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if v_uid=old.owner_id then return new; end if;

  for v_key in
    select key from jsonb_each(v_new)
    where v_old->key is distinct from v_new->key
  loop
    v_right:=null;
    case v_key
      when 'name','description','photo_url','is_public','username','content_protection',
           'welcome_message','signatures_enabled','signatures_profiles_enabled',
           'comments_enabled','scheduled_posts_enabled','participants_hidden',
           'pre_history_hidden','join_to_send','join_approval','anti_spam_enabled',
           'view_forum_as_messages','autotranslation_enabled','discussion_group_id',
           'linked_channel_id' then
        v_right:=case when v_key='welcome_message' then 'manage_welcome_messages' else 'change_info' end;
      when 'admins' then v_right:='add_admins';
      when 'boosts_to_unblock_restrictions','slow_mode_seconds','allowed_reactions',
           'reactions_limit','paid_reactions_enabled','paid_messages_stars',
           'paid_messages_enabled','sticker_set','emoji_set' then v_right:='change_permissions';
      when 'subscribers' then
        if v_new->'subscribers'=to_jsonb(array_remove(old.subscribers,v_uid))
           or v_new->'subscribers'=to_jsonb(coalesce(old.subscribers,'{}'::uuid[])||v_uid) then
          v_right:=null; -- direct self-join/leave only
        elsif cardinality(new.subscribers)<cardinality(old.subscribers) then
          v_right:='ban_users';
        else
          v_right:='invite_users';
        end if;
      when 'last_message','last_message_at' then
        if not exists(
          select 1 from public.channel_posts p
          where p.channel_id=old.id and p.sender_id=v_uid
            and p.created_at>now()-interval '2 minutes'
        ) then
          raise exception 'CHANNEL_MESSAGE_METADATA_IS_SERVER_MANAGED' using errcode='42501';
        end if;
        v_right:=null;
      when 'verified','owner_id' then
        raise exception 'SYSTEM_ADMIN_REQUIRED_FOR_CHANNEL_FIELD|%',v_key using errcode='42501';
      else
        raise exception 'UNSUPPORTED_CHANNEL_ROW_FIELD|%',v_key using errcode='42501';
    end case;
    if v_right is not null
       and not private.hoviyat_can_manage_chat('channel',old.id,v_uid,v_right) then
      raise exception 'CHANNEL_PERMISSION_DENIED|%|%',v_key,v_right using errcode='42501';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function public.hoviyat_set_discussion_group(
  p_chat_type text,
  p_chat_id uuid,
  p_linked_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_linked_channel uuid;
  v_previous uuid;
  v_target_kind text;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type='channel' then
    if not private.hoviyat_can_manage_chat('channel',p_chat_id,v_uid,'change_info') then
      raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
    end if;
    if p_linked_id is null then
      select discussion_group_id into v_previous from public.channels where id=p_chat_id for update;
      update public.channels set discussion_group_id=null where id=p_chat_id;
      if v_previous is not null then
        update public.channels set linked_channel_id=null where id=v_previous and linked_channel_id=p_chat_id;
        update public.groups set linked_channel_id=null where id=v_previous and linked_channel_id=p_chat_id;
      end if;
      update public.channels set linked_channel_id=null where id=p_chat_id;
      return jsonb_build_object('ok',true,'linked',false);
    end if;
    if p_linked_id=p_chat_id then raise exception 'DISCUSSION_CHAT_CANNOT_LINK_TO_ITSELF'; end if;

    select case when exists(select 1 from public.groups g where g.id=p_linked_id) then 'group'
                when exists(select 1 from public.channels c where c.id=p_linked_id) then 'channel'
                else null end into v_target_kind;
    if v_target_kind is null then raise exception 'DISCUSSION_TARGET_NOT_FOUND'; end if;
    if v_target_kind='group' then
      if not private.hoviyat_can_manage_chat('group',p_linked_id,v_uid,'change_info') then
        raise exception 'DISCUSSION_TARGET_PERMISSION_DENIED' using errcode='42501';
      end if;
      select linked_channel_id into v_previous from public.groups where id=p_linked_id for update;
      if v_previous is not null and v_previous<>p_chat_id then raise exception 'DISCUSSION_TARGET_ALREADY_LINKED'; end if;
      update public.groups set linked_channel_id=p_chat_id where id=p_linked_id;
    else
      if not private.hoviyat_can_manage_chat('channel',p_linked_id,v_uid,'change_info') then
        raise exception 'DISCUSSION_TARGET_PERMISSION_DENIED' using errcode='42501';
      end if;
      select linked_channel_id into v_previous from public.channels where id=p_linked_id for update;
      if v_previous is not null and v_previous<>p_chat_id then raise exception 'DISCUSSION_TARGET_ALREADY_LINKED'; end if;
      update public.channels set linked_channel_id=p_chat_id where id=p_linked_id;
    end if;

    update public.channels set discussion_group_id=p_linked_id where id=p_chat_id;
    return jsonb_build_object('ok',true,'linked',true,'linked_id',p_linked_id,'linked_type',v_target_kind);
  elsif p_chat_type='group' then
    if p_linked_id is not null then raise exception 'DISCUSSION_LINK_MUST_BE_SET_FROM_CHANNEL'; end if;
    if not private.hoviyat_can_manage_chat('group',p_chat_id,v_uid,'change_info') then
      raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
    end if;
    select linked_channel_id into v_linked_channel from public.groups where id=p_chat_id for update;
    if v_linked_channel is null then return jsonb_build_object('ok',true,'linked',false); end if;
    if not private.hoviyat_can_manage_chat('channel',v_linked_channel,v_uid,'change_info') then
      raise exception 'LINKED_CHANNEL_PERMISSION_DENIED' using errcode='42501';
    end if;
    update public.channels set discussion_group_id=null where id=v_linked_channel and discussion_group_id=p_chat_id;
    update public.groups set linked_channel_id=null where id=p_chat_id;
    return jsonb_build_object('ok',true,'linked',false);
  end if;
  raise exception 'INVALID_CHAT_TYPE';
end;
$$;

revoke all on function public.hoviyat_set_discussion_group(text,uuid,uuid) from public,anon;
grant execute on function public.hoviyat_set_discussion_group(text,uuid,uuid) to authenticated;

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='channels') then
    alter publication supabase_realtime add table public.channels;
  end if;
end $$;
