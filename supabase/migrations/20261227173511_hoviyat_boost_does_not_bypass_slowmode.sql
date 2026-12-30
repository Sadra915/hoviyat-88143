-- Boost exemptions apply to explicit personal restrictions, never to the chat-wide slow-mode timer.
do $$
declare
  v_def text;
  v_block text := E'  if v_boost_exempt and coalesce(v_slow,0)>0 then\n    v_required_interval:=case when coalesce(v_anti_spam,false) then 2 else 0 end;\n  end if;\n';
begin
  v_def:=pg_get_functiondef('private.hoviyat_guard_chat_member_restriction()'::regprocedure);
  if position(v_block in v_def)>0 then
    v_def:=replace(v_def,v_block,'');
    execute v_def;
  end if;
end $$;
