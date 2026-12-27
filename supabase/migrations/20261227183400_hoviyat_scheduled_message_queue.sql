create sequence if not exists public.hoviyat_scheduled_message_native_id_seq
  start with 8000000000000000 increment by 1 no minvalue no maxvalue cache 50;

create table if not exists public.hoviyat_scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  native_id bigint not null unique default nextval('public.hoviyat_scheduled_message_native_id_seq'),
  chat_type text not null check(chat_type in ('chat','group','channel')),
  chat_id text not null,
  sender_id uuid not null references auth.users(id) on delete cascade,
  message_type text not null check(message_type='text'),
  body text not null check(char_length(body) between 1 and 4000),
  reply_to uuid,
  scheduled_at timestamptz not null,
  status text not null default 'pending' check(status in ('pending','sent','cancelled','failed')),
  sent_message_id uuid,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hoviyat_scheduled_messages_due_idx
  on public.hoviyat_scheduled_messages(status,scheduled_at) where status='pending';
create index if not exists hoviyat_scheduled_messages_owner_idx
  on public.hoviyat_scheduled_messages(sender_id,chat_type,chat_id,scheduled_at desc);
alter table public.hoviyat_scheduled_messages enable row level security;
revoke all on public.hoviyat_scheduled_messages from public,anon,authenticated;

