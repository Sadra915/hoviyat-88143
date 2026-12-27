do $$
declare v_definition text;
begin
  v_definition:=pg_get_functiondef('public.resolve_hoviyat_message_ids(bigint,uuid[])'::regprocedure);
  if position('on conflict(entity_type,message_uuid)' in lower(v_definition))=0 then
    raise exception 'MESSAGE_IDENTITY_CONFLICT_TARGET_NOT_FOUND';
  end if;
  v_definition:=replace(v_definition,
    'on conflict(entity_type,message_uuid)',
    'on conflict on constraint hoviyat_message_identity_entity_uuid_key'
  );
  execute v_definition;
end
$$;
