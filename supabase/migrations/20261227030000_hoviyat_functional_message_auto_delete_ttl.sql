create extension if not exists pg_cron;

create table if not exists public.hoviyat_conversation_ttl (
  scope_type text not null check (scope_type in ('chat','group','channel')),
  scope_id text not null,
  period_seconds integer not null check (period_seconds between 0 and 31536000),
  set_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(scope_type,scope_id)
);
alter table public.hoviyat_conversation_ttl enable row level security;
revoke all on public.hoviyat_conversation_ttl from public,anon,authenticated;

alter table public.chat_messages add column if not exists expires_at timestamptz;
alter table public.group_messages add column if not exists expires_at timestamptz;
alter table public.channel_posts add column if not exists expires_at timestamptz;

create index if not exists chat_messages_expires_at_idx on public.chat_messages(expires_at) where expires_at is not null;
create index if not exists group_messages_expires_at_idx on public.group_messages(expires_at) where expires_at is not null;
create index if not exists channel_posts_expires_at_idx on public.channel_posts(expires_at) where expires_at is not null;

create table if not exists private.hoviyat_expired_media_queue (
  id bigint generated always as identity primary key,
  bucket_id text not null,
  object_path text not null,
  queued_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  unique(bucket_id,object_path)
);
alter table private.hoviyat_expired_media_queue enable row level security;
revoke all on private.hoviyat_expired_media_queue from public,anon,authenticated;

create or replace function private.hoviyat_resolve_ttl_scope(p_peer_id bigint,p_uid uuid)
returns table(scope_type text,scope_id text)
language plpgsql stable security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare v_entity_type text; v_entity_uuid uuid; v_other uuid; v_chat_id text;
begin
  if p_peer_id is null or p_peer_id=0 then raise exception 'Invalid peer id' using errcode='22023'; end if;
  if p_peer_id>0 then
    select m.entity_uuid into v_other from public.hoviyat_peer_identity_map m
      where m.entity_type='user' and m.peer_id=p_peer_id limit 1;
    if v_other is null or v_other=p_uid then raise exception 'Private peer not found' using errcode='P0002'; end if;
    select c.id into v_chat_id from public.chats c
      where cardinality(c.members)=2 and c.members @> array[p_uid,v_other]::uuid[] limit 1;
    if v_chat_id is null then raise exception 'Private chat not found' using errcode='P0002'; end if;
    return query select 'chat'::text,v_chat_id; return;
  end if;
  select m.entity_type,m.entity_uuid into v_entity_type,v_entity_uuid
    from public.hoviyat_peer_identity_map m
    where m.peer_id=abs(p_peer_id) and m.entity_type in ('group','channel') limit 1;
  if v_entity_uuid is null then raise exception 'Conversation not found' using errcode='P0002'; end if;
  if v_entity_type='group' then
    if not exists(select 1 from public.groups g where g.id=v_entity_uuid
      and (g.owner_id=p_uid or p_uid=any(coalesce(g.admins,'{}'::uuid[])))
      and not coalesce(g.is_blocked,false)) then
      raise exception 'Only group administrators may change auto-delete' using errcode='42501';
    end if;
    return query select 'group'::text,v_entity_uuid::text; return;
  end if;
  if v_entity_type='channel' then
    if not exists(select 1 from public.channels c where c.id=v_entity_uuid
      and (c.owner_id=p_uid or p_uid=any(coalesce(c.admins,'{}'::uuid[])))) then
      raise exception 'Only channel administrators may change auto-delete' using errcode='42501';
    end if;
    return query select 'channel'::text,v_entity_uuid::text; return;
  end if;
  raise exception 'Unsupported conversation scope' using errcode='22023';
end;
$function$;

