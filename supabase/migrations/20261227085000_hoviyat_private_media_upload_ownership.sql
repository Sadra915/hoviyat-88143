-- Enforce that private conversation media objects belong to the uploader.
-- Object layout: conversation UUID / uploader UUID / opaque filename.
drop policy if exists chat_media_insert_auth on storage.objects;
create policy chat_media_insert_auth
on storage.objects
for insert to authenticated
with check (
  bucket_id='chat-media'
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and exists (
    select 1 from public.chats c
    where c.id=(storage.foldername(name))[1]
      and (select auth.uid())=any(c.members)
  )
  and private.user_action_allowed((select auth.uid()),'send_media')
);

drop policy if exists group_media_insert_auth on storage.objects;
create policy group_media_insert_auth
on storage.objects
for insert to authenticated
with check (
  bucket_id='group-media'
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and exists (
    select 1 from public.groups g
    where g.id::text=(storage.foldername(name))[1]
      and (select auth.uid())=any(coalesce(g.members,'{}'::uuid[]))
      and coalesce((g.permissions->>'media')::boolean,true)
  )
  and private.user_action_allowed((select auth.uid()),'send_media')
);

drop policy if exists channel_media_insert_auth on storage.objects;
create policy channel_media_insert_auth
on storage.objects
for insert to authenticated
with check (
  bucket_id='channel-media'
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and exists (
    select 1 from public.channels c
    where c.id::text=(storage.foldername(name))[1]
      and (select auth.uid())=any(coalesce(c.admins,'{}'::uuid[]))
  )
  and private.user_action_allowed((select auth.uid()),'send_media')
);

drop policy if exists chat_media_delete_own_auth on storage.objects;
create policy chat_media_delete_own_auth
on storage.objects
for delete to authenticated
using (
  bucket_id='chat-media'
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and exists (
    select 1 from public.chats c
    where c.id=(storage.foldername(name))[1]
      and (select auth.uid())=any(c.members)
  )
);

drop policy if exists group_media_delete_own_auth on storage.objects;
create policy group_media_delete_own_auth
on storage.objects
for delete to authenticated
using (
  bucket_id='group-media'
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and exists (
    select 1 from public.groups g
    where g.id::text=(storage.foldername(name))[1]
      and (select auth.uid())=any(coalesce(g.members,'{}'::uuid[]))
  )
);

drop policy if exists channel_media_delete_own_auth on storage.objects;
create policy channel_media_delete_own_auth
on storage.objects
for delete to authenticated
using (
  bucket_id='channel-media'
  and (storage.foldername(name))[2]=(select auth.uid())::text
  and exists (
    select 1 from public.channels c
    where c.id::text=(storage.foldername(name))[1]
      and (select auth.uid())=any(coalesce(c.admins,'{}'::uuid[]))
  )
);
