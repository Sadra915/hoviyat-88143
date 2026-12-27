do $$
declare
  v_definition text;
  v_before integer;
begin
  v_definition:=pg_get_functiondef('public.get_hoviyat_messages_v2(bigint,integer,timestamptz)'::regprocedure);
  v_before:=length(v_definition)-length(replace(v_definition,'and (m.expires_at is null or m.expires_at>now())',''));
  if v_before=0 then raise exception 'HISTORY_V2_EXPIRY_FILTER_ANCHOR_MISSING'; end if;
  v_definition:=replace(v_definition,
    'and (m.expires_at is null or m.expires_at>now())',
    'and m.deleted_at is null and (m.expires_at is null or m.expires_at>now())'
  );
  v_definition:=replace(v_definition,
    'and m.deleted_at is null and (m.expires_at is null or m.expires_at>now()) and m.deleted_at is null',
    'and m.deleted_at is null and (m.expires_at is null or m.expires_at>now())'
  );
  execute v_definition;
end
$$;
