-- Preserve the legacy economy picker semantics: return all chats the user owns/admins;
-- presentation layers may decide whether a given feature requires a public destination.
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
      where g.owner_id=v_uid or v_uid=any(coalesce(g.admins,'{}'::uuid[]));
  else
    return query
      select c.id,(c.owner_id=v_uid)
      from public.channels c
      where c.owner_id=v_uid or v_uid=any(coalesce(c.admins,'{}'::uuid[]));
  end if;
end;
$$;

-- Former members can retain their own membership history, but cannot enumerate
-- other former members through the membership table.
drop policy if exists hoviyat_chat_memberships_select_self_or_admin on public.hoviyat_chat_memberships;
create policy hoviyat_chat_memberships_select_self_or_admin
  on public.hoviyat_chat_memberships for select to authenticated
  using (
    user_id=(select auth.uid())
    or (
      left_at is null
      and private.hoviyat_can_manage_chat(chat_type,chat_id,(select auth.uid()),'view_participants')
    )
    or (
      left_at is null and chat_type='group'
      and exists (
        select 1 from public.groups g
        where g.id=chat_id and not g.participants_hidden
          and (select auth.uid())=any(coalesce(g.members,'{}'::uuid[]))
      )
    )
    or (
      left_at is null and chat_type='channel'
      and exists (
        select 1 from public.channels c
        where c.id=chat_id and not c.participants_hidden
          and (select auth.uid())=any(coalesce(c.subscribers,'{}'::uuid[]))
      )
    )
  );
