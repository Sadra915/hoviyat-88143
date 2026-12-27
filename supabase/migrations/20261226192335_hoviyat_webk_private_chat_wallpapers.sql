-- Private wallpaper assets for the original Web K chat wallpaper picker.
create table if not exists public.hoviyat_webk_wallpapers (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp')),
  byte_size bigint not null check (byte_size between 1 and 15728640),
  created_at timestamptz not null default now(),
  constraint hoviyat_webk_wallpapers_owner_path_check
    check (storage_path like user_id::text || '/%')
);
create index if not exists hoviyat_webk_wallpapers_user_created_idx
  on public.hoviyat_webk_wallpapers(user_id, created_at desc);

alter table public.hoviyat_webk_wallpapers enable row level security;
revoke all on public.hoviyat_webk_wallpapers from public, anon, authenticated;
grant select, insert, delete on public.hoviyat_webk_wallpapers to authenticated;

drop policy if exists hoviyat_webk_wallpapers_select_own on public.hoviyat_webk_wallpapers;
create policy hoviyat_webk_wallpapers_select_own
  on public.hoviyat_webk_wallpapers for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists hoviyat_webk_wallpapers_insert_own on public.hoviyat_webk_wallpapers;
create policy hoviyat_webk_wallpapers_insert_own
  on public.hoviyat_webk_wallpapers for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and storage_path like ((select auth.uid())::text || '/%')
  );

drop policy if exists hoviyat_webk_wallpapers_delete_own on public.hoviyat_webk_wallpapers;
create policy hoviyat_webk_wallpapers_delete_own
  on public.hoviyat_webk_wallpapers for delete to authenticated
  using (user_id = (select auth.uid()));

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'hoviyat-chat-wallpapers',
  'hoviyat-chat-wallpapers',
  false,
  15728640,
  array['image/jpeg','image/png','image/webp']::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = 15728640,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists hoviyat_chat_wallpapers_select_own on storage.objects;
create policy hoviyat_chat_wallpapers_select_own
  on storage.objects for select to authenticated
  using (
    bucket_id = 'hoviyat-chat-wallpapers'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists hoviyat_chat_wallpapers_insert_own on storage.objects;
create policy hoviyat_chat_wallpapers_insert_own
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'hoviyat-chat-wallpapers'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and lower(storage.extension(name)) = any(array['jpg','jpeg','png','webp']::text[])
  );

drop policy if exists hoviyat_chat_wallpapers_delete_own on storage.objects;
create policy hoviyat_chat_wallpapers_delete_own
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'hoviyat-chat-wallpapers'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
