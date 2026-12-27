-- Keep add_group_member/remove_group_member RPCs compatible while restricting
-- member_info and unread counters to the same membership/read operation.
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
    coalesce(new.last_read,'{}'::jsonb) - v_uid::text
      = coalesce(old.last_read,'{}'::jsonb) - v_uid::text
    and coalesce(new.last_read,'{}'::jsonb) ? v_uid::text
    and coalesce(new.unread_counts,'{}'::jsonb) - v_uid::text
      = coalesce(old.unread_counts,'{}'::jsonb) - v_uid::text
    and coalesce(new.unread_counts,'{}'::jsonb)->>v_uid::text = '0';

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
           or new.members=(coalesce(old.members,'{}'::uuid[])||v_uid)
           or v_membership_add then
          v_right:=null;
        elsif v_membership_remove then
          v_right:='ban_users';
        else
          v_right:='invite_users';
        end if;
      when 'member_info' then
        if new.members is distinct from old.members then
          if new.members=array_remove(old.members,v_uid)
             or new.members=(coalesce(old.members,'{}'::uuid[])||v_uid)
             or v_membership_add then
            v_right:=null;
          elsif v_membership_remove then
            v_right:='ban_users';
          else
            v_right:='invite_users';
          end if;
        else
          raise exception 'GROUP_MEMBER_INFO_IS_MEMBERSHIP_MANAGED' using errcode='42501';
        end if;
      when 'last_read' then
        if v_self_read_update then v_right:=null;
        else raise exception 'GROUP_READ_MARKER_MUST_BE_SELF_ONLY' using errcode='42501';
        end if;
      when 'unread_counts' then
        if new.members is distinct from old.members then
          if new.members=array_remove(old.members,v_uid)
             or new.members=(coalesce(old.members,'{}'::uuid[])||v_uid)
             or v_membership_add then
            v_right:=null;
          elsif v_membership_remove then
            v_right:='ban_users';
          else
            v_right:='invite_users';
          end if;
        elsif v_self_read_update then
          v_right:=null;
        elsif new.last_sender_id is distinct from v_uid
          or not exists(
             select 1 from public.group_messages m
             where m.group_id=old.id and m.sender_id=v_uid
               and m.created_at>now()-interval '2 minutes'
          ) then
          raise exception 'GROUP_UNREAD_COUNTS_ARE_SERVER_MANAGED' using errcode='42501';
        else
          v_right:=null;
        end if;
      when 'last_message','last_message_at','last_sender_id' then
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