create or replace function public.set_hoviyat_history_ttl(p_peer_id bigint,p_period_seconds integer)
returns integer
language plpgsql security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare v_uid uuid:=auth.uid(); v_scope_type text; v_scope_id text;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not private.user_action_allowed(v_uid,'change_privacy') then
    raise exception 'This action is not allowed for this account' using errcode='42501';
  end if;
  if p_period_seconds is null or p_period_seconds not between 0 and 31536000 then
    raise exception 'Auto-delete period must be between 0 and 365 days' using errcode='22023';
  end if;
  select r.scope_type,r.scope_id into v_scope_type,v_scope_id
    from private.hoviyat_resolve_ttl_scope(p_peer_id,v_uid) r;
  if p_period_seconds=0 then
    delete from public.hoviyat_conversation_ttl where scope_type=v_scope_type and scope_id=v_scope_id;
  else
    insert into public.hoviyat_conversation_ttl(scope_type,scope_id,period_seconds,set_by)
    values(v_scope_type,v_scope_id,p_period_seconds,v_uid)
    on conflict(scope_type,scope_id) do update
      set period_seconds=excluded.period_seconds,set_by=excluded.set_by,updated_at=now();
  end if;
  perform set_config('app.hoviyat_server_write','1',true);
  if p_period_seconds=0 then
    update public.chat_messages set expires_at=null
      where v_scope_type='chat' and chat_id=v_scope_id and (expires_at is null or expires_at>now());
    update public.group_messages set expires_at=null
      where v_scope_type='group' and group_id::text=v_scope_id and (expires_at is null or expires_at>now());
    update public.channel_posts set expires_at=null
      where v_scope_type='channel' and channel_id::text=v_scope_id and (expires_at is null or expires_at>now());
  else
    update public.chat_messages set expires_at=created_at+make_interval(secs=>p_period_seconds)
      where v_scope_type='chat' and chat_id=v_scope_id and deleted_at is null
        and (expires_at is null or expires_at>now());
    update public.group_messages set expires_at=created_at+make_interval(secs=>p_period_seconds)
      where v_scope_type='group' and group_id::text=v_scope_id and deleted_at is null
        and (expires_at is null or expires_at>now());
    update public.channel_posts set expires_at=created_at+make_interval(secs=>p_period_seconds)
      where v_scope_type='channel' and channel_id::text=v_scope_id and deleted_at is null
        and (expires_at is null or expires_at>now());
  end if;
  perform set_config('app.hoviyat_server_write','',true);
  return p_period_seconds;
exception when others then
  perform set_config('app.hoviyat_server_write','',true); raise;
end;
$function$;

create or replace function public.get_hoviyat_history_ttl(p_peer_id bigint)
returns integer
language plpgsql stable security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare v_uid uuid:=auth.uid(); v_scope_type text; v_scope_id text; v_period integer;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select r.scope_type,r.scope_id into v_scope_type,v_scope_id
    from private.hoviyat_resolve_ttl_scope(p_peer_id,v_uid) r;
  select t.period_seconds into v_period from public.hoviyat_conversation_ttl t
    where t.scope_type=v_scope_type and t.scope_id=v_scope_id;
  return coalesce(v_period,0);
end;
$function$;

create or replace function private.apply_hoviyat_message_ttl()
returns trigger language plpgsql security definer
set search_path = public,private,pg_catalog
as $function$
declare v_scope_type text; v_scope_id text; v_period integer;
begin
  if tg_table_name='chat_messages' then v_scope_type:='chat'; v_scope_id:=new.chat_id;
  elsif tg_table_name='group_messages' then v_scope_type:='group'; v_scope_id:=new.group_id::text;
  elsif tg_table_name='channel_posts' then v_scope_type:='channel'; v_scope_id:=new.channel_id::text;
  else return new; end if;
  select t.period_seconds into v_period from public.hoviyat_conversation_ttl t
    where t.scope_type=v_scope_type and t.scope_id=v_scope_id;
  if coalesce(v_period,0)>0 then new.expires_at:=coalesce(new.created_at,now())+make_interval(secs=>v_period);
  else new.expires_at:=null; end if;
  return new;
end;
$function$;

drop trigger if exists trg_hoviyat_chat_message_ttl on public.chat_messages;
create trigger trg_hoviyat_chat_message_ttl before insert on public.chat_messages
for each row execute function private.apply_hoviyat_message_ttl();
drop trigger if exists trg_hoviyat_group_message_ttl on public.group_messages;
create trigger trg_hoviyat_group_message_ttl before insert on public.group_messages
for each row execute function private.apply_hoviyat_message_ttl();
drop trigger if exists trg_hoviyat_channel_post_ttl on public.channel_posts;
create trigger trg_hoviyat_channel_post_ttl before insert on public.channel_posts
for each row execute function private.apply_hoviyat_message_ttl();

