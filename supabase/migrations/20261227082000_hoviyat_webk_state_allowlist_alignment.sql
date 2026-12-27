-- Restore the full allowlist already used by the HOVIYAT Web K adapter.
-- Earlier table constraints omitted three keys that stateStore.ts persists.
alter table public.hoviyat_webk_state
  drop constraint if exists hoviyat_webk_state_key_allowed;

alter table public.hoviyat_webk_state
  add constraint hoviyat_webk_state_key_allowed check (
    state_key in (
      'settings',
      'pinnedOrders','filtersArr','recentSearch','recentlyClosedChats',
      'hiddenPinnedMessages','closedReplyKeyboards','droppedForceReplies',
      'hideChatJoinRequests','confirmedWebViews','confirmedGames',
      'hiddenSimilarChannels','birthdayContactsDismissedDayKey',
      'dontShowPaidMessageWarningFor','notifySettings',
      'chatThemes','chatWallpapers'
    )
  );

comment on constraint hoviyat_webk_state_key_allowed on public.hoviyat_webk_state
  is 'Allowlisted non-secret Web K state keys synchronized by telegram-webk/adapter/stateStore.ts.';
