-- Fix invite self-join, enforce active chat bans at invite entry, and complete
-- the discussion-link and Boost-threshold RPC surfaces used by original Web K.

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
begin
  if coalesce(auth.role(),'')='service_role' or coalesce(public.is_admin(),false) then return new; end if;
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if v_uid=old.owner_id then return new; end if;

  for v_key in
    select key from jsonb_each(v_new)
    where v_old->key is distinct from v_new->key
  loop
    v_right:=null;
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
        if new.members=array_remove(old.members,v_uid)
           or new.members=(coalesce(old.members,'{}'::uuid[])||v_uid) then
          v_right:=null; -- self-leave and self-join are not moderator actions
        elsif old.members <@ new.members
           and cardinality(new.members)=coalesce(cardinality(old.members),0)+1
           and coalesce((old.permissions->>'add_users')::boolean,true) then
          v_right:=null;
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
  v_previous uuid;
  v_linked_channel uuid;
  v_target_kind text;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;

  if p_chat_type='channel' then
    if not private.hoviyat_can_manage_chat('channel',p_chat_id,v_uid,'change_info') then
      raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
    end if;

    -- The current channel can be either the broadcast channel or the linked discussion room.
    select linked_channel_id into v_linked_channel
      from public.channels where id=p_chat_id for update;
    if p_linked_id is null and v_linked_channel is not null then
      if not private.hoviyat_can_manage_chat('channel',v_linked_channel,v_uid,'change_info') then
        raise exception 'LINKED_CHANNEL_PERMISSION_DENIED' using errcode='42501';
      end if;
      update public.channels set discussion_group_id=null
        where id=v_linked_channel and discussion_group_id=p_chat_id;
      update public.channels set linked_channel_id=null where id=p_chat_id;
      return jsonb_build_object('ok',true,'linked',false);
    end if;

    select discussion_group_id into v_previous
      from public.channels where id=p_chat_id for update;
    if p_linked_id is null then
      update public.channels set discussion_group_id=null where id=p_chat_id;
      if v_previous is not null then
        update public.channels set linked_channel_id=null where id=v_previous and linked_channel_id=p_chat_id;
        update public.groups set linked_channel_id=null where id=v_previous and linked_channel_id=p_chat_id;
      end if;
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
      select linked_channel_id into v_linked_channel from public.groups where id=p_linked_id for update;
      if v_linked_channel is not null and v_linked_channel<>p_chat_id then raise exception 'DISCUSSION_TARGET_ALREADY_LINKED'; end if;
    else
      if not private.hoviyat_can_manage_chat('channel',p_linked_id,v_uid,'change_info') then
        raise exception 'DISCUSSION_TARGET_PERMISSION_DENIED' using errcode='42501';
      end if;
      select linked_channel_id into v_linked_channel from public.channels where id=p_linked_id for update;
      if v_linked_channel is not null and v_linked_channel<>p_chat_id then raise exception 'DISCUSSION_TARGET_ALREADY_LINKED'; end if;
    end if;

    if v_previous is not null and v_previous<>p_linked_id then
      update public.groups set linked_channel_id=null where id=v_previous and linked_channel_id=p_chat_id;
      update public.channels set linked_channel_id=null where id=v_previous and linked_channel_id=p_chat_id;
    end if;
    if v_target_kind='group' then
      update public.groups set linked_channel_id=p_chat_id where id=p_linked_id;
    else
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
    update public.channels set discussion_group_id=null
      where id=v_linked_channel and discussion_group_id=p_chat_id;
    update public.groups set linked_channel_id=null where id=p_chat_id;
    return jsonb_build_object('ok',true,'linked',false);
  end if;
  raise exception 'INVALID_CHAT_TYPE';
end;
$$;