create or replace function public.hoviyat_schedule_message(
  p_peer_id bigint,p_body text,p_schedule_at timestamptz,p_reply_to uuid default null
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_type text;
  v_entity uuid;
  v_chat_id text;
  v_count integer;
  v_id uuid;
  v_native_id bigint;
  v_can_send boolean:=false;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_peer_id is null or p_peer_id=0 then raise exception 'INVALID_PEER_ID' using errcode='22023'; end if;
  if p_body is null or char_length(trim(p_body))=0 or char_length(p_body)>4000 then
    raise exception 'INVALID_SCHEDULED_TEXT' using errcode='22023';
  end if;
  if p_schedule_at is null or p_schedule_at<=clock_timestamp()+interval '5 seconds'
     or p_schedule_at>clock_timestamp()+interval '365 days' then
    raise exception 'SCHEDULE_TIME_OUT_OF_RANGE' using errcode='22023';
  end if;

  if p_peer_id>0 then
    select entity_uuid into v_entity from public.hoviyat_peer_identity_map
    where entity_type='user' and peer_id=p_peer_id;
    if v_entity is null or v_entity=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_chat_id from public.chats c
    where c.members @> array[v_uid,v_entity]::uuid[] and cardinality(c.members)=2 limit 1;
    if v_chat_id is null then raise exception 'PRIVATE_CHAT_NOT_FOUND' using errcode='42501'; end if;
    if p_reply_to is not null and not exists(
      select 1 from public.chat_messages m where m.id=p_reply_to and m.chat_id=v_chat_id
    ) then raise exception 'REPLY_TARGET_NOT_IN_CHAT'; end if;
    v_type:='chat';
  else
    select entity_type,entity_uuid into v_type,v_entity
    from public.hoviyat_peer_identity_map
    where peer_id=abs(p_peer_id) and entity_type in ('group','channel') limit 1;
    if v_type is null then raise exception 'CONVERSATION_PEER_UNAVAILABLE' using errcode='42501'; end if;
    v_chat_id:=v_entity::text;

    if v_type='group' then
      if not exists(select 1 from public.groups g where g.id=v_entity and v_uid=any(coalesce(g.members,'{}'::uuid[])) and not g.is_blocked) then
        raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
      end if;
      if not exists(select 1 from public.groups g where g.id=v_entity and
        (v_uid=g.owner_id or v_uid=any(coalesce(g.admins,'{}'::uuid[])) or coalesce((g.permissions->>'send_messages')::boolean,true))) then
        raise exception 'GROUP_SEND_MESSAGES_DISABLED' using errcode='42501';
      end if;
      if p_reply_to is not null and not exists(
        select 1 from public.group_messages m where m.id=p_reply_to and m.group_id=v_entity
      ) then raise exception 'REPLY_TARGET_NOT_IN_GROUP'; end if;
    else
      if not exists(select 1 from public.channels c where c.id=v_entity and c.scheduled_posts_enabled) then
        raise exception 'SCHEDULED_POSTS_DISABLED' using errcode='42501';
      end if;
      if not private.hoviyat_can_manage_chat('channel',v_entity,v_uid,'post_messages') then
        raise exception 'CHANNEL_POST_PERMISSION_DENIED' using errcode='42501';
      end if;
      if p_reply_to is not null then raise exception 'CHANNEL_SCHEDULED_REPLIES_NOT_SUPPORTED'; end if;
    end if;
  end if;

  if not private.user_action_allowed(v_uid,'send_messages') then
    raise exception 'ACCOUNT_SEND_MESSAGES_RESTRICTED' using errcode='42501';
  end if;
  select count(*) into v_count from public.hoviyat_scheduled_messages
  where sender_id=v_uid and status='pending';
  if v_count>=100 then raise exception 'SCHEDULED_MESSAGE_LIMIT_REACHED' using errcode='22023'; end if;

  insert into public.hoviyat_scheduled_messages(
    chat_type,chat_id,sender_id,message_type,body,reply_to,scheduled_at
  ) values(v_type,v_chat_id,v_uid,'text',trim(p_body),p_reply_to,p_schedule_at)
  returning id,native_id into v_id,v_native_id;

  if v_type in ('group','channel') then
    perform private.hoviyat_write_chat_admin_log(
      v_type,v_entity,'scheduled_message_created',null,
      jsonb_build_object('scheduled_id',v_id,'scheduled_at',p_schedule_at,'native_id',v_native_id),
      v_uid
    );
  end if;
  return jsonb_build_object('ok',true,'id',v_id,'native_id',v_native_id,'scheduled_at',p_schedule_at,'status','pending');
end;
$$;

create or replace function public.hoviyat_list_scheduled_messages(
  p_peer_id bigint,p_limit integer default 100
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_type text;
  v_entity uuid;
  v_chat_id text;
  v_items jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_peer_id>0 then
    select entity_uuid into v_entity from public.hoviyat_peer_identity_map where entity_type='user' and peer_id=p_peer_id;
    if v_entity is null or v_entity=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select id into v_chat_id from public.chats where members @> array[v_uid,v_entity]::uuid[] and cardinality(members)=2 limit 1;
    v_type:='chat';
  elsif p_peer_id<0 then
    select entity_type,entity_uuid into v_type,v_entity from public.hoviyat_peer_identity_map
    where peer_id=abs(p_peer_id) and entity_type in ('group','channel') limit 1;
    v_chat_id:=v_entity::text;
  else
    raise exception 'INVALID_PEER_ID' using errcode='22023';
  end if;
  if v_chat_id is null or v_type is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if v_type='group' and not exists(select 1 from public.groups where id=v_entity and v_uid=any(coalesce(members,'{}'::uuid[]))) then
    raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
  elsif v_type='channel' and not private.hoviyat_can_manage_chat('channel',v_entity,v_uid,'post_messages') then
    raise exception 'CHANNEL_POST_PERMISSION_DENIED' using errcode='42501';
  elsif v_type='chat' and not exists(select 1 from public.chats where id=v_chat_id and v_uid=any(members)) then
    raise exception 'PRIVATE_CHAT_ACCESS_DENIED' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'native_id',m.native_id,'chat_type',m.chat_type,'chat_id',m.chat_id,
    'sender_id',m.sender_id,'type',m.message_type,'body',m.body,'reply_to',m.reply_to,
    'scheduled_at',m.scheduled_at,'status',m.status,'created_at',m.created_at
  ) order by m.scheduled_at),'[]'::jsonb)
  into v_items
  from (
    select * from public.hoviyat_scheduled_messages
    where chat_type=v_type and chat_id=v_chat_id and sender_id=v_uid
      and status in ('pending','failed')
    order by scheduled_at limit greatest(1,least(100,coalesce(p_limit,100)))
  ) m;
  return jsonb_build_object('items',v_items,'count',jsonb_array_length(v_items));
end;
$$;

create or replace function public.hoviyat_cancel_scheduled_messages(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_count integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_ids),0)=0 or cardinality(p_ids)>100 then raise exception 'INVALID_SCHEDULED_IDS'; end if;
  update public.hoviyat_scheduled_messages
    set status='cancelled',updated_at=clock_timestamp()
  where id=any(p_ids) and sender_id=v_uid and status in ('pending','failed');
  get diagnostics v_count=row_count;
  return jsonb_build_object('ok',true,'cancelled_count',v_count);
end;
$$;

