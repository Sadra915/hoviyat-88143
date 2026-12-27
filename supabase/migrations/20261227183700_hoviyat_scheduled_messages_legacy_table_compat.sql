-- Compatibility repair: the live project already has a legacy scheduled-message table.
-- Preserve it and extend it; do not replace user_id/scope_type/scheduled_for/status.
create sequence if not exists public.hoviyat_scheduled_message_native_id_seq
  start with 8000000000000000 increment by 1 no minvalue no maxvalue cache 50;

alter table public.hoviyat_scheduled_messages
  add column if not exists native_id bigint,
  add column if not exists reply_to uuid,
  add column if not exists sent_message_id uuid;

alter table public.hoviyat_scheduled_messages
  alter column native_id set default nextval('public.hoviyat_scheduled_message_native_id_seq');

update public.hoviyat_scheduled_messages
set native_id=nextval('public.hoviyat_scheduled_message_native_id_seq')
where native_id is null;
alter table public.hoviyat_scheduled_messages alter column native_id set not null;
create unique index if not exists hoviyat_scheduled_messages_native_id_uidx
  on public.hoviyat_scheduled_messages(native_id);
create index if not exists hoviyat_scheduled_messages_due_v2_idx
  on public.hoviyat_scheduled_messages(status,scheduled_for,id)
  where status='queued';

