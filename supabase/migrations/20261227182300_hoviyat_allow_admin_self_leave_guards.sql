do $$
declare
  v_definition text;
  v_original text;
begin
  v_definition:=pg_get_functiondef('public._groups_guard()'::regprocedure);
  v_original:='when ''admins'' then v_right:=''add_admins'';';
  if position(v_original in v_definition)=0 then
    raise exception 'GROUP_ADMINS_GUARD_ANCHOR_NOT_FOUND';
  end if;
  v_definition:=replace(
    v_definition,
    v_original,
    'when ''admins'' then if new.members=array_remove(old.members,v_uid) then v_right:=null; else v_right:=''add_admins''; end if;'
  );
  execute v_definition;

  v_definition:=pg_get_functiondef('public._channels_guard()'::regprocedure);
  v_original:='when ''admins'' then v_right:=''add_admins'';';
  if position(v_original in v_definition)=0 then
    raise exception 'CHANNEL_ADMINS_GUARD_ANCHOR_NOT_FOUND';
  end if;
  v_definition:=replace(
    v_definition,
    v_original,
    'when ''admins'' then if new.subscribers=array_remove(old.subscribers,v_uid) then v_right:=null; else v_right:=''add_admins''; end if;'
  );
  execute v_definition;
end
$$;
