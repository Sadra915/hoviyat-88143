-- Recent emoji reactions use the existing per-user Web K state table.
-- No reaction or sticker catalogue table is introduced.
alter table public.hoviyat_webk_state
  drop constraint if exists hoviyat_webk_state_key_allowed;

alter table public.hoviyat_webk_state
  add constraint hoviyat_webk_state_key_allowed
  check (state_key = any (array[
    'settings',
    'pinnedOrders',
    'filtersArr',
    'recentSearch',
    'recentlyClosedChats',
    'hiddenPinnedMessages',
    'closedReplyKeyboards',
    'droppedForceReplies',
    'hideChatJoinRequests',
    'confirmedWebViews',
    'confirmedGames',
    'hiddenSimilarChannels',
    'birthdayContactsDismissedDayKey',
    'dontShowPaidMessageWarningFor',
    'notifySettings',
    'chatThemes',
    'chatWallpapers',
    'recentReactions'
  ]::text[]));
