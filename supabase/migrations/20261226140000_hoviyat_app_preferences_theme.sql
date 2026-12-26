-- Persist the app theme selection per HOVIYAT account.
-- Existing row-level security and column-level table grants remain unchanged.

alter table public.hoviyat_app_preferences
  add column if not exists theme text not null default 'system';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'hoviyat_app_preferences_theme_check'
      and conrelid = 'public.hoviyat_app_preferences'::regclass
  ) then
    alter table public.hoviyat_app_preferences
      add constraint hoviyat_app_preferences_theme_check
      check (theme in ('system','light','dark')) not valid;
  end if;
end
$$;

alter table public.hoviyat_app_preferences
  validate constraint hoviyat_app_preferences_theme_check;
