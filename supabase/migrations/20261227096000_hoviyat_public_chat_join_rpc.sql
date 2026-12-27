-- Public group/channel joining with approval queues and ban checks.
create or replace function public.hoviyat_join_public_chat(p_chat_type text,p_chat_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_public boolean;
  v_join_approval boolean;
  v_members uuid[];
  v_max integer;
  v_request uuid;
  v_info jsonb;
  v_unread jsonb;
  v_profile public.profiles;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null then raise exception 'INVALID_CHAT_TARGET'; end if;
  if p_chat_type='group' then
    select is_public,join_approval,members,max_members into v_public,v_join_approval,v_members,v_max
      from public.groups where id=p_chat_id for update;
  else
    select is_public,join_approval,subscribers,null::integer into v_public,v_join_approval,v_members,v_max
      from public.channels where id=p_chat_id for update;
  end if;
  if v_public is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if not v_public then raise exception 'CHAT_IS_PRIVATE_USE_INVITE';
  end if;
  if v_uid=any(coalesce(v_members,'{}'::uuid[])) then
    return jsonb_build_object('status','already_member','chat_type',p_chat_type,'chat_id',p_chat_id);
  end if;

  if exists(select 1 from public.hoviyat_chat_member_restrictions r
    where r.chat_type=p_chat_type and r.chat_id=p_chat_id and r.user_id=v_uid
      and coalesce((r.rights->>'view_messages')::boolean,false)
      and (r.until_at is null or r.until_at>now())) then
    raise exception 'USER_IS_BANNED_FROM_CHAT' using errcode='42501';
  end if;
  if p_chat_type='group' and exists(
    select 1 from public.group_member_moderation m
    where m.group_id=p_chat_id and m.user_id=v_uid and m.banned_until>now()
  ) then raise exception 'USER_IS_BANNED_FROM_GROUP' using errcode='42501'; end if;

  if coalesce(v_join_approval,false) then
    select id into v_request from public.hoviyat_chat_join_requests
      where chat_type=p_chat_type and chat_id=p_chat_id and user_id=v_uid and status='pending';
    if v_request is null then
      insert into public.hoviyat_chat_join_requests(chat_type,chat_id,user_id)
        values(p_chat_type,p_chat_id,v_uid) returning id into v_request;
    end if;
    return jsonb_build_object('status','pending','request_id',v_request);
  end if;

  if v_max is not null and cardinality(coalesce(v_members,'{}'::uuid[]))>=v_max then
    raise exception 'CHAT_MAX_MEMBERS_REACHED';
  end if;

  if p_chat_type='group' then
    select * into v_profile from public.profiles where id=v_uid;
    v_info:=jsonb_build_object(v_uid::text,jsonb_build_object('username',v_profile.username,
      'displayName',v_profile.display_name,'photoURL',coalesce(v_profile.photo_url,'')));
    v_unread:=jsonb_build_object(v_uid::text,0);
    update public.groups set
      members=coalesce(members,'{}'::uuid[])||v_uid,
      member_info=coalesce(member_info,'{}'::jsonb)||v_info,
      unread_counts=coalesce(unread_counts,'{}'::jsonb)||v_unread
    where id=p_chat_id;
  else
    update public.channels set subscribers=coalesce(subscribers,'{}'::uuid[])||v_uid where id=p_chat_id;
  end if;
  return jsonb_build_object('status','joined','chat_type',p_chat_type,'chat_id',p_chat_id);
end;
$$;

revoke all on function public.hoviyat_join_public_chat(text,uuid) from public,anon;
grant execute on function public.hoviyat_join_public_chat(text,uuid) to authenticated;
