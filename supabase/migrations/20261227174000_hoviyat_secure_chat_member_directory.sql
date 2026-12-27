-- Secure group/channel member lists at the column privilege boundary.
-- Existing canonical groups/channels rows and Web K presentation stay unchanged;
-- member/admin identities are now returned only through an authorization-aware RPC.
drop policy if exists hoviyat_chat_memberships_select_self_or_admin on public.hoviyat_chat_memberships;
create policy hoviyat_chat_memberships_select_self_or_admin
  on public.hoviyat_chat_memberships for select to authenticated
  using (
    user_id=(select auth.uid())
    or private.hoviyat_can_manage_chat(chat_type,chat_id,(select auth.uid()),'view_participants')
    or (
      chat_type='group'
      and exists (
        select 1 from public.groups g
        where g.id=chat_id
          and not g.participants_hidden
          and (select auth.uid())=any(coalesce(g.members,'{}'::uuid[]))
      )
    )
    or (
      chat_type='channel'
      and exists (
        select 1 from public.channels c
        where c.id=chat_id
          and not c.participants_hidden
          and (select auth.uid())=any(coalesce(c.subscribers,'{}'::uuid[]))
      )
    )
  );

create or replace function public.hoviyat_get_chat_member_directory(
  p_chat_type text,
  p_chat_ids uuid[]
)
returns table(
  chat_id uuid,
  user_id uuid,
  is_admin boolean,
  is_owner boolean,
  joined_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path=''
stable
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_count integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_ids is null then
    raise exception 'INVALID_CHAT_DIRECTORY_QUERY' using errcode='22023';
  end if;
  select count(*) into v_count from unnest(p_chat_ids);
  if v_count>300 then raise exception 'CHAT_DIRECTORY_BATCH_TOO_LARGE' using errcode='22023'; end if;

  if p_chat_type='group' then
    return query
    select m.chat_id,m.user_id,
      (m.user_id=any(coalesce(g.admins,'{}'::uuid[]))),
      (m.user_id=g.owner_id),
      m.joined_at,
      (select count(*) from public.hoviyat_chat_memberships cm
       where cm.chat_type='group' and cm.chat_id=g.id and cm.left_at is null)
    from public.groups g
    join public.hoviyat_chat_memberships m
      on m.chat_type='group' and m.chat_id=g.id and m.left_at is null
    where g.id=any(p_chat_ids)
      and exists (
        select 1 from public.hoviyat_chat_memberships self_m
        where self_m.chat_type='group' and self_m.chat_id=g.id
          and self_m.user_id=v_uid and self_m.left_at is null
      )
      and (
        not g.participants_hidden
        or private.hoviyat_can_manage_chat('group',g.id,v_uid,'view_participants')
        or m.user_id=v_uid
      )
    order by m.chat_id,m.joined_at,m.user_id;
  else
    return query
    select m.chat_id,m.user_id,
      (m.user_id=any(coalesce(c.admins,'{}'::uuid[]))),
      (m.user_id=c.owner_id),
      m.joined_at,
      (select count(*) from public.hoviyat_chat_memberships cm
       where cm.chat_type='channel' and cm.chat_id=c.id and cm.left_at is null)
    from public.channels c
    join public.hoviyat_chat_memberships m
      on m.chat_type='channel' and m.chat_id=c.id and m.left_at is null
    where c.id=any(p_chat_ids)
      and exists (
        select 1 from public.hoviyat_chat_memberships self_m
        where self_m.chat_type='channel' and self_m.chat_id=c.id
          and self_m.user_id=v_uid and self_m.left_at is null
      )
      and (
        not c.participants_hidden
        or private.hoviyat_can_manage_chat('channel',c.id,v_uid,'view_participants')
        or m.user_id=v_uid
      )
    order by m.chat_id,m.joined_at,m.user_id;
  end if;
end;
$$;

create or replace function public.hoviyat_get_my_admined_chat_ids(p_chat_type text)
returns table(chat_id uuid,is_owner boolean)
language plpgsql
security definer
set search_path=''
stable
as $$
declare v_uid uuid:=(select auth.uid());
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') then raise exception 'INVALID_CHAT_TYPE' using errcode='22023'; end if;
  if p_chat_type='group' then
    return query
      select g.id,(g.owner_id=v_uid)
      from public.groups g
      where g.is_public and (g.owner_id=v_uid or v_uid=any(coalesce(g.admins,'{}'::uuid[])));
  else
    return query
      select c.id,(c.owner_id=v_uid)
      from public.channels c
      where c.is_public and (c.owner_id=v_uid or v_uid=any(coalesce(c.admins,'{}'::uuid[])));
  end if;
end;
$$;

revoke all on function public.hoviyat_get_chat_member_directory(text,uuid[]) from public,anon;
revoke all on function public.hoviyat_get_my_admined_chat_ids(text) from public,anon;
grant execute on function public.hoviyat_get_chat_member_directory(text,uuid[]) to authenticated;
grant execute on function public.hoviyat_get_my_admined_chat_ids(text) to authenticated;

-- Remove table-wide SELECT (which would override column revokes) and expose only
-- non-sensitive chat metadata. Sensitive arrays remain server-side.
revoke select on public.groups from authenticated;
grant select (
  id,name,description,photo_url,owner_id,member_info,unread_counts,last_message,last_message_at,
  last_sender_id,created_at,permissions,invite_code,rules,max_members,is_public,pinned_message_id,
  is_blocked,blocked_reason,blocked_at,username,is_forum,slow_mode_seconds,join_approval,
  content_protection,welcome_message,member_tags_enabled,admin_log_enabled,last_read,
  participants_hidden,pre_history_hidden,join_to_send,anti_spam_enabled,view_forum_as_messages,
  autotranslation_enabled,allowed_reactions,reactions_limit,paid_reactions_enabled,sticker_set,
  emoji_set,linked_channel_id,boosts_to_unblock_restrictions
) on public.groups to authenticated;

revoke select on public.channels from authenticated;
grant select (
  id,name,description,photo_url,owner_id,is_public,last_message,last_message_at,created_at,
  verified,username,comments_enabled,signatures_enabled,content_protection,slow_mode_seconds,
  welcome_message,scheduled_posts_enabled,participants_hidden,pre_history_hidden,join_to_send,
  join_approval,anti_spam_enabled,view_forum_as_messages,autotranslation_enabled,
  signatures_profiles_enabled,allowed_reactions,reactions_limit,paid_reactions_enabled,
  paid_messages_stars,paid_messages_enabled,sticker_set,emoji_set,discussion_group_id,
  linked_channel_id,boosts_to_unblock_restrictions
) on public.channels to authenticated;

comment on function public.hoviyat_get_chat_member_directory(text,uuid[])
  is 'Lists member identity only when the requester is a current member and participant privacy allows it; otherwise only the caller row is returned.';