create or replace function public.hoviyat_schedule_message(
  p_peer_id bigint,p_body text,p_schedule_at timestamptz,p_reply_to uuid default null
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_scope text;
  v_scope_id text;
  v_entity uuid;
  v_count integer;
  v_id uuid;
  v_native_id bigint;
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
    select c.id into v_scope_id from public.chats c
    where c.members @> array[v_uid,v_entity]::uuid[] and cardinality(c.members)=2 limit 1;
    if v_scope_id is null then raise exception 'PRIVATE_CHAT_NOT_FOUND' using errcode='42501'; end if;
    if p_reply_to is not null and not exists(select 1 from public.chat_messages m where m.id=p_reply_to and m.chat_id=v_scope_id) then
      raise exception 'REPLY_TARGET_NOT_IN_CHAT' using errcode='22023';
    end if;
    v_scope:='private';
  else
    select entity_type,entity_uuid into v_scope,v_entity
    from public.hoviyat_peer_identity_map
    where peer_id=abs(p_peer_id) and entity_type in ('group','channel') limit 1;
    if v_scope is null then raise exception 'CONVERSATION_PEER_UNAVAILABLE' using errcode='42501'; end if;
    v_scope_id:=v_entity::text;

    if v_scope='group' then
      if not exists(select 1 from public.groups g where g.id=v_entity and v_uid=any(coalesce(g.members,'{}'::uuid[])) and not coalesce(g.is_blocked,false)) then
        raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
      end if;
      if p_reply_to is not null and not exists(select 1 from public.group_messages m where m.id=p_reply_to and m.group_id=v_entity) then
        raise exception 'REPLY_TARGET_NOT_IN_GROUP' using errcode='22023';
      end if;
    else
      if not exists(select 1 from public.channels c where c.id=v_entity and c.scheduled_posts_enabled) then
        raise exception 'SCHEDULED_POSTS_DISABLED' using errcode='42501';
      end if;
      if not private.hoviyat_can_manage_chat('channel',v_entity,v_uid,'post_messages') then
        raise exception 'CHANNEL_POST_PERMISSION_DENIED' using errcode='42501';
      end if;
      if p_reply_to is not null then raise exception 'CHANNEL_SCHEDULED_REPLIES_NOT_SUPPORTED' using errcode='22023'; end if;
    end if;
  end if;

  if not private.user_action_allowed(v_uid,'send_messages') then
    raise exception 'ACCOUNT_SEND_MESSAGES_RESTRICTED' using errcode='42501';
  end if;
  select count(*) into v_count from public.hoviyat_scheduled_messages
  where user_id=v_uid and status in ('queued','processing');
  if v_count>=100 then raise exception 'SCHEDULED_MESSAGE_LIMIT_REACHED' using errcode='22023'; end if;

  insert into public.hoviyat_scheduled_messages(
    user_id,scope_type,scope_id,message_type,body,media_url,scheduled_for,status,reply_to
  ) values(v_uid,v_scope,v_scope_id,'text',trim(p_body),null,p_schedule_at,'queued',p_reply_to)
  returning id,native_id into v_id,v_native_id;

  if v_scope in ('group','channel') then
    perform private.hoviyat_write_chat_admin_log(
      v_scope,v_entity,'scheduled_message_created',null,
      jsonb_build_object('scheduled_id',v_id,'scheduled_at',p_schedule_at,'native_id',v_native_id),
      v_uid
    );
  end if;
  return jsonb_build_object('ok',true,'id',v_id,'native_id',v_native_id,'scheduled_at',p_schedule_at,'status','queued');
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
  v_scope text;
  v_scope_id text;
  v_entity uuid;
  v_items jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_peer_id is null or p_peer_id=0 then raise exception 'INVALID_PEER_ID' using errcode='22023'; end if;

  if p_peer_id>0 then
    select entity_uuid into v_entity from public.hoviyat_peer_identity_map
    where entity_type='user' and peer_id=p_peer_id;
    if v_entity is null or v_entity=v_uid then raise exception 'PRIVATE_CHAT_PEER_UNAVAILABLE' using errcode='42501'; end if;
    select c.id into v_scope_id from public.chats c
    where c.members @> array[v_uid,v_entity]::uuid[] and cardinality(c.members)=2 limit 1;
    v_scope:='private';
  else
    select entity_type,entity_uuid into v_scope,v_entity from public.hoviyat_peer_identity_map
    where peer_id=abs(p_peer_id) and entity_type in ('group','channel') limit 1;
    v_scope_id:=v_entity::text;
  end if;
  if v_scope_id is null then raise exception 'CHAT_NOT_FOUND' using errcode='42501'; end if;
  if v_scope='group' and not exists(select 1 from public.groups where id=v_entity and v_uid=any(coalesce(members,'{}'::uuid[]))) then
    raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
  elsif v_scope='channel' and not private.hoviyat_can_manage_chat('channel',v_entity,v_uid,'post_messages') then
    raise exception 'CHANNEL_POST_PERMISSION_DENIED' using errcode='42501';
  elsif v_scope='private' and not exists(select 1 from public.chats where id=v_scope_id and v_uid=any(members)) then
    raise exception 'PRIVATE_CHAT_ACCESS_DENIED' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'native_id',m.native_id,'scope_type',m.scope_type,'scope_id',m.scope_id,
    'message_type',m.message_type,'body',m.body,'reply_to',m.reply_to,
    'scheduled_for',m.scheduled_for,'status',m.status,'error',m.error,
    'created_at',m.created_at
  ) order by m.scheduled_for),'[]'::jsonb)
  into v_items
  from (
    select * from public.hoviyat_scheduled_messages
    where user_id=v_uid and scope_type=v_scope and scope_id=v_scope_id
      and status in ('queued','failed')
    order by scheduled_for limit greatest(1,least(100,coalesce(p_limit,100)))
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
declare v_uid uuid:=(select auth.uid()); v_count integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_ids),0)=0 or cardinality(p_ids)>100 then raise exception 'INVALID_SCHEDULED_IDS' using errcode='22023'; end if;
  update public.hoviyat_scheduled_messages
    set status='cancelled',updated_at=clock_timestamp(),error=null
  where id=any(p_ids) and user_id=v_uid and status in ('queued','failed');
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
  v_uid uuid;
  v_sent_id uuid;
  v_started_at timestamptz;
  v_processed integer:=0;
  v_original_uid text:=current_setting('request.jwt.claim.sub',true);
  v_original_role text:=current_setting('request.jwt.claim.role',true);
  v_original_claims text:=current_setting('request.jwt.claims',true);
