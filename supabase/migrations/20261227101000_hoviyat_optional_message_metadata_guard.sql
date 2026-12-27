-- Use the row's JSON representation for optional message metadata columns.
-- This keeps strict guards compatible with older groups/channels schemas that may
-- not contain a dedicated last_sender_id column.
do $$
declare
  v_def text;
  v_replacement text := '(v_new ? ''last_sender_id'' and (v_new->>''last_sender_id'')::uuid is distinct from v_uid)';
begin
  v_def:=pg_get_functiondef('public._groups_guard()'::regprocedure);
  if position('new.last_sender_id is distinct from v_uid' in v_def)>0 then
    v_def:=replace(v_def,'new.last_sender_id is distinct from v_uid',v_replacement);
    execute v_def;
  end if;

  v_def:=pg_get_functiondef('public._channels_guard()'::regprocedure);
  if position('new.last_sender_id is distinct from v_uid' in v_def)>0 then
    v_def:=replace(v_def,'new.last_sender_id is distinct from v_uid',v_replacement);
    execute v_def;
  end if;
end $$;
