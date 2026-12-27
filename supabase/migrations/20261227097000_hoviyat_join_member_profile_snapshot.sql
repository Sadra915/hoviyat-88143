-- Persist the existing profile snapshot fields when invite/public join requests are accepted.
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
  v_max integer;
  v_profile public.profiles;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  select * into v_inv from public.hoviyat_chat_invite_links where token=p_token for update;
  if v_inv.id is null or v_inv.revoked_at is not null then raise exception 'INVITE_INVALID'; end if;
  if v_inv.expires_at is not null and v_inv.expires_at<=now() then raise exception 'INVITE_EXPIRED'; end if;
  if v_inv.usage_limit is not null and v_inv.usage_count>=v_inv.usage_limit then raise exception 'INVITE_USAGE_LIMIT_REACHED'; end if;
  if exists(select 1 from public.hoviyat_chat_member_restrictions r where r.chat_type=v_inv.chat_type
    and r.chat_id=v_inv.chat_id and r.user_id=v_uid
    and coalesce((r.rights->>'view_messages')::boolean,false)
    and (r.until_at is null or r.until_at>now())) then
    raise exception 'INVITE_USER_BANNED' using errcode='42501';
  end if;
  if v_inv.chat_type='group' then
    if exists(select 1 from public.group_member_moderation m where m.group_id=v_inv.chat_id and m.user_id=v_uid and m.banned_until>now()) then
      raise exception 'INVITE_USER_BANNED' using errcode='42501';
    end if;
    select v_uid=any(members),join_approval,max_members into v_member,v_join_required,v_max
      from public.groups where id=v_inv.chat_id for update;
  else
    select v_uid=any(subscribers),join_approval,null::integer into v_member,v_join_required,v_max
      from public.channels where id=v_inv.chat_id for update;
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
  if v_max is not null then
    if (select cardinality(members) from public.groups where id=v_inv.chat_id)>=v_max then raise exception 'CHAT_MAX_MEMBERS_REACHED'; end if;
  end if;
  if v_inv.chat_type='group' then
    select * into v_profile from public.profiles where id=v_uid;
    update public.groups set
      members=case when v_uid=any(members) then members else coalesce(members,'{}'::uuid[])||v_uid end,
      member_info=jsonb_set(coalesce(member_info,'{}'::jsonb),array[v_uid::text],
        jsonb_build_object('username',v_profile.username,'displayName',v_profile.display_name,'photoURL',coalesce(v_profile.photo_url,'')),true),
      unread_counts=jsonb_set(coalesce(unread_counts,'{}'::jsonb),array[v_uid::text],'0'::jsonb,true)
    where id=v_inv.chat_id;
  else
    update public.channels set subscribers=case when v_uid=any(subscribers) then subscribers else coalesce(subscribers,'{}'::uuid[])||v_uid end
      where id=v_inv.chat_id;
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
  v_profile public.profiles;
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
      if exists(select 1 from public.group_member_moderation m where m.group_id=v_req.chat_id and m.user_id=v_req.user_id and m.banned_until>now()) then
        raise exception 'JOIN_REQUEST_USER_BANNED' using errcode='42501';
      end if;
      select * into v_profile from public.profiles where id=v_req.user_id;
      update public.groups set
        members=case when v_req.user_id=any(members) then members else coalesce(members,'{}'::uuid[])||v_req.user_id end,
        member_info=jsonb_set(coalesce(member_info,'{}'::jsonb),array[v_req.user_id::text],
          jsonb_build_object('username',v_profile.username,'displayName',v_profile.display_name,'photoURL',coalesce(v_profile.photo_url,'')),true),
        unread_counts=jsonb_set(coalesce(unread_counts,'{}'::jsonb),array[v_req.user_id::text],'0'::jsonb,true)
      where id=v_req.chat_id;
    else
      update public.channels set subscribers=case when v_req.user_id=any(subscribers) then subscribers else coalesce(subscribers,'{}'::uuid[])||v_req.user_id end where id=v_req.chat_id;
    end if;
    if v_req.invite_id is not null then update public.hoviyat_chat_invite_links set usage_count=usage_count+1 where id=v_req.invite_id; end if;
  end if;
  update public.hoviyat_chat_join_requests set status=case when p_approved then 'approved' else 'rejected' end,
    reviewed_at=now(),reviewed_by=v_uid where id=p_request_id;
  return jsonb_build_object('ok',true,'approved',p_approved,'user_id',v_req.user_id);
end;
$$;
