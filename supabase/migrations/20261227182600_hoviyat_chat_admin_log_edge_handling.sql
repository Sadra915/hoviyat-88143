do $$
declare
  v_definition text;
begin
  v_definition:=pg_get_functiondef('private.hoviyat_log_chat_admin_change()'::regprocedure);
  v_definition:=replace(v_definition,'return coalesce(new,old);','if tg_op=''DELETE'' then return old; else return new; end if;');
  execute v_definition;

  v_definition:=pg_get_functiondef('public.hoviyat_get_chat_admin_logs(text,uuid,bigint,integer,text,jsonb,uuid[])'::regprocedure);
  v_definition:=replace(
    v_definition,
    'begin\n  if v_uid is null',
    'begin\n  if p_flags is null or jsonb_typeof(p_flags)<>''object'' then p_flags:=''{}''::jsonb; end if;\n  if v_uid is null'
  );
  execute v_definition;
end
$$;
