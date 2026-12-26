create or replace function public.touch_my_session(p_device_id text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or p_device_id is null or length(p_device_id) < 8 or length(p_device_id) > 128 then
    return false;
  end if;

  update public.user_sessions
     set last_active_at=now()
   where uid=v_uid
     and device_id=p_device_id
     and revoked_at is null;

  return found;
end;
$$;

comment on function public.touch_my_session(text) is
  'Checks and refreshes the authenticated user own app-device session. Returns false if missing or revoked.';

revoke all on function public.touch_my_session(text) from public, anon;
grant execute on function public.touch_my_session(text) to authenticated;
