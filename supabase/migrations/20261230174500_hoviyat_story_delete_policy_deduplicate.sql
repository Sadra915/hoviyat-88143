-- Avoid duplicate permissive DELETE policies. The pre-existing
-- stories_delete_own_admin policy already authorizes the owner and admins.
drop policy if exists stories_delete_own on public.stories;