create or replace function public.cleanup_expired_hoviyat_messages(p_batch_size integer default 1000)
returns integer language plpgsql security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare v_limit integer:=greatest(1,least(coalesce(p_batch_size,1000),5000)); v_deleted integer:=0; v_rows integer:=0;
begin
  if auth.uid() is not null and not coalesce(public.is_admin(),false) then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  insert into private.hoviyat_expired_media_queue(bucket_id,object_path)
  select distinct split_part(rest,'/',1),substr(rest,length(split_part(rest,'/',1))+2)
  from (
    select substr(media_url,length('storage://')+1) as rest
      from public.chat_messages where expires_at<=now() and coalesce(media_url,'') like 'storage://%'
    union all
    select substr(media_url,length('storage://')+1)
      from public.group_messages where expires_at<=now() and coalesce(media_url,'') like 'storage://%'
    union all
    select substr(media_url,length('storage://')+1)
      from public.channel_posts where expires_at<=now() and coalesce(media_url,'') like 'storage://%'
  ) expired
  where split_part(rest,'/',1)<>'' and substr(rest,length(split_part(rest,'/',1))+2)<>''
  on conflict(bucket_id,object_path) do nothing;
  with doomed as (select id from public.chat_messages where expires_at<=now() order by expires_at limit v_limit)
    delete from public.chat_messages m using doomed d where m.id=d.id;
  get diagnostics v_rows=row_count; v_deleted:=v_deleted+v_rows;
  with doomed as (select id from public.group_messages where expires_at<=now() order by expires_at limit greatest(0,v_limit-v_deleted))
    delete from public.group_messages m using doomed d where m.id=d.id;
  get diagnostics v_rows=row_count; v_deleted:=v_deleted+v_rows;
  with doomed as (select id from public.channel_posts where expires_at<=now() order by expires_at limit greatest(0,v_limit-v_deleted))
    delete from public.channel_posts m using doomed d where m.id=d.id;
  get diagnostics v_rows=row_count; v_deleted:=v_deleted+v_rows;
  return v_deleted;
end;
$function$;

create or replace function public.get_hoviyat_messages(p_peer_id bigint,p_limit integer default 50,p_before timestamptz default null)
returns table(
  id uuid,sender_id uuid,type text,body text,media_url text,duration numeric,waveform jsonb,
  reactions jsonb,created_at timestamptz,reply_to uuid,edited_at timestamptz
)
language plpgsql security definer set search_path = ''
as $function$
declare v_uid uuid:=auth.uid(); v_other uuid; v_entity_uuid uuid; v_type text; v_chat_id text;
  v_limit integer:=greatest(1,least(coalesce(p_limit,50),200)); v_calls integer;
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
    select c.id into v_chat_id from public.chats c where c.members @> array[v_uid,v_other]::uuid[]
      and cardinality(c.members)=2 limit 1;
    if v_chat_id is null then raise exception 'PRIVATE_CHAT_NOT_FOUND' using errcode='42501'; end if;
    return query
    select q.id,q.sender_id,q.type,
      case when q.body_enc is not null then extensions.pgp_sym_decrypt(q.body_enc,public._msg_key()) else q.body end,
      q.media_url,q.duration,q.waveform,q.reactions,q.created_at,q.reply_to,q.edited_at
    from (
      select m.id,m.sender_id,m.type,m.body,m.body_enc,m.media_url,m.duration,m.waveform,m.reactions,m.created_at,m.reply_to,m.edited_at
      from public.chat_messages m where m.chat_id=v_chat_id and (m.expires_at is null or m.expires_at>now())
        and (p_before is null or m.created_at<p_before)
      order by m.created_at desc,m.id desc limit v_limit
    ) q order by q.created_at asc,q.id asc;
  else
    select m.entity_type,m.entity_uuid into v_type,v_entity_uuid from public.hoviyat_peer_identity_map m
      where m.peer_id=abs(p_peer_id) and m.entity_type in ('group','channel') limit 1;
    if v_type='group' then
      if not exists(select 1 from public.groups g where g.id=v_entity_uuid and v_uid=any(g.members) and not coalesce(g.is_blocked,false)) then
        raise exception 'GROUP_ACCESS_DENIED' using errcode='42501';
      end if;
      return query
      select q.id,q.sender_id,q.type,q.body,q.media_url,q.duration,q.waveform,q.reactions,q.created_at,q.reply_to,q.edited_at
      from (
        select m.id,m.sender_id,m.type,m.body,m.media_url,m.duration,m.waveform,m.reactions,m.created_at,m.reply_to,m.edited_at
        from public.group_messages m where m.group_id=v_entity_uuid and (m.expires_at is null or m.expires_at>now())
          and (p_before is null or m.created_at<p_before)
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
        from public.channel_posts m where m.channel_id=v_entity_uuid and m.deleted_at is null
          and (m.expires_at is null or m.expires_at>now())
          and (p_before is null or m.created_at<p_before)
        order by m.created_at desc,m.id desc limit v_limit
      ) q order by q.created_at asc,q.id asc;
    else raise exception 'CONVERSATION_PEER_UNAVAILABLE' using errcode='42501'; end if;
  end if;
  insert into public._rate_events(uid,kind) values(v_uid,'webk_message_history');
