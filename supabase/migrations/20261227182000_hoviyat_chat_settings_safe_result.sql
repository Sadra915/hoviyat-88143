-- Return only safe chat metadata from the SECURITY DEFINER settings RPC.
-- The old implementation serialized the entire row, leaking member/admin arrays and private counters.
create or replace function public.hoviyat_update_chat_settings(
  p_chat_type text,p_chat_id uuid,p_settings jsonb
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_key text;
  v_value jsonb;
  v_right text;
  v_text text;
  v_int integer;
  v_bool boolean;
  v_result jsonb;
  v_allowed_permissions constant text[]:=array[
    'send_messages','forward','media','stickers_gifs','links','view_members','add_users'
  ];
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null or jsonb_typeof(p_settings)<>'object' then
    raise exception 'INVALID_CHAT_SETTINGS' using errcode='22023';
  end if;
  if jsonb_object_length(p_settings)=0 or jsonb_object_length(p_settings)>32 then
    raise exception 'INVALID_CHAT_SETTINGS_COUNT' using errcode='22023';
  end if;

  for v_key,v_value in select key,value from jsonb_each(p_settings) loop
    if v_key='discussion_group_id' then
      raise exception 'USE_HOVIYAT_SET_DISCUSSION_GROUP' using errcode='22023';
    end if;
    v_right:=case
      when v_key in ('title','description','about','rules','username','is_public','welcome_message') then 'change_info'
      else 'change_permissions'
    end;
    if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,v_right) then
      raise exception 'CHAT_PERMISSION_DENIED|%',v_right using errcode='42501';
    end if;

    v_text:=v_value #>> '{}';

    if v_key in ('title','description','about','rules','username','welcome_message') then
      if jsonb_typeof(v_value)<>'string' then
        raise exception 'INVALID_TEXT_SETTING|%',v_key using errcode='22023';
      end if;
    end if;

    if v_key in ('slow_mode_seconds','reactions_limit','max_members','paid_messages_stars') then
      if jsonb_typeof(v_value)<>'number' or v_text !~ '^[0-9]+$' then
        raise exception 'INVALID_CHAT_SETTING|%',v_key using errcode='22023';
      end if;
      v_int:=v_text::integer;
      if v_key='slow_mode_seconds' and v_int not between 0 and 86400 then raise exception 'INVALID_SLOW_MODE' using errcode='22023'; end if;
      if v_key='reactions_limit' and v_int not between 0 and 100 then raise exception 'INVALID_REACTIONS_LIMIT' using errcode='22023'; end if;
      if v_key='max_members' and v_int not between 2 and 200000 then raise exception 'INVALID_MAX_MEMBERS' using errcode='22023'; end if;
      if v_key='paid_messages_stars' and v_int not between 0 and 100000000 then raise exception 'INVALID_PAID_MESSAGE_PRICE' using errcode='22023'; end if;
    end if;

    if v_key in (
      'is_public','join_approval','content_protection','member_tags_enabled','admin_log_enabled','is_forum',
      'participants_hidden','pre_history_hidden','join_to_send','anti_spam_enabled','view_forum_as_messages',
      'autotranslation_enabled','paid_reactions_enabled','comments_enabled','signatures_enabled',
      'signatures_profiles_enabled','scheduled_posts_enabled','paid_messages_enabled'
    ) then
      if jsonb_typeof(v_value)<>'boolean' then raise exception 'INVALID_BOOLEAN_SETTING|%',v_key using errcode='22023'; end if;
      v_bool:=v_text::boolean;
    end if;

    if v_key='username' then
      if coalesce(v_text,'')<>'' and v_text !~ '^[a-z0-9_]{3,30}$' then raise exception 'INVALID_USERNAME' using errcode='22023'; end if;
      if coalesce(v_text,'')<>'' and (
        exists(select 1 from public.groups g where g.username=v_text and g.id<>p_chat_id)
        or exists(select 1 from public.channels c where c.username=v_text and c.id<>p_chat_id)
      ) then raise exception 'USERNAME_ALREADY_TAKEN' using errcode='23505'; end if;
    end if;

    if v_key='allowed_reactions' and v_value<>'null'::jsonb and jsonb_typeof(v_value) not in ('array','object') then
      raise exception 'INVALID_ALLOWED_REACTIONS' using errcode='22023';
    end if;
    if v_key in ('sticker_set','emoji_set') and v_value<>'null'::jsonb and jsonb_typeof(v_value)<>'object' then
      raise exception 'INVALID_STICKER_SET' using errcode='22023';
    end if;
    if v_key='permissions' then
      if p_chat_type<>'group' or jsonb_typeof(v_value)<>'object'
        or exists(
          select 1 from jsonb_each(v_value) e
          where e.key<>all(v_allowed_permissions) or jsonb_typeof(e.value)<>'boolean'
        ) then
        raise exception 'INVALID_GROUP_PERMISSIONS' using errcode='22023';
      end if;
    end if;

    if p_chat_type='group' then
      if v_key='title' then update public.groups set name=left(v_text,80) where id=p_chat_id;
      elsif v_key in ('description','about') then update public.groups set description=left(v_text,4096) where id=p_chat_id;
      elsif v_key='rules' then update public.groups set rules=left(v_text,12000) where id=p_chat_id;
      elsif v_key='username' then update public.groups set username=nullif(v_text,'') where id=p_chat_id;
      elsif v_key='is_public' then update public.groups set is_public=v_bool where id=p_chat_id;
      elsif v_key='slow_mode_seconds' then update public.groups set slow_mode_seconds=v_int where id=p_chat_id;
      elsif v_key='join_approval' then update public.groups set join_approval=v_bool where id=p_chat_id;
      elsif v_key='content_protection' then update public.groups set content_protection=v_bool where id=p_chat_id;
      elsif v_key='welcome_message' then update public.groups set welcome_message=left(v_text,2000) where id=p_chat_id;
      elsif v_key='member_tags_enabled' then update public.groups set member_tags_enabled=v_bool where id=p_chat_id;
      elsif v_key='admin_log_enabled' then update public.groups set admin_log_enabled=v_bool where id=p_chat_id;
      elsif v_key='is_forum' then update public.groups set is_forum=v_bool where id=p_chat_id;
      elsif v_key='participants_hidden' then update public.groups set participants_hidden=v_bool where id=p_chat_id;
      elsif v_key='pre_history_hidden' then update public.groups set pre_history_hidden=v_bool where id=p_chat_id;
      elsif v_key='join_to_send' then update public.groups set join_to_send=v_bool where id=p_chat_id;
      elsif v_key='anti_spam_enabled' then update public.groups set anti_spam_enabled=v_bool where id=p_chat_id;
      elsif v_key='view_forum_as_messages' then update public.groups set view_forum_as_messages=v_bool where id=p_chat_id;
      elsif v_key='autotranslation_enabled' then update public.groups set autotranslation_enabled=v_bool where id=p_chat_id;
      elsif v_key='allowed_reactions' then update public.groups set allowed_reactions=nullif(v_value,'null'::jsonb) where id=p_chat_id;
      elsif v_key='reactions_limit' then update public.groups set reactions_limit=v_int where id=p_chat_id;
      elsif v_key='paid_reactions_enabled' then update public.groups set paid_reactions_enabled=v_bool where id=p_chat_id;
      elsif v_key='sticker_set' then update public.groups set sticker_set=nullif(v_value,'null'::jsonb) where id=p_chat_id;
      elsif v_key='emoji_set' then update public.groups set emoji_set=nullif(v_value,'null'::jsonb) where id=p_chat_id;
      elsif v_key='max_members' then update public.groups set max_members=v_int where id=p_chat_id;
      elsif v_key='permissions' then update public.groups set permissions=v_value where id=p_chat_id;
      else raise exception 'UNSUPPORTED_GROUP_SETTING|%',v_key using errcode='22023';
      end if;
      if not exists(select 1 from public.groups g where g.id=p_chat_id) then raise exception 'GROUP_NOT_FOUND'; end if;
      select to_jsonb(g)-array['members','admins','invite_code','member_info','unread_counts','last_read']::text[]
        into v_result from public.groups g where g.id=p_chat_id;
    else
      if v_key='title' then update public.channels set name=left(v_text,80) where id=p_chat_id;
      elsif v_key in ('description','about') then update public.channels set description=left(v_text,4096) where id=p_chat_id;
      elsif v_key='username' then update public.channels set username=nullif(v_text,'') where id=p_chat_id;
      elsif v_key='is_public' then update public.channels set is_public=v_bool where id=p_chat_id;
      elsif v_key='slow_mode_seconds' then update public.channels set slow_mode_seconds=v_int where id=p_chat_id;
      elsif v_key='join_approval' then update public.channels set join_approval=v_bool where id=p_chat_id;
      elsif v_key='content_protection' then update public.channels set content_protection=v_bool where id=p_chat_id;
      elsif v_key='welcome_message' then update public.channels set welcome_message=left(v_text,2000) where id=p_chat_id;
      elsif v_key='comments_enabled' then update public.channels set comments_enabled=v_bool where id=p_chat_id;
      elsif v_key='signatures_enabled' then update public.channels set signatures_enabled=v_bool where id=p_chat_id;
      elsif v_key='signatures_profiles_enabled' then update public.channels set signatures_profiles_enabled=v_bool where id=p_chat_id;
      elsif v_key='scheduled_posts_enabled' then update public.channels set scheduled_posts_enabled=v_bool where id=p_chat_id;
      elsif v_key='participants_hidden' then update public.channels set participants_hidden=v_bool where id=p_chat_id;
      elsif v_key='pre_history_hidden' then update public.channels set pre_history_hidden=v_bool where id=p_chat_id;
      elsif v_key='join_to_send' then update public.channels set join_to_send=v_bool where id=p_chat_id;
      elsif v_key='anti_spam_enabled' then update public.channels set anti_spam_enabled=v_bool where id=p_chat_id;
      elsif v_key='view_forum_as_messages' then update public.channels set view_forum_as_messages=v_bool where id=p_chat_id;
      elsif v_key='autotranslation_enabled' then update public.channels set autotranslation_enabled=v_bool where id=p_chat_id;
      elsif v_key='allowed_reactions' then update public.channels set allowed_reactions=nullif(v_value,'null'::jsonb) where id=p_chat_id;
      elsif v_key='reactions_limit' then update public.channels set reactions_limit=v_int where id=p_chat_id;
      elsif v_key='paid_reactions_enabled' then update public.channels set paid_reactions_enabled=v_bool where id=p_chat_id;
      elsif v_key='paid_messages_stars' then update public.channels set paid_messages_stars=v_int where id=p_chat_id;
      elsif v_key='paid_messages_enabled' then update public.channels set paid_messages_enabled=v_bool where id=p_chat_id;
      elsif v_key='sticker_set' then update public.channels set sticker_set=nullif(v_value,'null'::jsonb) where id=p_chat_id;
      elsif v_key='emoji_set' then update public.channels set emoji_set=nullif(v_value,'null'::jsonb) where id=p_chat_id;
      else raise exception 'UNSUPPORTED_CHANNEL_SETTING|%',v_key using errcode='22023';
      end if;
      if not exists(select 1 from public.channels c where c.id=p_chat_id) then raise exception 'CHANNEL_NOT_FOUND'; end if;
      select to_jsonb(c)-array['subscribers','admins','invite_code']::text[]
        into v_result from public.channels c where c.id=p_chat_id;
    end if;
  end loop;

  return jsonb_build_object('ok',true,'chat_type',p_chat_type,'chat_id',p_chat_id,'chat',v_result);
end;
$$;
revoke all on function public.hoviyat_update_chat_settings(text,uuid,jsonb) from public,anon;
grant execute on function public.hoviyat_update_chat_settings(text,uuid,jsonb) to authenticated;
