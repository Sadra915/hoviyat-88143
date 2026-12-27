-- Persist membership intervals so pre-history visibility is enforced by PostgreSQL RLS.
create table if not exists public.hoviyat_chat_memberships (
  chat_type text not null check (chat_type in ('group','channel')),
  chat_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key(chat_type,chat_id,user_id)
);
create index if not exists hoviyat_chat_memberships_user_idx
  on public.hoviyat_chat_memberships(user_id,chat_type,chat_id);
alter table public.hoviyat_chat_memberships enable row level security;
revoke all on public.hoviyat_chat_memberships from anon,authenticated;
grant all on public.hoviyat_chat_memberships to service_role;
grant select on public.hoviyat_chat_memberships to authenticated;

drop policy if exists hoviyat_chat_memberships_select_self_or_admin on public.hoviyat_chat_memberships;
create policy hoviyat_chat_memberships_select_self_or_admin
  on public.hoviyat_chat_memberships for select to authenticated
  using (
    user_id=(select auth.uid())
    or private.hoviyat_can_manage_chat(chat_type,chat_id,(select auth.uid()),'view_participants')
  );

create or replace function private.hoviyat_sync_chat_memberships()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_type text;
  v_chat_id uuid;
  v_old_members uuid[];
  v_new_members uuid[];
  v_created_at timestamptz;
  v_uid uuid;
begin
  if tg_table_name='groups' then
    v_type:='group';
    v_chat_id:=new.id;
    v_new_members:=coalesce(new.members,'{}'::uuid[]);
    v_created_at:=coalesce(new.created_at,now());
    if tg_op='INSERT' then
      foreach v_uid in array v_new_members loop
        insert into public.hoviyat_chat_memberships(chat_type,chat_id,user_id,joined_at,left_at)
        values(v_type,v_chat_id,v_uid,v_created_at,null)
        on conflict(chat_type,chat_id,user_id) do nothing;
      end loop;
      return new;
    end if;
    v_old_members:=coalesce(old.members,'{}'::uuid[]);
  else
    v_type:='channel';
    v_chat_id:=new.id;
    v_new_members:=coalesce(new.subscribers,'{}'::uuid[]);
    v_created_at:=coalesce(new.created_at,now());
    if tg_op='INSERT' then
      foreach v_uid in array v_new_members loop
        insert into public.hoviyat_chat_memberships(chat_type,chat_id,user_id,joined_at,left_at)
        values(v_type,v_chat_id,v_uid,v_created_at,null)
        on conflict(chat_type,chat_id,user_id) do nothing;
      end loop;
      return new;
    end if;
    v_old_members:=coalesce(old.subscribers,'{}'::uuid[]);
  end if;

  foreach v_uid in array v_new_members loop
    if not (v_uid=any(v_old_members)) then
      insert into public.hoviyat_chat_memberships(chat_type,chat_id,user_id,joined_at,left_at)
      values(v_type,v_chat_id,v_uid,now(),null)
      on conflict(chat_type,chat_id,user_id) do update set joined_at=excluded.joined_at,left_at=null;
    end if;
  end loop;

  foreach v_uid in array v_old_members loop
    if not (v_uid=any(v_new_members)) then
      update public.hoviyat_chat_memberships set left_at=now()
      where chat_type=v_type and chat_id=v_chat_id and user_id=v_uid and left_at is null;
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists hoviyat_group_membership_interval_insert on public.groups;
create trigger hoviyat_group_membership_interval_insert
  after insert on public.groups for each row
  execute function private.hoviyat_sync_chat_memberships();
drop trigger if exists hoviyat_group_membership_interval_update on public.groups;
create trigger hoviyat_group_membership_interval_update
  after update of members on public.groups for each row
  when (old.members is distinct from new.members)
  execute function private.hoviyat_sync_chat_memberships();

drop trigger if exists hoviyat_channel_membership_interval_insert on public.channels;
create trigger hoviyat_channel_membership_interval_insert
  after insert on public.channels for each row
  execute function private.hoviyat_sync_chat_memberships();
drop trigger if exists hoviyat_channel_membership_interval_update on public.channels;
create trigger hoviyat_channel_membership_interval_update
  after update of subscribers on public.channels for each row
  when (old.subscribers is distinct from new.subscribers)
  execute function private.hoviyat_sync_chat_memberships();

-- Backfill old memberships from the conversation creation time, preserving historical access.
insert into public.hoviyat_chat_memberships(chat_type,chat_id,user_id,joined_at,left_at)
select 'group',g.id,m.user_id,coalesce(g.created_at,now()),null
from public.groups g cross join lateral unnest(coalesce(g.members,'{}'::uuid[])) as m(user_id)
on conflict(chat_type,chat_id,user_id) do nothing;

insert into public.hoviyat_chat_memberships(chat_type,chat_id,user_id,joined_at,left_at)
select 'channel',c.id,m.user_id,coalesce(c.created_at,now()),null
from public.channels c cross join lateral unnest(coalesce(c.subscribers,'{}'::uuid[])) as m(user_id)
on conflict(chat_type,chat_id,user_id) do nothing;

drop policy if exists hoviyat_group_messages_pre_history_cutoff on public.group_messages;
create policy hoviyat_group_messages_pre_history_cutoff
  on public.group_messages as restrictive for select to authenticated
  using (
    not exists(
      select 1 from public.groups g
      where g.id=group_id and g.pre_history_hidden
    )
    or exists(
      select 1
      from public.groups g
      join public.hoviyat_chat_memberships m
        on m.chat_type='group' and m.chat_id=g.id and m.user_id=(select auth.uid())
      where g.id=group_id and m.left_at is null
        and (
          (select auth.uid())=g.owner_id
          or (select auth.uid())=any(coalesce(g.admins,'{}'::uuid[]))
          or created_at>=m.joined_at
        )
    )
  );

drop policy if exists hoviyat_channel_posts_pre_history_cutoff on public.channel_posts;
create policy hoviyat_channel_posts_pre_history_cutoff
  on public.channel_posts as restrictive for select to authenticated
  using (
    not exists(
      select 1 from public.channels c
      where c.id=channel_id and c.pre_history_hidden
    )
    or exists(
      select 1
      from public.channels c
      join public.hoviyat_chat_memberships m
        on m.chat_type='channel' and m.chat_id=c.id and m.user_id=(select auth.uid())
      where c.id=channel_id and m.left_at is null
        and (
          (select auth.uid())=c.owner_id
          or (select auth.uid())=any(coalesce(c.admins,'{}'::uuid[]))
          or created_at>=m.joined_at
        )
    )
  );

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_chat_memberships') then
    alter publication supabase_realtime add table public.hoviyat_chat_memberships;
  end if;
end $$;
