-- Supabase-persisted allowlisted UI state for the original Web K shell.
-- Auth/session identity remains in Supabase Auth; these are non-secret UI preferences only.

create table if not exists public.hoviyat_webk_state (
  uid uuid not null references auth.users(id) on delete cascade,
  state_key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  constraint hoviyat_webk_state_pkey primary key (uid,state_key),
  constraint hoviyat_webk_state_key_allowed check (
    state_key in (
      'pinnedOrders','filtersArr','recentSearch','recentlyClosedChats',
      'hiddenPinnedMessages','closedReplyKeyboards','droppedForceReplies',
      'hideChatJoinRequests','confirmedWebViews','confirmedGames',
      'hiddenSimilarChannels','birthdayContactsDismissedDayKey',
      'dontShowPaidMessageWarningFor','notifySettings'
    )
  ),
  constraint hoviyat_webk_state_value_size check (pg_column_size(value) <= 65536)
);

create index if not exists hoviyat_webk_state_updated_idx
  on public.hoviyat_webk_state(uid,updated_at desc);

alter table public.hoviyat_webk_state enable row level security;

drop policy if exists hoviyat_webk_state_select_own on public.hoviyat_webk_state;
create policy hoviyat_webk_state_select_own
  on public.hoviyat_webk_state for select to authenticated
  using (uid = (select auth.uid()));

drop policy if exists hoviyat_webk_state_insert_own on public.hoviyat_webk_state;
create policy hoviyat_webk_state_insert_own
  on public.hoviyat_webk_state for insert to authenticated
  with check (uid = (select auth.uid()));

drop policy if exists hoviyat_webk_state_update_own on public.hoviyat_webk_state;
create policy hoviyat_webk_state_update_own
  on public.hoviyat_webk_state for update to authenticated
  using (uid = (select auth.uid()))
  with check (uid = (select auth.uid()));

drop policy if exists hoviyat_webk_state_delete_own on public.hoviyat_webk_state;
create policy hoviyat_webk_state_delete_own
  on public.hoviyat_webk_state for delete to authenticated
  using (uid = (select auth.uid()));

revoke all on table public.hoviyat_webk_state from anon, public;
grant select,insert,update,delete on table public.hoviyat_webk_state to authenticated;
grant all on table public.hoviyat_webk_state to service_role;
