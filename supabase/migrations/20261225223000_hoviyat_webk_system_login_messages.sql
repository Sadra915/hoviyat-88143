alter table public.notifications
  drop constraint if exists notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (
    type = any(array[
      'story_like','story_reply','story_view','system','new_message','group_message',
      'admin_stars_grant','admin_premium_grant','admin_premium_revoke','gift_received',
      'admin_gift_grant','paid_post_sale','paid_post_deactivated','paid_post_refund',
      'boost_activated','security_login'
    ]::text[])
  );

create table if not exists public.hoviyat_system_events (
  message_id bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('login')),
  session_id uuid not null,
  title text not null,
  body text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint hoviyat_system_event_session_unique unique(user_id,event_type,session_id)
);

create index if not exists hoviyat_system_events_user_history_idx on public.hoviyat_system_events(user_id,created_at desc);
alter table public.hoviyat_system_events enable row level security;
revoke all on public.hoviyat_system_events from public,anon,authenticated;
grant all on public.hoviyat_system_events to service_role;

create or replace function public.record_hoviyat_login_event()
returns table(message_id bigint,event_id uuid,title text,body text,created_at timestamptz,read_at timestamptz)
language plpgsql security definer set search_path=''
as $function$
declare
  v_uid uuid:=auth.uid();
  v_session uuid;
  v_row public.hoviyat_system_events;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  begin v_session:=(auth.jwt()->>'session_id')::uuid;
  exception when others then v_session:=null; end;
  if v_session is null then raise exception 'AUTH_SESSION_ID_MISSING' using errcode='28000'; end if;

  insert into public.hoviyat_system_events(user_id,event_type,session_id,title,body,metadata)
  values(v_uid,'login',v_session,'ورود جدید به حساب هویت',
    'یک نشست جدید برای حساب هویت شما ثبت شد. اگر این ورود متعلق به شما نیست، نشست‌های فعال و تنظیمات امنیتی حسابتان را بررسی کنید.',
    jsonb_build_object('source','hoviyat_webk','session_id',v_session))
  on conflict(user_id,event_type,session_id) do nothing
  returning * into v_row;

  if v_row.id is not null then
    insert into public.notifications(user_id,type,target_id,metadata)
    values(v_uid,'security_login',v_row.id,jsonb_build_object('title',v_row.title,'body',v_row.body,'source','hoviyat_webk'));
  else
    select * into v_row from public.hoviyat_system_events e
      where e.user_id=v_uid and e.event_type='login' and e.session_id=v_session limit 1;
  end if;
  return query select v_row.message_id,v_row.id,v_row.title,v_row.body,v_row.created_at,v_row.read_at;
end;
$function$;
revoke all on function public.record_hoviyat_login_event() from public,anon;
grant execute on function public.record_hoviyat_login_event() to authenticated;

create or replace function public.get_hoviyat_system_messages(p_limit integer default 50,p_before timestamptz default null)
returns table(message_id bigint,event_id uuid,title text,body text,created_at timestamptz,read_at timestamptz,event_type text)
language plpgsql security definer set search_path=''
as $function$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  return query select e.message_id,e.id,e.title,e.body,e.created_at,e.read_at,e.event_type
  from public.hoviyat_system_events e where e.user_id=v_uid and (p_before is null or e.created_at<p_before)
  order by e.created_at desc,e.message_id desc limit greatest(1,least(coalesce(p_limit,50),200));
end;
$function$;
revoke all on function public.get_hoviyat_system_messages(integer,timestamptz) from public,anon;
grant execute on function public.get_hoviyat_system_messages(integer,timestamptz) to authenticated;

create or replace function public.get_hoviyat_system_unread_count()
returns integer language sql security definer set search_path=''
as $function$
  select count(*)::integer from public.hoviyat_system_events e
  where e.user_id=auth.uid() and e.read_at is null;
$function$;
revoke all on function public.get_hoviyat_system_unread_count() from public,anon;
grant execute on function public.get_hoviyat_system_unread_count() to authenticated;

create or replace function public.mark_hoviyat_system_messages_read()
returns integer language plpgsql security definer set search_path=''
as $function$
declare v_uid uuid:=auth.uid(); v_count integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  update public.hoviyat_system_events set read_at=coalesce(read_at,now())
    where user_id=v_uid and read_at is null;
  get diagnostics v_count=row_count;
  update public.notifications set read_at=coalesce(read_at,now())
    where user_id=v_uid and type='security_login' and read_at is null;
  return v_count;
end;
$function$;
revoke all on function public.mark_hoviyat_system_messages_read() from public,anon;
grant execute on function public.mark_hoviyat_system_messages_read() to authenticated;
