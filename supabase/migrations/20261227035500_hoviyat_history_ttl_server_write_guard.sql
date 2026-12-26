create or replace function public.set_hoviyat_history_ttl(p_peer_id bigint,p_period_seconds integer)
returns integer
language plpgsql
security definer
set search_path = public,private,auth,pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid();
  v_scope_type text;
  v_scope_id text;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not private.user_action_allowed(v_uid,'change_privacy') then
    raise exception 'This action is not allowed for this account' using errcode='42501';
  end if;
  if p_period_seconds is null or p_period_seconds not between 0 and 31536000 then
    raise exception 'Auto-delete period must be between 0 and 365 days' using errcode='22023';
  end if;
  select r.scope_type,r.scope_id into v_scope_type,v_scope_id
  from private.hoviyat_resolve_ttl_scope(p_peer_id,v_uid) r;

  if p_period_seconds=0 then
    delete from public.hoviyat_conversation_ttl
    where scope_type=v_scope_type and scope_id=v_scope_id;
  else
    insert into public.hoviyat_conversation_ttl(scope_type,scope_id,period_seconds,set_by)
    values(v_scope_type,v_scope_id,p_period_seconds,v_uid)
    on conflict(scope_type,scope_id) do update
      set period_seconds=excluded.period_seconds,set_by=excluded.set_by,updated_at=now();
  end if;

  perform set_config('app.hoviyat_server_write','1',true);
  if p_period_seconds=0 then
    update public.chat_messages set expires_at=null
      where v_scope_type='chat' and chat_id=v_scope_id and (expires_at is null or expires_at>now());
    update public.group_messages set expires_at=null
      where v_scope_type='group' and group_id::text=v_scope_id and (expires_at is null or expires_at>now());
    update public.channel_posts set expires_at=null
      where v_scope_type='channel' and channel_id::text=v_scope_id and (expires_at is null or expires_at>now());
  else
    update public.chat_messages
      set expires_at=created_at+make_interval(secs=>p_period_seconds)
      where v_scope_type='chat' and chat_id=v_scope_id and deleted_at is null
        and (expires_at is null or expires_at>now());
    update public.group_messages
      set expires_at=created_at+make_interval(secs=>p_period_seconds)
      where v_scope_type='group' and group_id::text=v_scope_id and deleted_at is null
        and (expires_at is null or expires_at>now());
    update public.channel_posts
      set expires_at=created_at+make_interval(secs=>p_period_seconds)
      where v_scope_type='channel' and channel_id::text=v_scope_id and deleted_at is null
        and (expires_at is null or expires_at>now());
  end if;
  perform set_config('app.hoviyat_server_write','',true);
  return p_period_seconds;
exception when others then
  perform set_config('app.hoviyat_server_write','',true);
  raise;
end;
$function$;
