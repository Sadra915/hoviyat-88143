-- Extend the Web K message bridge to public/private HOVIYAT channels.
-- The Supabase UUID remains authoritative; the numeric message_id is only a UI mapping.

alter table public.hoviyat_message_identity_map
  drop constraint if exists hoviyat_message_identity_map_entity_type_check;
alter table public.hoviyat_message_identity_map
  add constraint hoviyat_message_identity_map_entity_type_check
  check (entity_type in ('chat','group','channel'));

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
  v_other uuid;
  v_chat_id text;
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
    select u.entity_uuid into v_other from public.hoviyat_peer_identity_map u
      where u.entity_type='user' and u.peer_id=p_peer_id;
    if v_other is null or v_other=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_chat_id from public.chats c
      where c.members @> array[v_uid,v_other]::uuid[] and cardinality(c.members)=2 limit 1;
    if v_chat_id is null then raise exception 'PRIVATE_CHAT_NOT_FOUND' using errcode='42501'; end if;
    v_conversation_key:=v_chat_id;
  else
    select m.entity_type,m.entity_uuid into v_type,v_entity_uuid
      from public.hoviyat_peer_identity_map m
      where m.peer_id=abs(p_peer_id) and m.entity_type in ('group','channel') limit 1;
    if v_type is null then raise exception 'CONVERSATION_PEER_UNAVAILABLE' using errcode='42501'; end if;
    v_conversation_key:=v_entity_uuid::text;
    if v_type='group' then
      if not exists(select 1 from public.groups g where g.id=v_entity_uuid and v_uid=any(g.members) and not coalesce(g.is_blocked,false)) then
        raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
      end if;
    else
      if not exists(select 1 from public.channels c where c.id=v_entity_uuid and (c.is_public=true or v_uid=any(c.subscribers))) then
        raise exception 'CHANNEL_ACCESS_DENIED' using errcode='42501';
      end if;
    end if;
  end if;

  for v_message in select distinct x.message_uuid from unnest(coalesce(p_message_ids,array[]::uuid[])) as x(message_uuid)
  loop
    if v_message is null then raise exception 'INVALID_MESSAGE_ID' using errcode='22023'; end if;
    if v_type='chat' then
      if not exists(select 1 from public.chat_messages m where m.id=v_message and m.chat_id=v_conversation_key) then
        raise exception 'MESSAGE_NOT_FOUND_OR_FORBIDDEN' using errcode='42501';
      end if;
    elsif v_type='group' then
      if not exists(select 1 from public.group_messages m where m.id=v_message and m.group_id=v_entity_uuid) then
        raise exception 'MESSAGE_NOT_FOUND_OR_FORBIDDEN' using errcode='42501';
      end if;
    else
      if not exists(select 1 from public.channel_posts m where m.id=v_message and m.channel_id=v_entity_uuid) then
        raise exception 'MESSAGE_NOT_FOUND_OR_FORBIDDEN' using errcode='42501';
      end if;
    end if;

    insert into public.hoviyat_message_identity_map as map(entity_type,message_uuid,peer_id,conversation_key)
      values(v_type,v_message,p_peer_id,v_conversation_key)
      on conflict(entity_type,message_uuid) do update
        set peer_id=excluded.peer_id,conversation_key=excluded.conversation_key;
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
  v_other uuid;
  v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_message_ids),0)>200 then raise exception 'TOO_MANY_MESSAGES' using errcode='22023'; end if;
  if p_peer_id>0 then
    select u.entity_uuid into v_other from public.hoviyat_peer_identity_map u
      where u.entity_type='user' and u.peer_id=p_peer_id;
    if v_other is null or v_other=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_key from public.chats c
      where c.members @> array[v_uid,v_other]::uuid[] and cardinality(c.members)=2 limit 1;
    v_type:='chat';
  else
    select m.entity_type,m.entity_uuid into v_type,v_entity_uuid
      from public.hoviyat_peer_identity_map m
      where m.peer_id=abs(p_peer_id) and m.entity_type in ('group','channel') limit 1;
    if v_type='group' then
      if not exists(select 1 from public.groups g where g.id=v_entity_uuid and v_uid=any(g.members) and not coalesce(g.is_blocked,false)) then
        raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
      end if;
    elsif v_type='channel' then
      if not exists(select 1 from public.channels c where c.id=v_entity_uuid and (c.is_public=true or v_uid=any(c.subscribers))) then
        raise exception 'CHANNEL_ACCESS_DENIED' using errcode='42501';
      end if;
    else
      raise exception 'CONVERSATION_PEER_UNAVAILABLE' using errcode='42501';
    end if;
    v_key:=v_entity_uuid::text;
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

