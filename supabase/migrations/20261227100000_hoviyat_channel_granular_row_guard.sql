-- Bring channel row-level guards to the same granular authorization standard as groups.
create or replace function public._channels_guard()
returns trigger
language plpgsql
security definer
set search_path = public, private, auth, pg_catalog
as $$
declare
  v_uid uuid:=auth.uid();
  v_key text;
  v_old jsonb:=to_jsonb(old);
  v_new jsonb:=to_jsonb(new);
  v_right text;
begin
  if coalesce(auth.role(),'')='service_role' or coalesce(public.is_admin(),false) then return new; end if;
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if v_uid=old.owner_id then return new; end if;

  for v_key in
    select key from jsonb_each(v_new)
    where v_old->key is distinct from v_new->key
  loop
    v_right:=null;
    case v_key
      when 'name','description','photo_url','username','is_public',
           'linked_channel_id','discussion_group_id','about' then v_right:='change_info';
      when 'admins' then v_right:='add_admins';
      when 'subscribers' then
        if new.subscribers=array_remove(old.subscribers,v_uid)
           or new.subscribers=(coalesce(old.subscribers,'{}'::uuid[])||v_uid) then
          v_right:=null; -- self-join and self-leave
        elsif old.subscribers <@ new.subscribers
           and cardinality(new.subscribers)=coalesce(cardinality(old.subscribers),0)+1 then
          v_right:='invite_users';
        elsif cardinality(new.subscribers)<cardinality(old.subscribers) then
          v_right:='ban_users';
        else
          v_right:='invite_users';
        end if;
      when 'pinned_message_id','pinned_msg_id' then v_right:='pin_messages';
      when 'slow_mode_seconds','content_protection','participants_hidden','pre_history_hidden',
           'join_to_send','anti_spam_enabled','view_forum_as_messages','autotranslation_enabled',
           'join_approval','signatures_enabled','signatures_profiles_enabled','scheduled_posts_enabled',
           'allowed_reactions','reactions_limit','paid_reactions_enabled','paid_messages_stars',
           'paid_messages_enabled','sticker_set','emoji_set','boosts_to_unblock_restrictions'
        then v_right:='change_permissions';
      when 'last_message','last_message_at','last_sender_id' then
        if new.last_sender_id is distinct from v_uid
          or not exists(
            select 1 from public.channel_posts p
            where p.channel_id=old.id and p.sender_id=v_uid
              and p.created_at>now()-interval '2 minutes'
          ) then
          raise exception 'CHANNEL_MESSAGE_METADATA_IS_SERVER_MANAGED' using errcode='42501';
        end if;
        v_right:=null;
      when 'verified','owner_id','is_blocked','blocked_reason','blocked_at' then
        raise exception 'SYSTEM_ADMIN_REQUIRED_FOR_CHANNEL_FIELD|%',v_key using errcode='42501';
      else
        raise exception 'UNSUPPORTED_CHANNEL_ROW_FIELD|%',v_key using errcode='42501';
    end case;
    if v_right is not null
       and not private.hoviyat_can_manage_chat('channel',old.id,v_uid,v_right) then
      raise exception 'CHANNEL_PERMISSION_DENIED|%|%',v_key,v_right using errcode='42501';
    end if;
  end loop;
  return new;
end;
$$;
