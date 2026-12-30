-- Restore privacy-safe RLS for the existing HOVIYAT Stories backend.
-- The Storage bucket remains private. Existing story rows and media are not rewritten.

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

  select s.user_id
    into v_owner_id
  from public.stories s
  where s.id=p_story_id
    and s.expires_at>pg_catalog.now()
    and s.archived_at is null;

  if v_owner_id is null then
    return false;
  end if;

  if v_owner_id=p_viewer_id then
    return true;
  end if;

  -- Preserve the existing moderation capability without keeping the old
  -- broad permissive SELECT policy that bypassed story-owner privacy.
  if public.is_admin() then
    return true;
  end if;

  -- Either account's active block prevents access. The story owner may also
  -- hide only their stories from a person without blocking messages entirely.
  if exists (
    select 1
    from public.blocked_users b
    where (
      b.blocker_id=v_owner_id
      and b.blocked_id=p_viewer_id
      and (b.is_blocked or b.block_my_stories_from)
    ) or (
      b.blocker_id=p_viewer_id
      and b.blocked_id=v_owner_id
      and b.is_blocked
    )
  ) then
    return false;
  end if;

  select coalesce(
    (select pp.story_visibility
       from public.hoviyat_privacy_preferences pp
      where pp.uid=v_owner_id),
    'contacts'
  ) into v_visibility;

  if v_visibility='everyone' then
    return true;
  elsif v_visibility='contacts' then
    return exists (
      select 1
      from public.hoviyat_contacts c
      where c.owner_id=v_owner_id
        and c.contact_id=p_viewer_id
    );
  end if;

  -- 'nobody' and 'close_friends' fail closed. There is no independent
  -- close-friends membership table/authorization model in this backend yet.
  return false;
end;
$function$;

revoke all on function private.hoviyat_story_visible(uuid,uuid) from public,anon;
grant execute on function private.hoviyat_story_visible(uuid,uuid) to authenticated;

alter table public.stories enable row level security;

-- Remove the previous permissive policy: permissive SELECT policies combine
-- with OR, so leaving it would bypass the new visibility helper below.
drop policy if exists stories_select_active_or_owner_admin on public.stories;
drop policy if exists stories_update_own on public.stories;

drop policy if exists stories_select_visible on public.stories;
create policy stories_select_visible
  on public.stories
  for select
  to authenticated
  using (private.hoviyat_story_visible(id,(select auth.uid())));

drop policy if exists stories_insert_own on public.stories;
create policy stories_insert_own
  on public.stories
  for insert
  to authenticated
  with check (
    user_id=(select auth.uid())
    and private.user_action_allowed((select auth.uid()),'story')
  );

drop policy if exists stories_delete_own on public.stories;
create policy stories_delete_own
  on public.stories
  for delete
  to authenticated
  using (user_id=(select auth.uid()));

-- Direct client edits could rewrite ownership, media pointers or expiry.
-- The existing Story composer only inserts; archival/edit APIs must be
-- implemented as narrowly scoped RPCs before UPDATE is re-enabled.
revoke update on public.stories from authenticated;

-- Child activity must never be attached to a story the caller cannot see.
-- Restrictive policies intersect with the existing self/owner policies.
drop policy if exists story_views_visibility_gate on public.story_views;
create policy story_views_visibility_gate
  on public.story_views
  as restrictive
  for insert
  to authenticated
  with check (
    user_id=(select auth.uid())
    and private.hoviyat_story_visible(story_id,(select auth.uid()))
  );

drop policy if exists story_views_update_visibility_gate on public.story_views;
create policy story_views_update_visibility_gate
  on public.story_views
  as restrictive
  for update
  to authenticated
  using (
    user_id=(select auth.uid())
    and private.hoviyat_story_visible(story_id,(select auth.uid()))
  )
  with check (
    user_id=(select auth.uid())
    and private.hoviyat_story_visible(story_id,(select auth.uid()))
  );

drop policy if exists story_likes_visibility_gate on public.story_likes;
create policy story_likes_visibility_gate
  on public.story_likes
  as restrictive
  for insert
  to authenticated
  with check (
    user_id=(select auth.uid())
    and private.hoviyat_story_visible(story_id,(select auth.uid()))
  );

drop policy if exists story_reactions_visibility_gate on public.story_reactions;
create policy story_reactions_visibility_gate
  on public.story_reactions
  as restrictive
  for insert
  to authenticated
  with check (
    user_id=(select auth.uid())
    and private.hoviyat_story_visible(story_id,(select auth.uid()))
  );

drop policy if exists story_reactions_update_visibility_gate on public.story_reactions;
create policy story_reactions_update_visibility_gate
  on public.story_reactions
  as restrictive
  for update
  to authenticated
  using (
    user_id=(select auth.uid())
    and private.hoviyat_story_visible(story_id,(select auth.uid()))
  )
  with check (
    user_id=(select auth.uid())
    and private.hoviyat_story_visible(story_id,(select auth.uid()))
  );

drop policy if exists story_replies_visibility_gate on public.story_replies;
create policy story_replies_visibility_gate
  on public.story_replies
  as restrictive
  for insert
  to authenticated
  with check (
    sender_id=(select auth.uid())
    and private.hoviyat_story_visible(story_id,(select auth.uid()))
  );

comment on function private.hoviyat_story_visible(uuid,uuid) is
  'Fail-closed story visibility check for authenticated viewers: author privacy, contacts, and bilateral blocking.';
