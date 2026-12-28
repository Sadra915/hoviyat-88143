-- Explicitly correlate folder parsing to the outer storage object, not channels.name or groups.name.
begin;
drop policy if exists channel_media_insert_auth on storage.objects;
create policy channel_media_insert_auth on storage.objects for insert to authenticated with check (
  bucket_id='channel-media'
  and (storage.foldername(objects.name))[1]<>''
  and (storage.foldername(objects.name))[2]=(select auth.uid())::text
  and exists (select 1 from public.channels c where c.id::text=(storage.foldername(objects.name))[1]
    and private.hoviyat_can_manage_chat('channel',c.id,(select auth.uid()),'post_messages'))
  and private.user_action_allowed((select auth.uid()),'send_media')
);
drop policy if exists channel_media_delete_own_auth on storage.objects;
create policy channel_media_delete_own_auth on storage.objects for delete to authenticated using (
  bucket_id='channel-media' and (storage.foldername(objects.name))[1]<>''
  and (storage.foldername(objects.name))[2]=(select auth.uid())::text
  and exists(select 1 from public.channels c where c.id::text=(storage.foldername(objects.name))[1])
);
drop policy if exists group_media_insert_auth on storage.objects;
create policy group_media_insert_auth on storage.objects for insert to authenticated with check (
  bucket_id='group-media'
  and (storage.foldername(objects.name))[1]<>''
  and (storage.foldername(objects.name))[2]=(select auth.uid())::text
  and exists (select 1 from public.groups g where g.id::text=(storage.foldername(objects.name))[1]
    and (select auth.uid())=any(coalesce(g.members,'{}'::uuid[]))
    and not coalesce(g.is_blocked,false)
    and ((select auth.uid())=g.owner_id or (select auth.uid())=any(coalesce(g.admins,'{}'::uuid[]))
      or coalesce((g.permissions->>'media')::boolean,true)))
  and private.user_action_allowed((select auth.uid()),'send_media')
);
drop policy if exists group_media_delete_own_auth on storage.objects;
create policy group_media_delete_own_auth on storage.objects for delete to authenticated using (
  bucket_id='group-media' and (storage.foldername(objects.name))[1]<>''
  and (storage.foldername(objects.name))[2]=(select auth.uid())::text
  and exists(select 1 from public.groups g where g.id::text=(storage.foldername(objects.name))[1])
);
commit;
