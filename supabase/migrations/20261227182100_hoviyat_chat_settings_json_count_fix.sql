do $$
declare
  v_definition text;
begin
  v_definition:=pg_get_functiondef('public.hoviyat_update_chat_settings(text,uuid,jsonb)'::regprocedure);
  if position('jsonb_object_length(p_settings)' in v_definition)=0 then
    raise exception 'EXPECTED_CHAT_SETTINGS_COUNT_VALIDATION_NOT_FOUND';
  end if;
  v_definition:=replace(
    v_definition,
    'jsonb_object_length(p_settings)',
    '(select count(*) from jsonb_object_keys(p_settings))'
  );
  execute v_definition;
end
$$;