begin
  for v_job in
    select * from public.hoviyat_scheduled_messages
    where status='queued' and scheduled_for<=clock_timestamp()
      and (p_ids is null or id=any(p_ids))
    order by scheduled_for,id
    for update skip locked
    limit 100
  loop
    begin
      update public.hoviyat_scheduled_messages set status='processing',attempts=attempts+1,updated_at=clock_timestamp()
      where id=v_job.id;

      v_uid:=v_job.user_id;
      v_started_at:=clock_timestamp();
      v_sent_id:=null;
      perform set_config('request.jwt.claim.sub',v_uid::text,true);
      perform set_config('request.jwt.claim.role','authenticated',true);
      perform set_config('request.jwt.claims',jsonb_build_object('sub',v_uid,'role','authenticated','aud','authenticated')::text,true);

      if v_job.scope_type='private' then
        perform public.send_chat_message(v_job.scope_id,'text',v_job.body,null,null,'[]'::jsonb,v_job.reply_to);
        select m.id into v_sent_id from public.chat_messages m
          where m.chat_id=v_job.scope_id and m.sender_id=v_uid and m.created_at>=v_started_at
          order by m.created_at desc limit 1;
      elsif v_job.scope_type='group' then
        perform public.send_group_message(v_job.scope_id::uuid,'text',v_job.body,null,null,'[]'::jsonb,v_job.reply_to);
        select m.id into v_sent_id from public.group_messages m
          where m.group_id=v_job.scope_id::uuid and m.sender_id=v_uid and m.created_at>=v_started_at
          order by m.created_at desc limit 1;
      elsif v_job.scope_type='channel' then
        if not exists(select 1 from public.channels c where c.id=v_job.scope_id::uuid and c.scheduled_posts_enabled) then
          raise exception 'SCHEDULED_POSTS_DISABLED';
        end if;
        perform public.post_channel_message(v_job.scope_id::uuid,'text',v_job.body,null);
        select m.id into v_sent_id from public.channel_posts m
          where m.channel_id=v_job.scope_id::uuid and m.sender_id=v_uid and m.created_at>=v_started_at
          order by m.created_at desc limit 1;
      else
        raise exception 'SCHEDULED_SCOPE_INVALID';
      end if;
      if v_sent_id is null then raise exception 'SCHEDULED_SEND_ROW_NOT_FOUND'; end if;
      update public.hoviyat_scheduled_messages
        set status='sent',sent_message_id=v_sent_id,error=null,updated_at=clock_timestamp()
      where id=v_job.id;
    exception when others then
      update public.hoviyat_scheduled_messages
        set status='failed',error=left(SQLERRM,500),updated_at=clock_timestamp()
      where id=v_job.id;
    end;
    v_processed:=v_processed+1;
  end loop;

  perform set_config('request.jwt.claim.sub',coalesce(v_original_uid,''),true);
  perform set_config('request.jwt.claim.role',coalesce(v_original_role,''),true);
  perform set_config('request.jwt.claims',coalesce(v_original_claims,''),true);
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
  v_count integer;
  v_processed integer;
  v_failed jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_ids),0)=0 or cardinality(p_ids)>100 then raise exception 'INVALID_SCHEDULED_IDS' using errcode='22023'; end if;
  update public.hoviyat_scheduled_messages
    set status='queued',scheduled_for=clock_timestamp()-interval '1 second',error=null,updated_at=clock_timestamp()
  where id=any(p_ids) and user_id=v_uid and status in ('queued','failed');
  get diagnostics v_count=row_count;
  if v_count=0 then raise exception 'NO_RETRYABLE_SCHEDULED_MESSAGES'; end if;
  v_processed:=public.process_hoviyat_scheduled_messages(p_ids);
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'error',error)),'[]'::jsonb) into v_failed
  from public.hoviyat_scheduled_messages where id=any(p_ids) and user_id=v_uid and status='failed';
  if jsonb_array_length(v_failed)>0 then
    return jsonb_build_object('ok',false,'processed_count',v_processed,'failed',v_failed);
  end if;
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
  perform cron.schedule('hoviyat-scheduled-messages','* * * * *','select public.process_hoviyat_scheduled_messages(null);');
end
$$;