end;
$function$;

create or replace function public.claim_hoviyat_expired_media_cleanup(p_limit integer default 100)
returns table(id bigint,bucket_id text,object_path text)
language plpgsql security definer
set search_path = public,private,pg_catalog
as $function$
begin
  return query
  with candidates as (
    select q.id from private.hoviyat_expired_media_queue q
      where q.processed_at is null and q.attempts<12
      order by q.queued_at for update skip locked
      limit greatest(1,least(coalesce(p_limit,100),500))
  ), claimed as (
    update private.hoviyat_expired_media_queue q set attempts=attempts+1
      from candidates c where q.id=c.id
      returning q.id,q.bucket_id,q.object_path
  )
  select claimed.id,claimed.bucket_id,claimed.object_path from claimed;
end;
$function$;

create or replace function public.finish_hoviyat_expired_media_cleanup(p_id bigint,p_success boolean,p_error text default null)
returns boolean language plpgsql security definer
set search_path = public,private,pg_catalog
as $function$
begin
  if p_success then
    update private.hoviyat_expired_media_queue set processed_at=now(),last_error=null
      where id=p_id and processed_at is null;
  else
    update private.hoviyat_expired_media_queue set last_error=left(coalesce(p_error,'Storage cleanup failed'),500)
      where id=p_id and processed_at is null;
  end if;
  return found;
end;
$function$;

create or replace function public.get_hoviyat_expired_media_cleanup_config()
returns table(cleanup_token text)
language sql security definer
set search_path = public,vault,pg_catalog
as $function$
  select decrypted_secret from vault.decrypted_secrets
    where name='hoviyat_expiry_cleanup_token' limit 1;
$function$;

create or replace function private.request_hoviyat_expired_media_cleanup()
returns bigint language plpgsql security definer
set search_path = public,private,vault,net,pg_catalog
as $function$
declare v_token text; v_request_id bigint;
begin
  select decrypted_secret into v_token from vault.decrypted_secrets
    where name='hoviyat_expiry_cleanup_token' limit 1;
  if coalesce(v_token,'')='' then raise exception 'HOVIYAT_EXPIRY_CLEANUP_TOKEN_MISSING'; end if;
  select net.http_post(
    url:='https://ejftgzrrjttntbsapjgz.supabase.co/functions/v1/hoviyat-expiry-cleanup',
    body:='{}'::jsonb,
    headers:=jsonb_build_object('Content-Type','application/json','x-hoviyat-cleanup-token',v_token),
    timeout_milliseconds:=10000
  ) into v_request_id;
  return v_request_id;
end;
$function$;

do $$
begin
  if not exists(select 1 from vault.secrets where name='hoviyat_expiry_cleanup_token') then
    perform vault.create_secret(encode(gen_random_bytes(32),'hex'),'hoviyat_expiry_cleanup_token',
      'HOVIYAT scheduled storage cleanup webhook authentication token');
  end if;
end $$;

