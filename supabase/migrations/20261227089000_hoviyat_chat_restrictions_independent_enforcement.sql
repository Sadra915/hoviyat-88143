-- Keep chat moderation inside the chat-owner authorization domain.
-- The old group_moderation_action also requires platform-system-admin privilege,
-- which must not be granted to ordinary group owners. The HOVIYAT restrictions table
-- and BEFORE INSERT guards are the enforcement source for this API.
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
  v_empty := p_rights='{}'::jsonb or not exists(select 1 from jsonb_each(p_rights) e where e.value='true'::jsonb);

  if p_chat_type='group' then
    select members into v_members from public.groups where id=p_chat_id for update;
  else
    select subscribers into v_members from public.channels where id=p_chat_id for update;
  end if;
  if v_members is null then raise exception 'CHAT_NOT_FOUND'; end if;
  v_is_member := p_user_id=any(v_members);

  if v_empty then
    delete from public.hoviyat_chat_member_restrictions
      where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
    return jsonb_build_object('ok',true,'restricted',false,'user_id',p_user_id);
  end if;

  if not v_is_member and not exists(
    select 1 from public.hoviyat_chat_member_restrictions
    where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id
  ) then raise exception 'TARGET_IS_NOT_A_MEMBER'; end if;

  insert into public.hoviyat_chat_member_restrictions(chat_type,chat_id,user_id,rights,until_at,reason,updated_by)
  values(p_chat_type,p_chat_id,p_user_id,p_rights,p_until_at,left(coalesce(p_reason,''),1000),v_uid)
  on conflict(chat_type,chat_id,user_id) do update
    set rights=excluded.rights,until_at=excluded.until_at,reason=excluded.reason,updated_by=v_uid,updated_at=now();

  if coalesce((p_rights->>'view_messages')::boolean,false) then
    if p_chat_type='group' then
      update public.groups set members=array_remove(members,p_user_id),admins=array_remove(admins,p_user_id) where id=p_chat_id;
    else
      update public.channels set subscribers=array_remove(subscribers,p_user_id),admins=array_remove(admins,p_user_id) where id=p_chat_id;
    end if;
    delete from public.hoviyat_chat_admin_rights where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
  end if;

  return jsonb_build_object('ok',true,'restricted',true,'until_at',p_until_at,'user_id',p_user_id);
end;
$$;