create or replace function public.get_hoviyat_messages(p_peer_id bigint,p_limit integer default 50,p_before timestamptz default null)
returns table(id uuid,sender_id uuid,type text,body text,media_url text,duration numeric,waveform jsonb,reactions jsonb,created_at timestamptz,reply_to uuid,edited_at timestamptz)
language plpgsql security definer set search_path=''
as $function$
declare
  v_uid uuid:=auth.uid();
  v_other uuid;
  v_entity_uuid uuid;
  v_type text;
  v_chat_id text;
  v_limit integer:=greatest(1,least(coalesce(p_limit,50),200));
  v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_peer_id is null or p_peer_id=0 then raise exception 'INVALID_PEER_ID' using errcode='22023'; end if;
  select count(*) into v_calls from public._rate_events r
    where r.uid=v_uid and r.kind='webk_message_history' and r.created_at>now()-interval '1 minute';
  if v_calls>=120 then raise exception 'MESSAGE_HISTORY_RATE_LIMITED' using errcode='54000'; end if;

  if p_peer_id>0 then
    select m.entity_uuid into v_other from public.hoviyat_peer_identity_map m
      where m.entity_type='user' and m.peer_id=p_peer_id;
    if v_other is null or v_other=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_chat_id from public.chats c
      where c.members @> array[v_uid,v_other]::uuid[] and cardinality(c.members)=2 limit 1;
    if v_chat_id is null then raise exception 'PRIVATE_CHAT_NOT_FOUND' using errcode='42501'; end if;
    return query
    select q.id,q.sender_id,q.type,
      case when q.body_enc is not null then extensions.pgp_sym_decrypt(q.body_enc,public._msg_key()) else q.body end,
      q.media_url,q.duration,q.waveform,q.reactions,q.created_at,q.reply_to,q.edited_at
    from (
      select m.id,m.sender_id,m.type,m.body,m.body_enc,m.media_url,m.duration,m.waveform,m.reactions,m.created_at,m.reply_to,m.edited_at
      from public.chat_messages m
      where m.chat_id=v_chat_id and (p_before is null or m.created_at<p_before)
      order by m.created_at desc,m.id desc limit v_limit
    ) q order by q.created_at asc,q.id asc;
  else
    select m.entity_type,m.entity_uuid into v_type,v_entity_uuid
      from public.hoviyat_peer_identity_map m
      where m.peer_id=abs(p_peer_id) and m.entity_type in ('group','channel') limit 1;
    if v_type='group' then
      if not exists(select 1 from public.groups g where g.id=v_entity_uuid and v_uid=any(g.members) and not coalesce(g.is_blocked,false)) then
        raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
      end if;
      return query
      select q.id,q.sender_id,q.type,q.body,q.media_url,q.duration,q.waveform,q.reactions,q.created_at,q.reply_to,q.edited_at
      from (
        select m.id,m.sender_id,m.type,m.body,m.media_url,m.duration,m.waveform,m.reactions,m.created_at,m.reply_to,m.edited_at
        from public.group_messages m
        where m.group_id=v_entity_uuid and (p_before is null or m.created_at<p_before)
        order by m.created_at desc,m.id desc limit v_limit
      ) q order by q.created_at asc,q.id asc;
    elsif v_type='channel' then
      if not exists(select 1 from public.channels c where c.id=v_entity_uuid and (c.is_public=true or v_uid=any(c.subscribers))) then
        raise exception 'CHANNEL_ACCESS_DENIED' using errcode='42501';
      end if;
      return query
      select q.id,q.sender_id,q.type,q.body,q.media_url,null::numeric,null::jsonb,q.reactions,q.created_at,null::uuid,q.edited_at
      from (
        select m.id,m.sender_id,m.type,m.body,m.media_url,m.reactions,m.created_at,m.edited_at
        from public.channel_posts m
        where m.channel_id=v_entity_uuid and m.deleted_at is null
          and (p_before is null or m.created_at<p_before)
        order by m.created_at desc,m.id desc limit v_limit
      ) q order by q.created_at asc,q.id asc;
    else
      raise exception 'CONVERSATION_PEER_UNAVAILABLE' using errcode='42501';
    end if;
  end if;
  insert into public._rate_events(uid,kind) values(v_uid,'webk_message_history');
end;
$function$;
revoke all on function public.get_hoviyat_messages(bigint,integer,timestamptz) from public,anon;
grant execute on function public.get_hoviyat_messages(bigint,integer,timestamptz) to authenticated;
