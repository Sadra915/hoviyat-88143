-- Preserve access to legacy private media objects that used
-- <chat-uuid>_<uploader-uuid>/<filename> paths.
-- New uploads use <chat-uuid>/<uploader-uuid>/<filename>.
drop policy if exists chat_media_select_auth on storage.objects;
create policy chat_media_select_auth
on storage.objects
for select to authenticated
using (
  bucket_id='chat-media'
  and exists (
    select 1
    from public.chats c
    where c.id = case
      when substring(split_part(name,'/',1) from 37 for 1)='_'
        and substring(split_part(name,'/',1) from 38 for 36) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then substring(split_part(name,'/',1) from 1 for 36)
      else split_part(name,'/',1)
    end
    and (select auth.uid())=any(c.members)
  )
);
