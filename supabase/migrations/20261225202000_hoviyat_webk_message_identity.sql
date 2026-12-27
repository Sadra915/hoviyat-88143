-- Stable numeric message IDs for the original Web K UI.
-- Supabase UUIDs remain authoritative and are never truncated or hashed.
-- Direct clients cannot read or modify the mapping table; authenticated RPCs
-- validate current chat/group membership before minting or resolving mappings.

create table if not exists public.hoviyat_message_identity_map (
  message_id bigint generated always as identity primary key,
  entity_type text not null check (entity_type in ('chat','group')),
  message_uuid uuid not null,
  peer_id bigint not null,
  conversation_key text not null,
  created_at timestamptz not null default now(),
  constraint hoviyat_message_identity_entity_uuid_key unique(entity_type,message_uuid),
  constraint hoviyat_message_identity_peer_message_key unique(peer_id,message_id)
);

create index if not exists hoviyat_message_identity_lookup_idx
  on public.hoviyat_message_identity_map(peer_id,message_id desc);

alter table public.hoviyat_message_identity_map enable row level security;
revoke all on public.hoviyat_message_identity_map from public,anon,authenticated;
grant all on public.hoviyat_message_identity_map to service_role;

create or replace function public.resolve_hoviyat_message_ids(p_peer_id bigint,p_message_ids uuid[])
returns table(message_id bigint,message_uuid uuid,message_type text)
language plpgsql security definer set search_path=''
as $function$
declare
  v_uid uuid:=auth.uid();
  v_type text;
  v_conversation_key text;
  v_entity_uuid uuid;
  v_message uuid;
  v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_peer_id is null or p_peer_id=0 then raise exception 'INVALID_PEER_ID' using errcode='22023'; end if;
  if coalesce(cardinality(p_message_ids),0)>200 then raise exception 'TOO_MANY_MESSAGES' using errcode='22023'; end if;

  select count(*) into v_calls from public._rate_events r
    where r.uid=v_uid and r.kind='message_identity_resolve' and r.created_at>now()-interval '1 minute';
  if v_calls>=180 then raise exception 'MESSAGE_IDENTITY_RATE_LIMITED' using errcode='54000'; end if;

  if p_peer_id>0 then
    v_type:='chat';
    select u.entity_uuid into v_entity_uuid from public.hoviyat_peer_identity_map u
      where u.entity_type='user' and u.peer_id=p_peer_id;
    if v_entity_uuid is null or v_entity_uuid=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_conversation_key from public.chats c
      where c.members @> array[v_uid,v_entity_uuid]::uuid[] and cardinality(c.members)=2 limit 1;
    if v_conversation_key is null then raise exception 'PRIVATE_CHAT_NOT_FOUND' using errcode='42501'; end if;
  else
    select m.entity_type,m.entity_uuid::text,m.entity_uuid into v_type,v_conversation_key,v_entity_uuid
      from public.hoviyat_peer_identity_map m where m.peer_id=abs(p_peer_id) and m.entity_type='group' limit 1;
    if v_type is null then raise exception 'GROUP_PEER_UNAVAILABLE' using errcode='42501'; end if;
    if not exists(select 1 from public.groups g where g.id=v_entity_uuid and v_uid=any(g.members)) then
      raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
    end if;
  end if;

  for v_message in select distinct x.message_uuid from unnest(coalesce(p_message_ids,array[]::uuid[])) as x(message_uuid)
  loop
    if v_message is null then raise exception 'INVALID_MESSAGE_ID' using errcode='22023'; end if;
    if v_type='chat' then
      if not exists(select 1 from public.chat_messages m where m.id=v_message and m.chat_id=v_conversation_key) then
        raise exception 'MESSAGE_NOT_FOUND_OR_FORBIDDEN' using errcode='42501';
      end if;
    else
      if not exists(select 1 from public.group_messages m where m.id=v_message and m.group_id=v_entity_uuid) then
        raise exception 'MESSAGE_NOT_FOUND_OR_FORBIDDEN' using errcode='42501';
      end if;
    end if;

    insert into public.hoviyat_message_identity_map as map(entity_type,message_uuid,peer_id,conversation_key)
      values(v_type,v_message,p_peer_id,v_conversation_key)
      on conflict(entity_type,message_uuid) do update set peer_id=excluded.peer_id,conversation_key=excluded.conversation_key;

    return query select map.message_id,map.message_uuid,map.entity_type
      from public.hoviyat_message_identity_map map
      where map.entity_type=v_type and map.message_uuid=v_message;
  end loop;

  insert into public._rate_events(uid,kind) values(v_uid,'message_identity_resolve');
end;
$function$;

revoke all on function public.resolve_hoviyat_message_ids(bigint,uuid[]) from public,anon;
grant execute on function public.resolve_hoviyat_message_ids(bigint,uuid[]) to authenticated;

create or replace function public.get_hoviyat_message_identity(p_peer_id bigint,p_message_ids bigint[])
returns table(message_id bigint,message_uuid uuid,message_type text,conversation_key text)
language plpgsql security definer set search_path=''
as $function$
declare
  v_uid uuid:=auth.uid();
  v_entity_uuid uuid;
  v_key text;
  v_type text;
  v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_message_ids),0)>200 then raise exception 'TOO_MANY_MESSAGES' using errcode='22023'; end if;

  if p_peer_id>0 then
    select u.entity_uuid into v_entity_uuid from public.hoviyat_peer_identity_map u
      where u.entity_type='user' and u.peer_id=p_peer_id;
    if v_entity_uuid is null or v_entity_uuid=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_key from public.chats c
      where c.members @> array[v_uid,v_entity_uuid]::uuid[] and cardinality(c.members)=2 limit 1;
    v_type:='chat';
  else
    select m.entity_uuid into v_entity_uuid from public.hoviyat_peer_identity_map m
      where m.entity_type='group' and m.peer_id=abs(p_peer_id);
    if v_entity_uuid is null or not exists(select 1 from public.groups g where g.id=v_entity_uuid and v_uid=any(g.members)) then
      raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
    end if;
    v_key:=v_entity_uuid::text;
    v_type:='group';
  end if;
  if v_key is null then raise exception 'CONVERSATION_NOT_FOUND' using errcode='42501'; end if;

  select count(*) into v_calls from public._rate_events r
    where r.uid=v_uid and r.kind='message_identity_lookup' and r.created_at>now()-interval '1 minute';
  if v_calls>=180 then raise exception 'MESSAGE_IDENTITY_RATE_LIMITED' using errcode='54000'; end if;

  return query select m.message_id,m.message_uuid,m.entity_type,m.conversation_key
    from public.hoviyat_message_identity_map m
    where m.peer_id=p_peer_id and m.message_id=any(coalesce(p_message_ids,array[]::bigint[]))
      and m.entity_type=v_type and m.conversation_key=v_key;

  insert into public._rate_events(uid,kind) values(v_uid,'message_identity_lookup');
end;
$function$;

revoke all on function public.get_hoviyat_message_identity(bigint,bigint[]) from public,anon;
grant execute on function public.get_hoviyat_message_identity(bigint,bigint[]) to authenticated;