create or replace function public.process_hoviyat_scheduled_messages(p_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path=''
as $$
declare
  v_job public.hoviyat_scheduled_messages;
  v_result jsonb;
  v_sent_id uuid;
  v_processed integer:=0;
  v_original_uid text:=current_setting('request.jwt.claim.sub',true);
  v_original_role text:=current_setting('request.jwt.claim.role',true);
begin
  for v_job in
    select * from public.hoviyat_scheduled_messages
    where status='pending' and scheduled_at<=clock_timestamp()
      and (p_ids is null or id=any(p_ids))
    order by scheduled_at,id
    for update skip locked
    limit 100
  loop
    begin
      perform set_config('request.jwt.claim.sub',v_job.sender_id::text,true);
      perform set_config('request.jwt.claim.role','authenticated',true);
      perform set_config('request.jwt.claims',jsonb_build_object('sub',v_job.sender_id,'role','authenticated','aud','authenticated')::text,true);
      if v_job.chat_type='channel' and not exists(
        select 1 from public.channels c where c.id=v_job.chat_id::uuid and c.scheduled_posts_enabled
      ) then
        raise exception 'SCHEDULED_POSTS_DISABLED';
      end if;
      if v_job.chat_type='chat' then
        v_result:=to_jsonb(public.send_chat_message(
          v_job.chat_id,'text',v_job.body,null,null,'[]'::jsonb,v_job.reply_to
        ));
      elsif v_job.chat_type='group' then
        v_result:=to_jsonb(public.send_group_message(
          v_job.chat_id::uuid,'text',v_job.body,null,null,'[]'::jsonb,v_job.reply_to
        ));
      else
        v_result:=to_jsonb(public.post_channel_message(
          v_job.chat_id::uuid,'text',v_job.body,null
        ));
      end if;
      v_sent_id:=nullif(v_result->>'id','')::uuid;
      update public.hoviyat_scheduled_messages
        set status='sent',sent_message_id=v_sent_id,last_error=null,updated_at=clock_timestamp()
      where id=v_job.id;
    exception when others then
      update public.hoviyat_scheduled_messages
        set status='failed',last_error=left(SQLERRM,500),updated_at=clock_timestamp()
      where id=v_job.id;
    end;
    v_processed:=v_processed+1;
  end loop;
  perform set_config('request.jwt.claim.sub',coalesce(v_original_uid,''),true);
  perform set_config('request.jwt.claim.role',coalesce(v_original_role,''),true);
  return v_processed;
end;
$$;

create or replace function public.hoviyat_send_scheduled_messages_now(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_updated integer;
  v_processed integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_ids),0)=0 or cardinality(p_ids)>100 then raise exception 'INVALID_SCHEDULED_IDS'; end if;
  update public.hoviyat_scheduled_messages
    set scheduled_at=clock_timestamp()-interval '1 second',updated_at=clock_timestamp()
  where id=any(p_ids) and sender_id=v_uid and status='pending';
  get diagnostics v_updated=row_count;
  if v_updated=0 then raise exception 'NO_PENDING_SCHEDULED_MESSAGES'; end if;
  v_processed:=public.process_hoviyat_scheduled_messages(p_ids);
  return jsonb_build_object('ok',true,'processed_count',v_processed);
end;
$$;

revoke all on function public.hoviyat_schedule_message(bigint,text,timestamptz,uuid) from public,anon;
revoke all on function public.hoviyat_list_scheduled_messages(bigint,integer) from public,anon;
revoke all on function public.hoviyat_cancel_scheduled_messages(uuid[]) from public,anon;
revoke all on function public.hoviyat_send_scheduled_messages_now(uuid[]) from public,anon;
revoke all on function public.process_hoviyat_scheduled_messages(uuid[]) from public,anon,authenticated;
grant execute on function public.hoviyat_schedule_message(bigint,text,timestamptz,uuid) to authenticated;
grant execute on function public.hoviyat_list_scheduled_messages(bigint,integer) to authenticated;
grant execute on function public.hoviyat_cancel_scheduled_messages(uuid[]) to authenticated;
grant execute on function public.hoviyat_send_scheduled_messages_now(uuid[]) to authenticated;

do $$
declare v_job_id bigint;
begin
  for v_job_id in select jobid from cron.job where jobname='hoviyat-scheduled-messages' loop
    perform cron.unschedule(v_job_id);
  end loop;
  perform cron.schedule(
    'hoviyat-scheduled-messages',
    '* * * * *',
    'select public.process_hoviyat_scheduled_messages(null);'
  );
end
$$;
