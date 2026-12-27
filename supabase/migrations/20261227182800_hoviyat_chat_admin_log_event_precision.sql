do $$
declare
  v_definition text;
  v_anchor text;
  v_replacement text;
begin
  v_definition:=pg_get_functiondef('private.hoviyat_log_chat_admin_change()'::regprocedure);
  v_anchor:='elsif tg_table_name=''hoviyat_chat_invite_links'' then';
  v_replacement:=v_anchor||chr(10)||
    '    if tg_op=''UPDATE'' and old.title is not distinct from new.title'||
    ' and old.expires_at is not distinct from new.expires_at'||
    ' and old.usage_limit is not distinct from new.usage_limit'||
    ' and old.request_needed is not distinct from new.request_needed'||
    ' and old.revoked_at is not distinct from new.revoked_at then return new; end if;';
  if position(v_anchor in v_definition)=0 then raise exception 'INVITE_AUDIT_TRIGGER_ANCHOR_MISSING'; end if;
  v_definition:=replace(v_definition,v_anchor,v_replacement);
  execute v_definition;

  v_definition:=pg_get_functiondef(
    'public.group_moderation_action(uuid,uuid,text,integer,text,jsonb,text,boolean)'::regprocedure
  );
  v_anchor:='jsonb_build_object(''duration_minutes'',p_duration_minutes,''reason'',p_reason,''role'',p_role)';
  v_replacement:='jsonb_build_object(''duration_minutes'',p_duration_minutes,''reason'',p_reason,''role'',p_role,''permissions'',p_permissions)';
  if position(v_anchor in v_definition)=0 then raise exception 'GROUP_MODERATION_LOG_DETAILS_ANCHOR_MISSING'; end if;
  v_definition:=replace(v_definition,v_anchor,v_replacement);
  execute v_definition;
end
$$;
