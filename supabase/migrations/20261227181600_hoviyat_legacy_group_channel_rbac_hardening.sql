-- Close legacy permission bypasses by routing all existing UI actions through HOVIYAT RBAC.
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

  -- Self-leave is allowed; removing another member requires ban_users.
  if v_uid<>p_user_id
     and not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'ban_users') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  -- Removing/demoting an administrator also requires add_admins.
  if p_user_id=any(coalesce(v_admins,'{}'::uuid[]))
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

create or replace function public.remove_group_member(p_group_id uuid,p_uid uuid)
returns void
language plpgsql
security definer
set search_path=''
as $$
begin
  perform public.hoviyat_remove_chat_member('group',p_group_id,p_uid);
end;
$$;

create or replace function public.promote_group_admin(p_group_id uuid,p_uid uuid)
returns void
language plpgsql
security definer
set search_path=''
as $$
begin
  perform public.hoviyat_set_chat_admin(
    'group',p_group_id,p_uid,
    jsonb_build_object(
      'change_info',true,'delete_messages',true,'ban_users',true,'invite_users',true,
      'pin_messages',true,'add_admins',true,'manage_call',true,'manage_topics',true,
      'post_messages',true,'edit_messages',true,'post_stories',true,'edit_stories',true,
      'delete_stories',true,'manage_direct_messages',true
    ),
    ''
  );
end;
$$;

create or replace function public.promote_channel_admin(p_channel_id uuid,p_uid uuid)
returns void
language plpgsql
security definer
set search_path=''
as $$
begin
  perform public.hoviyat_set_chat_admin(
    'channel',p_channel_id,p_uid,
    jsonb_build_object(
      'change_info',true,'post_messages',true,'edit_messages',true,'delete_messages',true,
      'ban_users',true,'invite_users',true,'pin_messages',true,'add_admins',true,
      'manage_call',true,'manage_topics',true,'post_stories',true,'edit_stories',true,
      'delete_stories',true,'manage_direct_messages',true
    ),
    ''
  );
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
  v_admins uuid[];
  v_empty boolean;
  v_is_member boolean;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null or p_user_id is null or jsonb_typeof(p_rights)<>'object' then
    raise exception 'INVALID_RESTRICTION_INPUT' using errcode='22023';
  end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'ban_users') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;

  if p_chat_type='group' then
    select members,admins into v_members,v_admins from public.groups where id=p_chat_id for update;
  else
    select subscribers,admins into v_members,v_admins from public.channels where id=p_chat_id for update;
  end if;
  if v_members is null then raise exception 'CHAT_NOT_FOUND'; end if;
  v_is_member:=p_user_id=any(v_members);
  v_empty:=p_rights='{}'::jsonb or not exists(select 1 from jsonb_each(p_rights) e where e.value='true'::jsonb);

  if v_empty then
    delete from public.hoviyat_chat_member_restrictions
      where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
    return jsonb_build_object('ok',true,'restricted',false,'user_id',p_user_id);
  end if;
  if not v_is_member and not exists(
    select 1 from public.hoviyat_chat_member_restrictions
    where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id
  ) then raise exception 'TARGET_IS_NOT_A_MEMBER'; end if;

  if coalesce((p_rights->>'view_messages')::boolean,false)
     and p_user_id=any(coalesce(v_admins,'{}'::uuid[]))
     and not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'add_admins') then
    raise exception 'CHAT_ADMIN_REMOVAL_REQUIRES_ADD_ADMINS' using errcode='42501';
  end if;

  insert into public.hoviyat_chat_member_restrictions(chat_type,chat_id,user_id,rights,until_at,reason,updated_by)
  values(p_chat_type,p_chat_id,p_user_id,p_rights,p_until_at,left(coalesce(p_reason,''),1000),v_uid)
  on conflict(chat_type,chat_id,user_id) do update
    set rights=excluded.rights,until_at=excluded.until_at,reason=excluded.reason,updated_by=v_uid,updated_at=now();

  if coalesce((p_rights->>'view_messages')::boolean,false) then
    if p_chat_type='group' then
      update public.groups set members=array_remove(members,p_user_id),admins=array_remove(admins,p_user_id),
        member_info=coalesce(member_info,'{}'::jsonb)-p_user_id::text,
        unread_counts=coalesce(unread_counts,'{}'::jsonb)-p_user_id::text
      where id=p_chat_id;
    else
      update public.channels set subscribers=array_remove(subscribers,p_user_id),admins=array_remove(admins,p_user_id)
      where id=p_chat_id;
    end if;
    delete from public.hoviyat_chat_admin_rights where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
  end if;
  return jsonb_build_object('ok',true,'restricted',true,'until_at',p_until_at,'user_id',p_user_id);
end;
$$;

-- Retire direct client access to the legacy RPCs that return full group rows or bypass modern rights.
revoke all on function public.add_group_member(uuid,uuid) from public,anon,authenticated;
revoke all on function public.subscribe_channel(uuid) from public,anon,authenticated;
revoke all on function public.remove_group_member(uuid,uuid) from public,anon;
revoke all on function public.promote_group_admin(uuid,uuid) from public,anon;
revoke all on function public.promote_channel_admin(uuid,uuid) from public,anon;
grant execute on function public.remove_group_member(uuid,uuid) to authenticated;
grant execute on function public.promote_group_admin(uuid,uuid) to authenticated;
grant execute on function public.promote_channel_admin(uuid,uuid) to authenticated;
