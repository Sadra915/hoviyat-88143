-- Apply the Stories table's privacy rules to the private story-media bucket.
-- This closes a Storage read path that previously allowed every authenticated
-- user to read any active story media even when the owner had selected contacts-only.

create or replace function private.hoviyat_story_media_read_allowed(
  p_storage_path text,
  p_viewer_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_story_id uuid;
  v_owner_id uuid;
  v_expires_at timestamptz;
  v_archived_at timestamptz;
begin
  if p_viewer_id is null or auth.uid() is distinct from p_viewer_id
     or p_storage_path is null or length(p_storage_path)>512 then
    return false;
  end if;

  select s.id,s.user_id,s.expires_at,s.archived_at
    into v_story_id,v_owner_id,v_expires_at,v_archived_at
  from public.stories s
  where s.media_url='storage://story-media/'||p_storage_path
  limit 1;

  if v_story_id is null then
    return false;
  end if;

  -- Owners can still retrieve their own archived/expired media; admins keep
  -- the moderation path. Other viewers must pass active-story visibility.
  if v_owner_id=p_viewer_id or coalesce(public.is_admin(),false) then
    return true;
  end if;

  if v_expires_at<=pg_catalog.now() or v_archived_at is not null then
    return false;
  end if;

  return private.hoviyat_story_visible(v_story_id,p_viewer_id);
end;
$function$;

revoke all on function private.hoviyat_story_media_read_allowed(text,uuid) from public,anon;
grant execute on function private.hoviyat_story_media_read_allowed(text,uuid) to authenticated;

drop policy if exists story_media_select on storage.objects;
create policy story_media_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id='story-media'
    and private.hoviyat_story_media_read_allowed(name,(select auth.uid()))
  );

comment on function private.hoviyat_story_media_read_allowed(text,uuid) is
  'Authorizes private Story Storage reads using the same viewer-bound visibility rules as Stories table RLS.';
