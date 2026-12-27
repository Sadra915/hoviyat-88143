create or replace function public.hoviyat_send_scheduled_messages_now(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_updated integer;
  v_processed integer;
  v_failed jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_ids),0)=0 or cardinality(p_ids)>100 then raise exception 'INVALID_SCHEDULED_IDS'; end if;
  update public.hoviyat_scheduled_messages
    set status='pending',scheduled_at=clock_timestamp()-interval '1 second',
        last_error=null,updated_at=clock_timestamp()
  where id=any(p_ids) and sender_id=v_uid and status in ('pending','failed');
  get diagnostics v_updated=row_count;
  if v_updated=0 then raise exception 'NO_RETRYABLE_SCHEDULED_MESSAGES'; end if;

  v_processed:=public.process_hoviyat_scheduled_messages(p_ids);
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'error',last_error)),'[]'::jsonb)
    into v_failed
  from public.hoviyat_scheduled_messages
  where id=any(p_ids) and sender_id=v_uid and status='failed';

  if jsonb_array_length(v_failed)>0 then
    return jsonb_build_object('ok',false,'processed_count',v_processed,'failed',v_failed);
  end if;
  return jsonb_build_object('ok',true,'processed_count',v_processed);
end;
$$;
revoke all on function public.hoviyat_send_scheduled_messages_now(uuid[]) from public,anon;
grant execute on function public.hoviyat_send_scheduled_messages_now(uuid[]) to authenticated;

do $$
declare v_definition text;
begin
  v_definition:=pg_get_functiondef('public.hoviyat_list_scheduled_messages(bigint,integer)'::regprocedure);
  if position('last_error' in v_definition)=0 then
    v_definition:=replace(v_definition,
      '''scheduled_at'',m.scheduled_at,''status'',m.status,''created_at'',m.created_at',
      '''scheduled_at'',m.scheduled_at,''status'',m.status,''last_error'',m.last_error,''created_at'',m.created_at'
    );
    execute v_definition;
  end if;
end
$$;
