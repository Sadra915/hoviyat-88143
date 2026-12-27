-- Route multi-member additions through one server-authorized HOVIYAT RPC.
create or replace function public.add_group_member(p_group_id uuid,p_uid uuid)
returns public.groups
language plpgsql
security definer
set search_path=public,private,pg_catalog
as $$
declare
  v_actor uuid:=auth.uid();
  v_group public.groups;
  v_profile public.profiles;
begin
  if v_actor is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_uid is null then raise exception 'INVALID_MEMBER_ID'; end if;
  select * into v_group from public.groups where id=p_group_id for update;
  if not found then raise exception 'GROUP_NOT_FOUND'; end if;

  if v_actor<>v_group.owner_id and not (v_actor=any(coalesce(v_group.admins,'{}'::uuid[]))) then
    if not (v_actor=any(coalesce(v_group.members,'{}'::uuid[]))) then raise exception 'GROUP_ACCESS_DENIED' using errcode='42501'; end if;
    if not coalesce((v_group.permissions->>'add_users')::boolean,true) then raise exception 'GROUP_ADD_USERS_DISABLED' using errcode='42501'; end if;
    if not private.user_action_allowed(v_actor,'add_users') then raise exception 'ACCOUNT_ADD_USERS_RESTRICTED' using errcode='42501'; end if;
  elsif v_actor<>v_group.owner_id
    and not private.hoviyat_can_manage_chat('group',p_group_id,v_actor,'invite_users') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;

  if not exists(select 1 from public.profiles where id=p_uid) then raise exception 'USER_NOT_FOUND'; end if;
  if p_uid=any(coalesce(v_group.members,'{}'::uuid[])) then return v_group; end if;
  if v_group.max_members is not null and cardinality(coalesce(v_group.members,'{}'::uuid[]))>=v_group.max_members then
    raise exception 'GROUP_MAX_MEMBERS_REACHED';
  end if;
  if exists(select 1 from public.group_member_moderation m where m.group_id=p_group_id and m.user_id=p_uid and m.banned_until>now())
     or exists(select 1 from public.hoviyat_chat_member_restrictions r where r.chat_type='group' and r.chat_id=p_group_id and r.user_id=p_uid
       and coalesce((r.rights->>'view_messages')::boolean,false) and (r.until_at is null or r.until_at>now())) then
    raise exception 'USER_IS_BANNED_FROM_GROUP' using errcode='42501';
  end if;
  select * into v_profile from public.profiles where id=p_uid;
  update public.groups set
    members=array_append(coalesce(members,'{}'::uuid[]),p_uid),
    member_info=jsonb_set(coalesce(member_info,'{}'::jsonb),array[p_uid::text],
      jsonb_build_object('username',v_profile.username,'displayName',v_profile.display_name,'photoURL',coalesce(v_profile.photo_url,'')),true),
    unread_counts=jsonb_set(coalesce(unread_counts,'{}'::jsonb),array[p_uid::text],'0'::jsonb,true)
  where id=p_group_id returning * into v_group;
  return v_group;
end;
$$;

create or replace function public.hoviyat_add_chat_members(
  p_chat_type text,p_chat_id uuid,p_user_ids uuid[]
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_target uuid;
  v_added uuid[]:='{}'::uuid[];
  v_count integer:=0;
  v_current uuid[];
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null then raise exception 'INVALID_CHAT_TARGET'; end if;
  if coalesce(cardinality(p_user_ids),0)=0 or cardinality(p_user_ids)>50 then raise exception 'INVALID_MEMBER_BATCH_SIZE'; end if;
  if p_chat_type='group' then
    select members into v_current from public.groups where id=p_chat_id for update;
    if v_current is null then raise exception 'GROUP_NOT_FOUND'; end if;
    if v_uid<> (select owner_id from public.groups where id=p_chat_id)
       and not private.hoviyat_can_manage_chat('group',p_chat_id,v_uid,'invite_users') then
      if not (v_uid=any(v_current)) or not exists(select 1 from public.groups g where g.id=p_chat_id and coalesce((g.permissions->>'add_users')::boolean,true)) then
        raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
      end if;
      if not private.user_action_allowed(v_uid,'add_users') then raise exception 'ACCOUNT_ADD_USERS_RESTRICTED' using errcode='42501'; end if;
    end if;
    foreach v_target in array p_user_ids loop
      if v_target is null or v_target=v_uid then continue; end if;
      perform public.add_group_member(p_chat_id,v_target);
      if not (v_target=any(v_current)) then v_added:=array_append(v_added,v_target); v_count:=v_count+1; end if;
      select members into v_current from public.groups where id=p_chat_id;
    end loop;
  else
    if not private.hoviyat_can_manage_chat('channel',p_chat_id,v_uid,'invite_users') then
      raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
    end if;
    select subscribers into v_current from public.channels where id=p_chat_id for update;
    if v_current is null then raise exception 'CHANNEL_NOT_FOUND'; end if;
    foreach v_target in array p_user_ids loop
      if v_target is null or v_target=v_uid or v_target=any(v_current) then continue; end if;
      if not exists(select 1 from public.profiles where id=v_target) then raise exception 'USER_NOT_FOUND'; end if;
      if exists(select 1 from public.hoviyat_chat_member_restrictions r where r.chat_type='channel' and r.chat_id=p_chat_id and r.user_id=v_target
         and coalesce((r.rights->>'view_messages')::boolean,false) and (r.until_at is null or r.until_at>now())) then
        raise exception 'USER_IS_BANNED_FROM_CHANNEL' using errcode='42501';
      end if;
      update public.channels set subscribers=array_append(coalesce(subscribers,'{}'::uuid[]),v_target) where id=p_chat_id;
      v_current:=array_append(v_current,v_target);
      v_added:=array_append(v_added,v_target);
      v_count:=v_count+1;
    end loop;
  end if;
  return jsonb_build_object('ok',true,'added_user_ids',to_jsonb(v_added),'added_count',v_count);
end;
$$;

revoke all on function public.hoviyat_add_chat_members(text,uuid,uuid[]) from public,anon;
grant execute on function public.hoviyat_add_chat_members(text,uuid,uuid[]) to authenticated;
