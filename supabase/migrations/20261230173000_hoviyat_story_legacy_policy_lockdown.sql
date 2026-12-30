-- Correct the already-applied Stories visibility migration after reviewing
-- the live Production policy set: the legacy permissive policy must be removed.
-- PostgreSQL combines permissive SELECT policies with OR, which would otherwise
-- bypass the new private.hoviyat_story_visible() policy.

create or replace function private.hoviyat_story_visible(
  p_story_id uuid,
  p_viewer_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_owner_id uuid;
  v_visibility text;
begin
  if p_viewer_id is null or auth.uid() is distinct from p_viewer_id then
    return false;
  end if;

  select s.user_id into v_owner_id
  from public.stories s
  where s.id=p_story_id and s.expires_at>pg_catalog.now() and s.archived_at is null;

  if v_owner_id is null then return false; end if;
  if v_owner_id=p_viewer_id then return true; end if;
  if public.is_admin() then return true; end if;

  if exists (
    select 1 from public.blocked_users b
    where (
      b.blocker_id=v_owner_id and b.blocked_id=p_viewer_id
      and (b.is_blocked or b.block_my_stories_from)
    ) or (
      b.blocker_id=p_viewer_id and b.blocked_id=v_owner_id and b.is_blocked
    )
  ) then return false; end if;

  select coalesce(
    (select pp.story_visibility from public.hoviyat_privacy_preferences pp where pp.uid=v_owner_id),
    'contacts'
  ) into v_visibility;

  if v_visibility='everyone' then return true; end if;
  if v_visibility='contacts' then
    return exists (
      select 1 from public.hoviyat_contacts c
      where c.owner_id=v_owner_id and c.contact_id=p_viewer_id
    );
  end if;
  return false;
end;
$function$;

revoke all on function private.hoviyat_story_visible(uuid,uuid) from public,anon;
grant execute on function private.hoviyat_story_visible(uuid,uuid) to authenticated;

drop policy if exists stories_select_active_or_owner_admin on public.stories;
drop policy if exists stories_update_own on public.stories;

-- The strict policy created in the previous migration remains the only
-- permissive SELECT policy for authenticated clients.
