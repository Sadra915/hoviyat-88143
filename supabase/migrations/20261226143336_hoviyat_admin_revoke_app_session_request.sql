create or replace function public.admin_revoke_session(
  p_session_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_admin uuid := auth.uid();
  v_session public.user_sessions%rowtype;
  v_reason text := left(trim(coalesce(p_reason,'')),500);
begin
  if v_admin is null then
    raise exception 'AUTH_REQUIRED' using errcode='28000';
  end if;

  if not exists (
    select 1
    from public.admin_allowlist a
    where a.uid=v_admin
      and a.enabled=true
      and a.role='superadmin'
  ) then
    raise exception 'SUPERADMIN_REQUIRED' using errcode='42501';
  end if;

  select *
    into v_session
    from public.user_sessions
   where id=p_session_id
   for update;

  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode='P0002';
  end if;

  if v_session.uid=v_admin then
    raise exception 'SELF_SESSION_REVOKE_NOT_ALLOWED' using errcode='42501';
  end if;

  if v_session.revoked_at is null then
    update public.user_sessions
       set revoked_at=now()
     where id=p_session_id;
  end if;

  insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
  values (
    v_admin,
    'session_revoke_requested',
    'session',
    p_session_id,
    jsonb_build_object(
      'uid',v_session.uid,
      'device_id',v_session.device_id,
      'device_label',v_session.device_label,
      'reason',v_reason,
      'effect','app_logout_on_next_session_check'
    )
  );

  return jsonb_build_object(
    'ok',true,
    'session_id',p_session_id,
    'uid',v_session.uid,
    'revoked_at',now(),
    'effect','app_logout_on_next_session_check'
  );
end;
$$;

comment on function public.admin_revoke_session(uuid,text) is
  'Superadmin-only: marks a HOVIYAT app device session for logout at the device next session validation; does not revoke the Supabase JWT immediately.';

revoke all on function public.admin_revoke_session(uuid,text) from public, anon;
grant execute on function public.admin_revoke_session(uuid,text) to authenticated;
