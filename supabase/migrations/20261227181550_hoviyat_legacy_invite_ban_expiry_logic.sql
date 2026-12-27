create or replace function public.join_group_by_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_group public.groups;
  v_request uuid;
  v_member_count integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if length(trim(coalesce(p_code,'')))<8 or length(trim(coalesce(p_code,'')))>128 then
    raise exception 'INVALID_GROUP_INVITE_CODE' using errcode='22023';
  end if;

  select * into v_group
  from public.groups g
  where g.invite_code=trim(p_code) and not g.is_blocked
  for update;
  if v_group.id is null then raise exception 'GROUP_INVITE_INVALID_OR_REVOKED' using errcode='22023'; end if;
  if v_uid=any(coalesce(v_group.members,'{}'::uuid[])) then
    return jsonb_build_object('status','already_member','id',v_group.id);
  end if;

  if exists(
    select 1 from public.hoviyat_chat_member_restrictions r
    where r.chat_type='group' and r.chat_id=v_group.id and r.user_id=v_uid
      and coalesce((r.rights->>'view_messages')::boolean,false)
      and (r.until_at is null or r.until_at>now())
  ) or exists(
    select 1 from public.group_member_moderation gm
    where gm.group_id=v_group.id and gm.user_id=v_uid
      and gm.banned_until is not null and gm.banned_until>now()
  ) then
    raise exception 'GROUP_REJOIN_BLOCKED' using errcode='42501';
  end if;

  select cardinality(coalesce(v_group.members,'{}'::uuid[])) into v_member_count;
  if v_group.max_members is not null and v_member_count>=v_group.max_members then
    raise exception 'GROUP_MEMBER_LIMIT_REACHED' using errcode='22023';
  end if;

  if v_group.join_approval then
    select r.id into v_request
    from public.hoviyat_chat_join_requests r
    where r.chat_type='group' and r.chat_id=v_group.id and r.user_id=v_uid and r.status='pending'
    limit 1;
    if v_request is null then
      insert into public.hoviyat_chat_join_requests(chat_type,chat_id,user_id,status)
      values('group',v_group.id,v_uid,'pending')
      returning id into v_request;
    end if;
    return jsonb_build_object('status','pending','id',v_group.id,'request_id',v_request);
  end if;

  update public.groups
  set members=coalesce(members,'{}'::uuid[])||v_uid
  where id=v_group.id;
  return jsonb_build_object('status','joined','id',v_group.id);
end;
$$;
revoke all on function public.join_group_by_code(text) from public,anon;
grant execute on function public.join_group_by_code(text) to authenticated;
