-- Use minimal metadata events instead of streaming full group/channel rows
-- after removing direct SELECT on sensitive member/admin columns.
create table if not exists public.hoviyat_chat_metadata_events (
  id bigint generated always as identity primary key,
  chat_type text not null check (chat_type in ('group','channel')),
  chat_id uuid not null,
  event_type text not null check (event_type in ('INSERT','UPDATE','DELETE')),
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists hoviyat_chat_metadata_events_chat_idx
  on public.hoviyat_chat_metadata_events(chat_type,chat_id,created_at desc);
alter table public.hoviyat_chat_metadata_events enable row level security;
revoke all on public.hoviyat_chat_metadata_events from anon,authenticated;
grant select on public.hoviyat_chat_metadata_events to authenticated;
drop policy if exists hoviyat_chat_metadata_events_member_read on public.hoviyat_chat_metadata_events;
create policy hoviyat_chat_metadata_events_member_read
  on public.hoviyat_chat_metadata_events for select to authenticated
  using (
    public.is_admin()
    or (
      chat_type='group'
      and exists(select 1 from public.groups g where g.id=chat_id and (select auth.uid())=any(coalesce(g.members,'{}'::uuid[])))
    )
    or (
      chat_type='channel'
      and exists(select 1 from public.channels c where c.id=chat_id
        and ((select auth.uid())=any(coalesce(c.subscribers,'{}'::uuid[])) or c.is_public))
    )
  );

create or replace function private.hoviyat_emit_chat_metadata_event()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_chat_type text;
  v_chat_id uuid;
  v_event text:=tg_op;
  v_actor uuid:=(select auth.uid());
begin
  if tg_table_name='groups' then
    v_chat_type:='group';
  else
    v_chat_type:='channel';
  end if;
  if tg_op='DELETE' then v_chat_id:=old.id; else v_chat_id:=new.id; end if;
  insert into public.hoviyat_chat_metadata_events(chat_type,chat_id,event_type,actor_id)
  values(v_chat_type,v_chat_id,v_event,v_actor);
  if tg_op='DELETE' then return old; else return new; end if;
end;
$$;

drop trigger if exists hoviyat_groups_metadata_event on public.groups;
create trigger hoviyat_groups_metadata_event
  after insert or update or delete on public.groups
  for each row execute function private.hoviyat_emit_chat_metadata_event();

drop trigger if exists hoviyat_channels_metadata_event on public.channels;
create trigger hoviyat_channels_metadata_event
  after insert or update or delete on public.channels
  for each row execute function private.hoviyat_emit_chat_metadata_event();

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    if exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='groups') then
      alter publication supabase_realtime drop table public.groups;
    end if;
    if exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='channels') then
      alter publication supabase_realtime drop table public.channels;
    end if;
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_chat_metadata_events') then
      alter publication supabase_realtime add table public.hoviyat_chat_metadata_events;
    end if;
  end if;
end $$;

comment on table public.hoviyat_chat_metadata_events is
  'Realtime invalidation events only; never carries member lists or full chat row payloads.';
