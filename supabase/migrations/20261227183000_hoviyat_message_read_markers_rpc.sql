create or replace function public.hoviyat_get_chat_read_markers(p_peer_id bigint)
returns table(read_inbox_max_id bigint,read_outbox_max_id bigint)
language plpgsql
security definer
set search_path=''
stable
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_type text;
  v_entity uuid;
  v_other uuid;
  v_chat_id text;
  v_members uuid[];
  v_last_read jsonb;
  v_self_read timestamptz;
  v_other_read timestamptz;
  v_all_read timestamptz;
  v_inbox bigint:=0;
  v_outbox bigint:=0;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_peer_id is null or p_peer_id=0 then raise exception 'INVALID_PEER_ID' using errcode='22023'; end if;

  if p_peer_id>0 then
    select entity_uuid into v_other
    from public.hoviyat_peer_identity_map
    where entity_type='user' and peer_id=p_peer_id;
    if v_other is null or v_other=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id,c.last_read into v_chat_id,v_last_read
    from public.chats c
    where c.members @> array[v_uid,v_other]::uuid[] and cardinality(c.members)=2
    limit 1;
    if v_chat_id is null then raise exception 'PRIVATE_CHAT_NOT_FOUND' using errcode='42501'; end if;
    v_self_read:=nullif(v_last_read->>v_uid::text,'')::timestamptz;
    v_other_read:=nullif(v_last_read->>v_other::text,'')::timestamptz;

    if v_self_read is not null then
      select coalesce(max(i.message_id),0) into v_inbox
      from public.hoviyat_message_identity_map i
      join public.chat_messages m on m.id=i.message_uuid
      where i.entity_type='chat' and i.peer_id=p_peer_id and i.conversation_key=v_chat_id
        and m.chat_id=v_chat_id and m.sender_id<>v_uid and m.created_at<=v_self_read
        and m.deleted_at is null;
    end if;
    if v_other_read is not null then
      select coalesce(max(i.message_id),0) into v_outbox
      from public.hoviyat_message_identity_map i
      join public.chat_messages m on m.id=i.message_uuid
      where i.entity_type='chat' and i.peer_id=p_peer_id and i.conversation_key=v_chat_id
        and m.chat_id=v_chat_id and m.sender_id=v_uid and m.created_at<=v_other_read
        and m.deleted_at is null;
    end if;

  else
    select entity_type,entity_uuid into v_type,v_entity
    from public.hoviyat_peer_identity_map
    where peer_id=abs(p_peer_id) and entity_type in ('group','channel')
    limit 1;
    if v_type is null then raise exception 'CONVERSATION_PEER_UNAVAILABLE' using errcode='42501'; end if;
    if v_type='channel' then
      if not exists(select 1 from public.channels c where c.id=v_entity and (c.is_public or v_uid=any(coalesce(c.subscribers,'{}'::uuid[])))) then
        raise exception 'CHANNEL_ACCESS_DENIED' using errcode='42501';
      end if;
      return query select 0::bigint,0::bigint;
      return;
    end if;

    select g.members,g.last_read into v_members,v_last_read
    from public.groups g where g.id=v_entity and v_uid=any(coalesce(g.members,'{}'::uuid[]))
      and not coalesce(g.is_blocked,false);
    if v_members is null then raise exception 'GROUP_ACCESS_DENIED' using errcode='42501'; end if;
    v_self_read:=nullif(v_last_read->>v_uid::text,'')::timestamptz;

    if v_self_read is not null then
      select coalesce(max(i.message_id),0) into v_inbox
      from public.hoviyat_message_identity_map i
      join public.group_messages m on m.id=i.message_uuid
      where i.entity_type='group' and i.peer_id=p_peer_id and i.conversation_key=v_entity::text
        and m.group_id=v_entity and m.sender_id<>v_uid and m.created_at<=v_self_read
        and m.deleted_at is null;
    end if;

    if not exists(
      select 1 from unnest(v_members) as members(member_id)
      where nullif(v_last_read->>members.member_id::text,'') is null
    ) then
      select min((v_last_read->>members.member_id::text)::timestamptz) into v_all_read
      from unnest(v_members) as members(member_id);
    end if;
    if v_all_read is not null then
      select coalesce(max(i.message_id),0) into v_outbox
      from public.hoviyat_message_identity_map i
      join public.group_messages m on m.id=i.message_uuid
      where i.entity_type='group' and i.peer_id=p_peer_id and i.conversation_key=v_entity::text
        and m.group_id=v_entity and m.sender_id=v_uid and m.created_at<=v_all_read
        and m.deleted_at is null;
    end if;
  end if;

  return query select coalesce(v_inbox,0),coalesce(v_outbox,0);
end;
$$;
revoke all on function public.hoviyat_get_chat_read_markers(bigint) from public,anon;
grant execute on function public.hoviyat_get_chat_read_markers(bigint) to authenticated;
