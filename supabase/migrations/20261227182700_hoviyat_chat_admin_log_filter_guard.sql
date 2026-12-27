do $$
declare v_definition text;
begin
  v_definition:=pg_get_functiondef(
    'public.hoviyat_get_chat_admin_logs(text,uuid,bigint,integer,text,jsonb,uuid[])'::regprocedure
  );
  if position('p_flags is null' in v_definition)=0 then
    v_definition:=replace(
      v_definition,
      'begin'||chr(10)||'  if v_uid is null',
      'begin'||chr(10)||'  if p_flags is null or jsonb_typeof(p_flags)<>''object'' then p_flags:=''{}''::jsonb; end if;'||chr(10)||'  if v_uid is null'
    );
  end if;
  if position('p_flags is null' in v_definition)=0 then
    raise exception 'ADMIN_LOG_FLAGS_GUARD_INSERT_FAILED';
  end if;
  execute v_definition;
end
$$;
