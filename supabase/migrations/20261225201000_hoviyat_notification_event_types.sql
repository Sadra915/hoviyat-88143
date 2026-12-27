begin;

alter table public.notifications
  drop constraint if exists notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type = any (array[
    'story_like'::text,
    'story_reply'::text,
    'story_view'::text,
    'system'::text,
    'new_message'::text,
    'group_message'::text,
    'admin_stars_grant'::text,
    'admin_premium_grant'::text,
    'admin_premium_revoke'::text
  ]));

comment on constraint notifications_type_check on public.notifications is
  'Allowed HOVIYAT notification event types, including messaging and administrator economy events.';

commit;