create or replace function public.hoviyat_set_channel_boost_restriction_threshold(
  p_channel_id uuid,p_boosts integer
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare v_uid uuid:=auth.uid(); v_value integer:=greatest(0,least(100000,coalesce(p_boosts,0)));
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat('channel',p_channel_id,v_uid,'change_permissions') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  update public.channels set boosts_to_unblock_restrictions=v_value where id=p_channel_id;
  if not found then raise exception 'CHANNEL_NOT_FOUND'; end if;
  return jsonb_build_object('ok',true,'channel_id',p_channel_id,'boosts_unrestrict',v_value);
end;
$$;

create or replace function public.hoviyat_submit_chat_join_request(p_token text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_inv public.hoviyat_chat_invite_links;
  v_member boolean;
  v_join_required boolean;
  v_request_id uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  select * into v_inv from public.hoviyat_chat_invite_links where token=p_token for update;
  if v_inv.id is null or v_inv.revoked_at is not null then raise exception 'INVITE_INVALID'; end if;
  if v_inv.expires_at is not null and v_inv.expires_at<=now() then raise exception 'INVITE_EXPIRED'; end if;
  if v_inv.usage_limit is not null and v_inv.usage_count>=v_inv.usage_limit then raise exception 'INVITE_USAGE_LIMIT_REACHED'; end if;

  if exists(select 1 from public.hoviyat_chat_member_restrictions r
    where r.chat_type=v_inv.chat_type and r.chat_id=v_inv.chat_id and r.user_id=v_uid
      and coalesce((r.rights->>'view_messages')::boolean,false)
      and (r.until_at is null or r.until_at>now())) then
    raise exception 'INVITE_USER_BANNED' using errcode='42501';
  end if;

  if v_inv.chat_type='group' then
    select v_uid=any(members),join_approval into v_member,v_join_required from public.groups where id=v_inv.chat_id for update;
  else
    select v_uid=any(subscribers),join_approval into v_member,v_join_required from public.channels where id=v_inv.chat_id for update;
  end if;
  if v_member is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if v_member then return jsonb_build_object('status','already_member','chat_type',v_inv.chat_type,'chat_id',v_inv.chat_id); end if;

  if v_inv.request_needed or coalesce(v_join_required,false) then
    select id into v_request_id from public.hoviyat_chat_join_requests
      where chat_type=v_inv.chat_type and chat_id=v_inv.chat_id and user_id=v_uid and status='pending';
    if v_request_id is null then
      insert into public.hoviyat_chat_join_requests(chat_type,chat_id,user_id,invite_id)
      values(v_inv.chat_type,v_inv.chat_id,v_uid,v_inv.id) returning id into v_request_id;
    end if;
    return jsonb_build_object('status','pending','request_id',v_request_id);
  end if;

  if v_inv.chat_type='group' then
    update public.groups set members=case when v_uid=any(members) then members else members||v_uid end where id=v_inv.chat_id;
  else
    update public.channels set subscribers=case when v_uid=any(subscribers) then subscribers else subscribers||v_uid end where id=v_inv.chat_id;
  end if;
  insert into public.hoviyat_chat_join_requests(chat_type,chat_id,user_id,invite_id,status,reviewed_at,reviewed_by)
  values(v_inv.chat_type,v_inv.chat_id,v_uid,v_inv.id,'approved',now(),v_uid)
  on conflict do nothing;
  update public.hoviyat_chat_invite_links set usage_count=usage_count+1 where id=v_inv.id;
  return jsonb_build_object('status','joined','chat_type',v_inv.chat_type,'chat_id',v_inv.chat_id);
end;
$$;

create or replace function public.hoviyat_review_chat_join_request(p_request_id uuid,p_approved boolean)
returns jsonb
language plpgsql
security definer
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
  if not private.hoviyat_can_manage_chat(v_req.chat_type,v_req.chat_id,v_uid,'invite_users') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  if p_approved and exists(select 1 from public.hoviyat_chat_member_restrictions r
    where r.chat_type=v_req.chat_type and r.chat_id=v_req.chat_id and r.user_id=v_req.user_id
      and coalesce((r.rights->>'view_messages')::boolean,false)
      and (r.until_at is null or r.until_at>now())) then
    raise exception 'JOIN_REQUEST_USER_BANNED' using errcode='42501';
  end if;

  if p_approved then
    if v_req.chat_type='group' then
      update public.groups set members=case when v_req.user_id=any(members) then members else members||v_req.user_id end where id=v_req.chat_id;
    else
      update public.channels set subscribers=case when v_req.user_id=any(subscribers) then subscribers else subscribers||v_req.user_id end where id=v_req.chat_id;
    end if;
    if v_req.invite_id is not null then update public.hoviyat_chat_invite_links set usage_count=usage_count+1 where id=v_req.invite_id; end if;
  end if;
  update public.hoviyat_chat_join_requests set status=case when p_approved then 'approved' else 'rejected' end,
    reviewed_at=now(),reviewed_by=v_uid where id=p_request_id;
  return jsonb_build_object('ok',true,'approved',p_approved,'user_id',v_req.user_id);
end;
$$;

revoke all on function public.hoviyat_set_discussion_group(text,uuid,uuid) from public,anon;
revoke all on function public.hoviyat_set_channel_boost_restriction_threshold(uuid,integer) from public,anon;
grant execute on function public.hoviyat_set_discussion_group(text,uuid,uuid) to authenticated;
grant execute on function public.hoviyat_set_channel_boost_restriction_threshold(uuid,integer) to authenticated;
