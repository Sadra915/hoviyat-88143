create or replace function public.hoviyat_remove_chat_member(
  p_chat_type text,p_chat_id uuid,p_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_owner uuid;
  v_admins uuid[];
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null or p_user_id is null then
    raise exception 'INVALID_MEMBER_REMOVAL'; end if;

  if p_chat_type='group' then
    select owner_id,admins into v_owner,v_admins from public.groups where id=p_chat_id for update;
  else
    select owner_id,admins into v_owner,v_admins from public.channels where id=p_chat_id for update;
  end if;
  if v_owner is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if v_owner=p_user_id then raise exception 'CHAT_OWNER_CANNOT_BE_REMOVED'; end if;

  if v_uid<>p_user_id
     and not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'ban_users') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  -- Self-leaving administrators may leave; demoting/removing somebody else still needs add_admins.
  if v_uid<>p_user_id
     and p_user_id=any(coalesce(v_admins,'{}'::uuid[]))
     and not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'add_admins') then
    raise exception 'CHAT_ADMIN_REMOVAL_REQUIRES_ADD_ADMINS' using errcode='42501';
  end if;

  if p_chat_type='group' then
    update public.groups
      set members=array_remove(members,p_user_id),
          admins=array_remove(admins,p_user_id),
          member_info=coalesce(member_info,'{}'::jsonb)-p_user_id::text,
          unread_counts=coalesce(unread_counts,'{}'::jsonb)-p_user_id::text
    where id=p_chat_id;
  else
    update public.channels
      set subscribers=array_remove(subscribers,p_user_id),
          admins=array_remove(admins,p_user_id)
    where id=p_chat_id;
  end if;
  delete from public.hoviyat_chat_admin_rights where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
  delete from public.hoviyat_chat_member_restrictions where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
  return jsonb_build_object('ok',true,'removed_user_id',p_user_id,'self_leave',v_uid=p_user_id);
end;
$$;

create or replace function public.unsubscribe_channel(p_channel_id uuid)
returns void
language plpgsql
security definer
set search_path=''
as $$
declare v_uid uuid:=(select auth.uid());
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  perform public.hoviyat_remove_chat_member('channel',p_channel_id,v_uid);
end;
$$;
revoke all on function public.unsubscribe_channel(uuid) from public,anon;
grant execute on function public.unsubscribe_channel(uuid) to authenticated;