create or replace function private.seed_hoviyat_chat_ttl()
returns trigger language plpgsql security definer
set search_path=public,private,pg_catalog
as $function$
declare v_period integer;
begin
  if auth.uid() is null or not (auth.uid()=any(coalesce(new.members,'{}'::uuid[]))) then return new; end if;
  select default_auto_delete_period into v_period from public.hoviyat_privacy_preferences where uid=auth.uid();
  if coalesce(v_period,0)>0 then
    insert into public.hoviyat_conversation_ttl(scope_type,scope_id,period_seconds,set_by)
    values('chat',new.id,v_period,auth.uid()) on conflict(scope_type,scope_id) do nothing;
  end if;
  return new;
end;
$function$;
drop trigger if exists trg_hoviyat_chat_default_ttl on public.chats;
create trigger trg_hoviyat_chat_default_ttl after insert on public.chats for each row execute function private.seed_hoviyat_chat_ttl();

create or replace function private.seed_hoviyat_owned_scope_ttl()
returns trigger language plpgsql security definer
set search_path=public,private,pg_catalog
as $function$
declare v_period integer; v_type text;
begin
  v_type:=case when tg_table_name='groups' then 'group' else 'channel' end;
  select default_auto_delete_period into v_period from public.hoviyat_privacy_preferences where uid=new.owner_id;
  if coalesce(v_period,0)>0 then
    insert into public.hoviyat_conversation_ttl(scope_type,scope_id,period_seconds,set_by)
    values(v_type,new.id::text,v_period,new.owner_id) on conflict(scope_type,scope_id) do nothing;
  end if;
  return new;
end;
$function$;
drop trigger if exists trg_hoviyat_group_default_ttl on public.groups;
create trigger trg_hoviyat_group_default_ttl after insert on public.groups for each row execute function private.seed_hoviyat_owned_scope_ttl();
drop trigger if exists trg_hoviyat_channel_default_ttl on public.channels;
create trigger trg_hoviyat_channel_default_ttl after insert on public.channels for each row execute function private.seed_hoviyat_owned_scope_ttl();

revoke all on function private.hoviyat_resolve_ttl_scope(bigint,uuid) from public,anon,authenticated;
revoke all on function private.apply_hoviyat_message_ttl() from public,anon,authenticated;
revoke all on function private.seed_hoviyat_chat_ttl() from public,anon,authenticated;
revoke all on function private.seed_hoviyat_owned_scope_ttl() from public,anon,authenticated;
revoke all on function private.request_hoviyat_expired_media_cleanup() from public,anon,authenticated;
revoke all on function public.set_hoviyat_history_ttl(bigint,integer) from public,anon;
revoke all on function public.get_hoviyat_history_ttl(bigint) from public,anon;
revoke all on function public.cleanup_expired_hoviyat_messages(integer) from public,anon,authenticated;
revoke all on function public.get_hoviyat_messages(bigint,integer,timestamptz) from public,anon;
revoke all on function public.claim_hoviyat_expired_media_cleanup(integer) from public,anon,authenticated;
revoke all on function public.finish_hoviyat_expired_media_cleanup(bigint,boolean,text) from public,anon,authenticated;
revoke all on function public.get_hoviyat_expired_media_cleanup_config() from public,anon,authenticated;
grant execute on function public.set_hoviyat_history_ttl(bigint,integer) to authenticated;
grant execute on function public.get_hoviyat_history_ttl(bigint) to authenticated;
grant execute on function public.cleanup_expired_hoviyat_messages(integer) to service_role;
grant execute on function public.get_hoviyat_messages(bigint,integer,timestamptz) to authenticated;
grant execute on function public.claim_hoviyat_expired_media_cleanup(integer) to service_role;
grant execute on function public.finish_hoviyat_expired_media_cleanup(bigint,boolean,text) to service_role;
grant execute on function public.get_hoviyat_expired_media_cleanup_config() to service_role;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    begin
      perform cron.unschedule(jobid) from cron.job where jobname='hoviyat-expired-message-cleanup';
      perform cron.schedule('hoviyat-expired-message-cleanup','* * * * *','select public.cleanup_expired_hoviyat_messages(1000);');
      perform cron.unschedule(jobid) from cron.job where jobname='hoviyat-expired-media-cleanup';
      perform cron.schedule('hoviyat-expired-media-cleanup','* * * * *','select private.request_hoviyat_expired_media_cleanup();');
    exception when others then
      raise warning 'Could not schedule HOVIYAT message/media cleanup: %',sqlerrm;
    end;
  end if;
end $$;
