create or replace function public.hoviyat_mini_app_send_data(
  p_session_id uuid,
  p_data text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_user uuid;
  v_app uuid;
  v_data text:=coalesce(p_data,'');
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select s.user_id,s.app_id into v_user,v_app
  from public.hoviyat_mini_app_sessions s
  where s.id=p_session_id and s.revoked_at is null and s.expires_at>now()
    and 'data.send'=any(s.capabilities);
  if v_user is null then
    raise exception 'Mini App data-send capability denied' using errcode='42501';
  end if;
  if octet_length(v_data)>4096 then
    raise exception 'MINI_APP_DATA_TOO_LARGE' using errcode='22023';
  end if;

  insert into public.hoviyat_mini_app_events(app_id,user_id,session_id,event_type,event_data)
  values(v_app,v_user,p_session_id,'data_received',jsonb_build_object('data',v_data));

  return jsonb_build_object('accepted',true,'bytes',octet_length(v_data));
end;
$function$;

revoke all on function public.hoviyat_mini_app_send_data(uuid,text) from public,anon,authenticated;
grant execute on function public.hoviyat_mini_app_send_data(uuid,text) to service_role;
