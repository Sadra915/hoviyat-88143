-- Paginated message history for the original Web K UI.
-- Access is validated against the current Supabase Auth UUID and chat/group membership.
-- Private chat text remains decrypted only inside this SECURITY DEFINER RPC.

create or replace function public.get_hoviyat_messages(
  p_peer_id bigint,
  p_limit integer default 50,
  p_before timestamptz default null
)
returns table(
  id uuid,
  sender_id uuid,
  type text,
  body text,
  media_url text,
  duration numeric,
  waveform jsonb,
  reactions jsonb,
  created_at timestamptz,
  reply_to uuid,
  edited_at timestamptz
)
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_uid uuid:=auth.uid();
  v_other uuid;
  v_group uuid;
  v_chat_id text;
  v_limit integer:=greatest(1,least(coalesce(p_limit,50),200));
  v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_peer_id is null or p_peer_id=0 then raise exception 'INVALID_PEER_ID' using errcode='22023'; end if;

  select count(*) into v_calls from public._rate_events r
    where r.uid=v_uid and r.kind='webk_message_history'
      and r.created_at>now()-interval '1 minute';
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
      order by m.created_at desc,m.id desc
      limit v_limit
    ) q
    order by q.created_at asc,q.id asc;
  else
    select m.entity_uuid into v_group from public.hoviyat_peer_identity_map m
      where m.entity_type='group' and m.peer_id=abs(p_peer_id);
    if v_group is null or not exists(
      select 1 from public.groups g where g.id=v_group and v_uid=any(g.members) and not coalesce(g.is_blocked,false)
    ) then raise exception 'GROUP_ACCESS_DENIED' using errcode='42501'; end if;

    return query
    select q.id,q.sender_id,q.type,q.body,q.media_url,q.duration,q.waveform,q.reactions,q.created_at,q.reply_to,q.edited_at
    from (
      select m.id,m.sender_id,m.type,m.body,m.media_url,m.duration,m.waveform,m.reactions,m.created_at,m.reply_to,m.edited_at
      from public.group_messages m
      where m.group_id=v_group and (p_before is null or m.created_at<p_before)
      order by m.created_at desc,m.id desc
      limit v_limit
    ) q
    order by q.created_at asc,q.id asc;
  end if;

  insert into public._rate_events(uid,kind) values(v_uid,'webk_message_history');
end;
$function$;

revoke all on function public.get_hoviyat_messages(bigint,integer,timestamptz) from public,anon;
grant execute on function public.get_hoviyat_messages(bigint,integer,timestamptz) to authenticated;
