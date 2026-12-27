do $$
declare
  v_definition text;
  v_old text;
begin
  v_definition:=pg_get_functiondef(
    'public.hoviyat_update_chat_settings(text,uuid,jsonb)'::regprocedure
  );
  v_old:='when v_key in (''title'',''description'',''about'',''rules'',''username'',''is_public'',''welcome_message'') then ''change_info''';
  if position(v_old in v_definition)=0 then raise exception 'CHAT_SETTINGS_RIGHTS_MAP_ANCHOR_MISSING'; end if;
  v_definition:=replace(v_definition,v_old,
    'when v_key=''welcome_message'' and p_chat_type=''group'' then ''manage_welcome_messages'' '||
    'when v_key in (''title'',''description'',''about'',''rules'',''username'',''is_public'') then ''change_info'''
  );

  v_old:='elsif v_key=''paid_messages_enabled'' then update public.channels set paid_messages_enabled=v_bool where id=p_chat_id;'||chr(10)||
         '      else raise exception ''UNSUPPORTED_CHANNEL_SETTING|%''';
  if position(v_old in v_definition)=0 then raise exception 'SCHEDULED_POSTS_SETTING_BRANCH_ANCHOR_MISSING'; end if;
  v_definition:=replace(v_definition,v_old,
    'elsif v_key=''paid_messages_enabled'' then update public.channels set paid_messages_enabled=v_bool where id=p_chat_id;'||chr(10)||
    '      elsif v_key=''scheduled_posts_enabled'' then update public.channels set scheduled_posts_enabled=v_bool where id=p_chat_id;'||chr(10)||
    '      else raise exception ''UNSUPPORTED_CHANNEL_SETTING|%'''
  );
  execute v_definition;

  v_definition:=pg_get_functiondef('public._channels_guard()'::regprocedure);
  v_old:='when ''name'',''description'',''photo_url'',''username'',''is_public'',';
  if position(v_old in v_definition)=0 then raise exception 'CHANNEL_WELCOME_MESSAGE_GUARD_ANCHOR_MISSING'; end if;
  v_definition:=replace(v_definition,v_old,
    'when ''name'',''description'',''photo_url'',''username'',''is_public'',''welcome_message'','
  );
  execute v_definition;
end
$$;
