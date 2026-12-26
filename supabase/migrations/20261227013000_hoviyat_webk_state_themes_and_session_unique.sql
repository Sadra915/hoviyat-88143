alter table public.hoviyat_webk_state
  drop constraint if exists hoviyat_webk_state_key_allowed;
alter table public.hoviyat_webk_state
  add constraint hoviyat_webk_state_key_allowed
  check (state_key = any(array[
    'settings','pinnedOrders','filtersArr','recentSearch','recentlyClosedChats',
    'hiddenPinnedMessages','closedReplyKeyboards','droppedForceReplies',
    'hideChatJoinRequests','confirmedWebViews','confirmedGames',
    'hiddenSimilarChannels','birthdayContactsDismissedDayKey',
    'dontShowPaidMessageWarningFor','notifySettings','chatThemes'
  ]::text[]));

drop index if exists public.user_sessions_auth_session_id_uidx;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.user_sessions'::regclass
      and conname='user_sessions_auth_session_id_key'
  ) then
    alter table public.user_sessions
      add constraint user_sessions_auth_session_id_key unique(auth_session_id);
  end if;
end $$;
