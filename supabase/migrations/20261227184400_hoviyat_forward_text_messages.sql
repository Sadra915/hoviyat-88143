alter table public.chat_messages
  add column if not exists forwarded_from_peer_id bigint,
  add column if not exists forwarded_from_message_id uuid,
  add column if not exists forwarded_from_sender_id uuid references auth.users(id) on delete set null,
  add column if not exists forwarded_from_sender_name text,
  add column if not exists forwarded_at timestamptz;
alter table public.group_messages
  add column if not exists forwarded_from_peer_id bigint,
  add column if not exists forwarded_from_message_id uuid,
  add column if not exists forwarded_from_sender_id uuid references auth.users(id) on delete set null,
  add column if not exists forwarded_from_sender_name text,
  add column if not exists forwarded_at timestamptz;
alter table public.channel_posts
  add column if not exists forwarded_from_peer_id bigint,
  add column if not exists forwarded_from_message_id uuid,
  add column if not exists forwarded_from_sender_id uuid references auth.users(id) on delete set null,
  add column if not exists forwarded_from_sender_name text,
  add column if not exists forwarded_at timestamptz;

create or replace function public.hoviyat_forward_messages(
  p_from_peer_id bigint,p_to_peer_id bigint,p_message_ids uuid[]
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_source_type text;
  v_source_entity uuid;
  v_source_id text;
  v_target_type text;
  v_target_entity uuid;
  v_target_id text;
  v_source_protected boolean:=false;
  v_sender uuid;
  v_sender_name text;
  v_body text;
  v_source_created timestamptz;
  v_new_id uuid;
  v_output jsonb:='[]'::jsonb;
  v_count integer:=0;
  v_message_id uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_from_peer_id is null or p_to_peer_id is null or p_from_peer_id=0 or p_to_peer_id=0 then
    raise exception 'INVALID_FORWARD_PEER' using errcode='22023';
  end if;
  if coalesce(cardinality(p_message_ids),0)=0 or cardinality(p_message_ids)>50 then
    raise exception 'INVALID_FORWARD_MESSAGE_BATCH' using errcode='22023';
  end if;
  if not private.user_action_allowed(v_uid,'send_messages') then
    raise exception 'ACCOUNT_SEND_MESSAGES_RESTRICTED' using errcode='42501';
  end if;

  if p_from_peer_id>0 then
    select entity_uuid into v_source_entity from public.hoviyat_peer_identity_map
    where entity_type='user' and peer_id=p_from_peer_id;
    if v_source_entity is null or v_source_entity=v_uid then raise exception 'FORWARD_SOURCE_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_source_id from public.chats c
    where c.members @> array[v_uid,v_source_entity]::uuid[] and cardinality(c.members)=2 limit 1;
    v_source_type:='private';
  else
    select entity_type,entity_uuid into v_source_type,v_source_entity
    from public.hoviyat_peer_identity_map
    where peer_id=abs(p_from_peer_id) and entity_type in ('group','channel') limit 1;
    v_source_id:=v_source_entity::text;
  end if;
  if v_source_id is null or v_source_type is null then raise exception 'FORWARD_SOURCE_NOT_FOUND' using errcode='42501'; end if;

  if v_source_type='group' then
    select content_protection into v_source_protected from public.groups
    where id=v_source_entity and v_uid=any(coalesce(members,'{}'::uuid[])) and not coalesce(is_blocked,false);
    if not found then raise exception 'FORWARD_SOURCE_ACCESS_DENIED' using errcode='42501'; end if;
  elsif v_source_type='channel' then
    select content_protection into v_source_protected from public.channels
    where id=v_source_entity and (is_public=true or v_uid=any(coalesce(subscribers,'{}'::uuid[])));
    if not found then raise exception 'FORWARD_SOURCE_ACCESS_DENIED' using errcode='42501'; end if;
  else
    v_source_protected:=false;
  end if;
  if coalesce(v_source_protected,false) then raise exception 'FORWARD_PROTECTED_CONTENT' using errcode='42501'; end if;

  if p_to_peer_id>0 then
    select entity_uuid into v_target_entity from public.hoviyat_peer_identity_map
    where entity_type='user' and peer_id=p_to_peer_id;
    if v_target_entity is null or v_target_entity=v_uid then raise exception 'FORWARD_TARGET_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_target_id from public.chats c
    where c.members @> array[v_uid,v_target_entity]::uuid[] and cardinality(c.members)=2 limit 1;
    v_target_type:='private';
  else
    select entity_type,entity_uuid into v_target_type,v_target_entity
    from public.hoviyat_peer_identity_map
    where peer_id=abs(p_to_peer_id) and entity_type in ('group','channel') limit 1;
    v_target_id:=v_target_entity::text;
  end if;
  if v_target_id is null or v_target_type is null then raise exception 'FORWARD_TARGET_NOT_FOUND' using errcode='42501'; end if;
  if v_target_type='group' and not exists(
    select 1 from public.groups g where g.id=v_target_entity
      and v_uid=any(coalesce(g.members,'{}'::uuid[])) and not coalesce(g.is_blocked,false)
  ) then raise exception 'FORWARD_TARGET_ACCESS_DENIED' using errcode='42501'; end if;
  if v_target_type='channel' and not private.hoviyat_can_manage_chat('channel',v_target_entity,v_uid,'post_messages') then
    raise exception 'FORWARD_TARGET_POST_PERMISSION_DENIED' using errcode='42501';
  end if;

  foreach v_message_id in array p_message_ids loop
    v_body:=null;v_sender:=null;v_sender_name:=null;v_source_created:=null;

    if v_source_type='private' then
      select m.sender_id,coalesce(m.body,extensions.pgp_sym_decrypt(m.body_enc,public._msg_key())),m.created_at
        into v_sender,v_body,v_source_created
      from public.chat_messages m
      where m.id=v_message_id and m.chat_id=v_source_id and m.deleted_at is null
        and (m.expires_at is null or m.expires_at>now()) and m.type='text';
    elsif v_source_type='group' then
      select m.sender_id,coalesce(m.sender_name,'کاربر'),m.body,m.created_at
        into v_sender,v_sender_name,v_body,v_source_created
      from public.group_messages m
      where m.id=v_message_id and m.group_id=v_source_entity and m.deleted_at is null
        and (m.expires_at is null or m.expires_at>now()) and m.type='text';
    else
      select m.sender_id,coalesce(nullif(c.name,''),nullif(p.display_name,''),nullif(p.username,''),'کانال'),m.body,m.created_at
        into v_sender,v_sender_name,v_body,v_source_created
      from public.channel_posts m
      join public.channels c on c.id=m.channel_id
      left join public.profiles p on p.id=m.sender_id
      where m.id=v_message_id and m.channel_id=v_source_entity and m.deleted_at is null
        and (m.expires_at is null or m.expires_at>now()) and m.type='text';
    end if;
    if v_sender is null or v_body is null then
      raise exception 'FORWARD_MESSAGE_NOT_FOUND_OR_UNSUPPORTED:%',v_message_id using errcode='22023';
    end if;
    if char_length(v_body)>4000 then raise exception 'FORWARD_MESSAGE_TOO_LONG'; end if;
    if v_sender_name is null then
      select coalesce(nullif(display_name,''),nullif(username,''),'کاربر') into v_sender_name from public.profiles where id=v_sender;
      v_sender_name:=coalesce(v_sender_name,'کاربر');
    end if;

    if v_target_type='private' then
      select (public.send_chat_message(v_target_id,'text',v_body,null,null,'[]'::jsonb,null)).id into v_new_id;
      perform set_config('app.hoviyat_server_write','1',true);
      update public.chat_messages set
        forwarded_from_peer_id=p_from_peer_id,
        forwarded_from_message_id=v_message_id,
        forwarded_from_sender_id=v_sender,
        forwarded_from_sender_name=v_sender_name,
        forwarded_at=v_source_created
      where id=v_new_id and chat_id=v_target_id;
      perform set_config('app.hoviyat_server_write','',true);
    elsif v_target_type='group' then
      select (public.send_group_message(v_target_entity,'text',v_body,null,null,'[]'::jsonb,null)).id into v_new_id;
      perform set_config('app.hoviyat_server_write','1',true);
      update public.group_messages set
        forwarded_from_peer_id=p_from_peer_id,
        forwarded_from_message_id=v_message_id,
        forwarded_from_sender_id=v_sender,
        forwarded_from_sender_name=v_sender_name,
        forwarded_at=now()
      where id=v_new_id and group_id=v_target_entity;
      perform set_config('app.hoviyat_server_write','',true);
    else
      select (public.post_channel_message(v_target_entity,'text',v_body,null)).id into v_new_id;
      perform set_config('app.hoviyat_server_write','1',true);
      update public.channel_posts set
        forwarded_from_peer_id=p_from_peer_id,
        forwarded_from_message_id=v_message_id,
        forwarded_from_sender_id=v_sender,
        forwarded_from_sender_name=v_sender_name,
        forwarded_at=now()
      where id=v_new_id and channel_id=v_target_entity;
      perform set_config('app.hoviyat_server_write','',true);
    end if;

    if v_new_id is null then raise exception 'FORWARD_INSERT_FAILED'; end if;
    v_output:=v_output||jsonb_build_array(jsonb_build_object(
      'source_message_id',v_message_id,'message_id',v_new_id,'source_sender_id',v_sender
    ));
    v_count:=v_count+1;
  end loop;

  return jsonb_build_object('ok',true,'count',v_count,'messages',v_output);
exception when others then
  perform set_config('app.hoviyat_server_write','',true);
  raise;
end;
$$;
revoke all on function public.hoviyat_forward_messages(bigint,bigint,uuid[]) from public,anon;
grant execute on function public.hoviyat_forward_messages(bigint,bigint,uuid[]) to authenticated;
