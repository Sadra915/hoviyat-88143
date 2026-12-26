-- Extend the existing HOVIYAT gift catalog with themes consumed by the
-- original Telegram Web K chat-theme picker. Gifts still use the existing
-- gift purchase/send ledger and no replacement UI is introduced.
alter table public.hoviyat_gift_catalog
  add column if not exists theme_enabled boolean not null default false,
  add column if not exists chat_theme_emoticon text,
  add column if not exists chat_theme_settings jsonb not null default '{}'::jsonb;

alter table public.hoviyat_gift_catalog
  drop constraint if exists hoviyat_gift_catalog_theme_settings_object;
alter table public.hoviyat_gift_catalog
  add constraint hoviyat_gift_catalog_theme_settings_object
  check (jsonb_typeof(chat_theme_settings) = 'object');

insert into public.hoviyat_gift_catalog
  (gift_key,title,emoji,price_stars,active,description,rarity,premium_only,sort_order,theme_enabled,chat_theme_emoticon,chat_theme_settings)
values
  ('theme_sunset','تم هدیه‌ای غروب','🌇',75,true,'تم اختصاصی غروب برای گفتگوهای هویت','rare',false,210,true,'🌇',
   '{"base_theme":"baseThemeClassic","accent_color":15105590,"outbox_accent_color":14444063,"message_colors":[16758198,15105590]}'::jsonb),
  ('theme_ocean','تم هدیه‌ای اقیانوس','🌊',90,true,'تم اختصاصی آبی اقیانوسی برای گفتگوهای هویت','rare',false,220,true,'🌊',
   '{"base_theme":"baseThemeClassic","accent_color":4766207,"outbox_accent_color":3197662,"message_colors":[8961279,4766207]}'::jsonb),
  ('theme_neon','تم هدیه‌ای نئون','💠',120,true,'تم اختصاصی نئون برای گفتگوهای هویت','epic',false,230,true,'💠',
   '{"base_theme":"baseThemeClassic","accent_color":11764095,"outbox_accent_color":9697535,"message_colors":[14276863,11764095]}'::jsonb)
on conflict (gift_key) do update set
  title=excluded.title,
  emoji=excluded.emoji,
  price_stars=excluded.price_stars,
  active=true,
  description=excluded.description,
  rarity=excluded.rarity,
  premium_only=excluded.premium_only,
  sort_order=excluded.sort_order,
  theme_enabled=true,
  chat_theme_emoticon=excluded.chat_theme_emoticon,
  chat_theme_settings=excluded.chat_theme_settings,
  updated_at=now();
