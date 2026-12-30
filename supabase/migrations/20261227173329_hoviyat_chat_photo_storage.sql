-- Dedicated public avatar storage bucket; uploads remain owner/admin controlled.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values(
  'hoviyat-chat-photos','hoviyat-chat-photos',true,5242880,
  array['image/jpeg','image/png','image/webp','image/avif']
)
on conflict(id) do update set public=true,file_size_limit=5242880,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists hoviyat_chat_photos_upload on storage.objects;
create policy hoviyat_chat_photos_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id='hoviyat-chat-photos'
    and (storage.foldername(name))[1]=(select auth.uid())::text
    and (storage.foldername(name))[2] in ('group','channel')
    and private.hoviyat_can_manage_chat(
      (storage.foldername(name))[2],
      ((storage.foldername(name))[3])::uuid,
      (select auth.uid()),
      'change_info'
    )
  );

drop policy if exists hoviyat_chat_photos_delete on storage.objects;
create policy hoviyat_chat_photos_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id='hoviyat-chat-photos'
    and owner_id=(select auth.uid())::text
  );

create or replace function public.hoviyat_set_chat_photo(
  p_chat_type text,p_chat_id uuid,p_storage_path text,p_public_url text
) returns text
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_expected_prefix text;
  v_allowed_url_prefix text:='https://ejftgzrrjttntbsapjgz.supabase.co/storage/v1/object/public/hoviyat-chat-photos/';
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null then raise exception 'INVALID_CHAT_TYPE'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'change_info') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;

  if coalesce(p_storage_path,'')='' then
    if p_public_url is not null and p_public_url<>'' then raise exception 'INVALID_CHAT_PHOTO_URL'; end if;
    if p_chat_type='group' then update public.groups set photo_url=null where id=p_chat_id;
    else update public.channels set photo_url=null where id=p_chat_id; end if;
    return null;
  end if;

  v_expected_prefix:=v_uid::text||'/'||p_chat_type||'/'||p_chat_id::text||'/';
  if left(p_storage_path,char_length(v_expected_prefix))<>v_expected_prefix then
    raise exception 'CHAT_PHOTO_PATH_NOT_OWNED' using errcode='42501';
  end if;
  if p_public_url<>v_allowed_url_prefix||p_storage_path then
    raise exception 'CHAT_PHOTO_URL_MISMATCH' using errcode='22023';
  end if;
  if not exists(
    select 1 from storage.objects o
    where o.bucket_id='hoviyat-chat-photos'
      and o.name=p_storage_path
      and o.owner_id=v_uid::text
  ) then raise exception 'CHAT_PHOTO_OBJECT_NOT_FOUND' using errcode='42501'; end if;

  if p_chat_type='group' then update public.groups set photo_url=p_public_url where id=p_chat_id;
  else update public.channels set photo_url=p_public_url where id=p_chat_id;
  end if;
  return p_public_url;
end;
$$;
revoke all on function public.hoviyat_set_chat_photo(text,uuid,text,text) from public,anon;
grant execute on function public.hoviyat_set_chat_photo(text,uuid,text,text) to authenticated;
