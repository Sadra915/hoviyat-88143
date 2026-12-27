create table if not exists public.hoviyat_read_marker_events (
  id bigint generated always as identity primary key,
  chat_type text not null check(chat_type in ('chat','group')),
  chat_id text not null,
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists hoviyat_read_marker_events_chat_idx
  on public.hoviyat_read_marker_events(chat_type,chat_id,created_at desc);
alter table public.hoviyat_read_marker_events enable row level security;
revoke all on public.hoviyat_read_marker_events from public,anon;
grant select on public.hoviyat_read_marker_events to authenticated;

create or replace function private.hoviyat_can_read_read_marker_event(p_chat_type text,p_chat_id text,p_uid uuid)
returns boolean
language sql
security definer
set search_path=''
stable
as $$
  select case p_chat_type
    when 'chat' then exists(
      select 1 from public.chats c where c.id=p_chat_id and p_uid=any(coalesce(c.members,'{}'::uuid[]))
    )
    when 'group' then exists(
      select 1 from public.groups g where g.id=p_chat_id::uuid and p_uid=any(coalesce(g.members,'{}'::uuid[]))
    )
    else false
  end;
$$;
revoke all on function private.hoviyat_can_read_read_marker_event(text,text,uuid) from public,anon;
grant execute on function private.hoviyat_can_read_read_marker_event(text,text,uuid) to authenticated;

drop policy if exists hoviyat_read_marker_events_member_read on public.hoviyat_read_marker_events;
create policy hoviyat_read_marker_events_member_read
  on public.hoviyat_read_marker_events for select to authenticated
  using(private.hoviyat_can_read_read_marker_event(chat_type,chat_id,(select auth.uid())));

create or replace function private.hoviyat_emit_read_marker_event()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_type text;
  v_id text;
begin
  if old.last_read is not distinct from new.last_read then return new; end if;
  v_type:=case when tg_table_name='chats' then 'chat' else 'group' end;
  v_id:=new.id::text;
  insert into public.hoviyat_read_marker_events(chat_type,chat_id,actor_id)
  values(v_type,v_id,(select auth.uid()));
  return new;
end;
$$;
revoke all on function private.hoviyat_emit_read_marker_event() from public,anon,authenticated;

drop trigger if exists hoviyat_chats_read_marker_event on public.chats;
create trigger hoviyat_chats_read_marker_event
  after update of last_read on public.chats
  for each row execute function private.hoviyat_emit_read_marker_event();
drop trigger if exists hoviyat_groups_read_marker_event on public.groups;
create trigger hoviyat_groups_read_marker_event
  after update of last_read on public.groups
  for each row execute function private.hoviyat_emit_read_marker_event();

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_read_marker_events') then
    alter publication supabase_realtime add table public.hoviyat_read_marker_events;
  end if;
end
$$;
