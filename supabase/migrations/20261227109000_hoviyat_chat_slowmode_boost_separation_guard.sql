-- Force the slow-mode calculation to ignore the personal Boost exemption flag.
do $$
declare
  v_def text;
  v_anchor text := '  v_required_interval:=greatest(0,coalesce(v_slow,0));';
  v_replacement text := '  v_boost_exempt:=false; -- personal Boost exemptions must not bypass chat-wide slow mode' || E'\n' ||
                        '  v_required_interval:=greatest(0,coalesce(v_slow,0));';
begin
  v_def:=pg_get_functiondef('private.hoviyat_guard_chat_member_restriction()'::regprocedure);
  if position(v_anchor in v_def)=0 then raise exception 'SLOW_MODE_GUARD_ANCHOR_MISSING'; end if;
  v_def:=replace(v_def,v_anchor,v_replacement);
  execute v_def;
end $$;
