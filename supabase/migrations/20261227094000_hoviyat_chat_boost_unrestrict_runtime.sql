-- Persist the existing "Do not restrict boosters" threshold for both HOVIYAT groups
-- and channels, and expose authoritative user/target boost state to the native manager.
alter table public.groups
  add column if not exists boosts_to_unblock_restrictions integer not null default 0
    check (boosts_to_unblock_restrictions between 0 and 100000);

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
  v_self_read_update boolean;
  v_membership_add boolean;
  v_membership_remove boolean;
begin
  if coalesce(auth.role(),'')='service_role' or coalesce(public.is_admin(),false) then return new; end if;
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if v_uid=old.owner_id then return new; end if;

  v_membership_add := old.members <@ new.members
    and cardinality(new.members)=coalesce(cardinality(old.members),0)+1
    and coalesce((old.permissions->>'add_users')::boolean,true);
  v_membership_remove := cardinality(new.members)<cardinality(old.members);
  v_self_read_update :=
    coalesce(new.last_read,'{}'::jsonb) - v_uid::text = coalesce(old.last_read,'{}'::jsonb) - v_uid::text
    and coalesce(new.last_read,'{}'::jsonb) ? v_uid::text
    and coalesce(new.unread_counts,'{}'::jsonb) - v_uid::text = coalesce(old.unread_counts,'{}'::jsonb) - v_uid::text
    and coalesce(new.unread_counts,'{}'::jsonb)->>v_uid::text='0';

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
           'allowed_reactions','reactions_limit','paid_reactions_enabled','sticker_set','emoji_set',
           'boosts_to_unblock_restrictions' then v_right:='change_permissions';
      when 'admins' then v_right:='add_admins';
      when 'members' then
        if new.members=array_remove(old.members,v_uid)
           or new.members=(coalesce(old.members,'{}'::uuid[])||v_uid)
           or v_membership_add then v_right:=null;
        elsif v_membership_remove then v_right:='ban_users';
        else v_right:='invite_users';
        end if;
      when 'member_info' then
        if new.members is distinct from old.members then
          if new.members=array_remove(old.members,v_uid)
             or new.members=(coalesce(old.members,'{}'::uuid[])||v_uid)
             or v_membership_add then v_right:=null;
          elsif v_membership_remove then v_right:='ban_users';
          else v_right:='invite_users';
          end if;
        else raise exception 'GROUP_MEMBER_INFO_IS_MEMBERSHIP_MANAGED' using errcode='42501';
        end if;
      when 'last_read' then
        if v_self_read_update then v_right:=null;
        else raise exception 'GROUP_READ_MARKER_MUST_BE_SELF_ONLY' using errcode='42501';
        end if;
      when 'unread_counts' then
        if new.members is distinct from old.members then
          if new.members=array_remove(old.members,v_uid)
             or new.members=(coalesce(old.members,'{}'::uuid[])||v_uid)
             or v_membership_add then v_right:=null;
          elsif v_membership_remove then v_right:='ban_users';
          else v_right:='invite_users';
          end if;
        elsif v_self_read_update then v_right:=null;
        elsif new.last_sender_id is distinct from v_uid
          or not exists(select 1 from public.group_messages m where m.group_id=old.id and m.sender_id=v_uid and m.created_at>now()-interval '2 minutes') then
          raise exception 'GROUP_UNREAD_COUNTS_ARE_SERVER_MANAGED' using errcode='42501';
        else v_right:=null;
        end if;
      when 'last_message','last_message_at','last_sender_id' then
        if new.last_sender_id is distinct from v_uid
          or not exists(select 1 from public.group_messages m where m.group_id=old.id and m.sender_id=v_uid and m.created_at>now()-interval '2 minutes') then
          raise exception 'GROUP_MESSAGE_METADATA_IS_SERVER_MANAGED' using errcode='42501';
        end if;
        v_right:=null;
      when 'is_blocked','blocked_reason','blocked_at','owner_id' then
        raise exception 'SYSTEM_ADMIN_REQUIRED_FOR_GROUP_FIELD|%',v_key using errcode='42501';
      else raise exception 'UNSUPPORTED_GROUP_ROW_FIELD|%',v_key using errcode='42501';
    end case;
    if v_right is not null and not private.hoviyat_can_manage_chat('group',old.id,v_uid,v_right) then
      raise exception 'GROUP_PERMISSION_DENIED|%|%',v_key,v_right using errcode='42501';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function public.hoviyat_set_chat_boost_restriction_threshold(
  p_chat_type text,p_chat_id uuid,p_boosts integer
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare v_uid uuid:=auth.uid(); v_value integer:=greatest(0,least(100000,coalesce(p_boosts,0)));
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') then raise exception 'INVALID_CHAT_TYPE'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'change_permissions') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  if p_chat_type='group' then
    update public.groups set boosts_to_unblock_restrictions=v_value where id=p_chat_id;
  else
    update public.channels set boosts_to_unblock_restrictions=v_value where id=p_chat_id;
  end if;
  if not found then raise exception 'CHAT_NOT_FOUND'; end if;
  return jsonb_build_object('ok',true,'chat_type',p_chat_type,'chat_id',p_chat_id,'boosts_unrestrict',v_value);
end;
$$;

create or replace function public.get_hoviyat_my_chat_boost_state(
  p_target_type text,p_target_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_threshold integer:=0;
  v_total bigint:=0;
  v_mine bigint:=0;
  v_restricted text[]:='{}'::text[];
  v_visible boolean:=false;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_target_type not in ('group','channel') or p_target_id is null then raise exception 'INVALID_BOOST_TARGET'; end if;
  if p_target_type='group' then
    select boosts_to_unblock_restrictions,(v_uid=owner_id or v_uid=any(members) or is_public)
      into v_threshold,v_visible from public.groups where id=p_target_id;
  else
    select boosts_to_unblock_restrictions,(v_uid=owner_id or v_uid=any(subscribers) or is_public)
      into v_threshold,v_visible from public.channels where id=p_target_id;
  end if;
  if v_visible is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if not v_visible then raise exception 'CHAT_NOT_FOUND_OR_FORBIDDEN' using errcode='42501'; end if;

  select count(*) into v_total from public.hoviyat_boosts
    where target_type=p_target_type and target_id=p_target_id and starts_at<=now() and expires_at>now();
  select count(*) into v_mine from public.hoviyat_boosts
    where target_type=p_target_type and target_id=p_target_id and purchaser_id=v_uid
      and starts_at<=now() and expires_at>now();

  select coalesce(array_agg(distinct action),'{}'::text[]) into v_restricted
  from (
    select key as action
    from public.hoviyat_chat_member_restrictions r
    cross join lateral jsonb_each(r.rights) e
    where r.chat_type=p_target_type and r.chat_id=p_target_id and r.user_id=v_uid
      and (r.until_at is null or r.until_at>now()) and e.value='true'::jsonb
    union all
    select 'view_messages' where p_target_type='group' and exists(
      select 1 from public.group_member_moderation m
      where m.group_id=p_target_id and m.user_id=v_uid and m.banned_until>now()
    )
    union all
    select 'send_messages' where p_target_type='group' and exists(
      select 1 from public.group_member_moderation m
      where m.group_id=p_target_id and m.user_id=v_uid and (
        (m.muted_until is not null and m.muted_until>now()) or
        (m.restricted_until is not null and m.restricted_until>now() and not coalesce((m.permissions->>'send_messages')::boolean,false))
      )
    )
  ) restricted;
  return jsonb_build_object(
    'boosts_unrestrict',coalesce(v_threshold,0),
    'boosts_applied',v_mine,
    'active_boosts',v_total,
    'restricted_actions',to_jsonb(v_restricted)
  );
end;
$$;

revoke all on function public.hoviyat_set_chat_boost_restriction_threshold(text,uuid,integer) from public,anon;
revoke all on function public.get_hoviyat_my_chat_boost_state(text,uuid) from public,anon;
grant execute on function public.hoviyat_set_chat_boost_restriction_threshold(text,uuid,integer) to authenticated;
grant execute on function public.get_hoviyat_my_chat_boost_state(text,uuid) to authenticated;
