-- Allow public directory previews without exposing member identities.
-- Authenticated non-members receive only a single count row (user_id NULL).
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
  v_system_admin boolean:=coalesce(public.is_admin(),false);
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
      and (
        v_system_admin
        or exists (
          select 1 from public.hoviyat_chat_memberships self_m
          where self_m.chat_type='group' and self_m.chat_id=g.id
            and self_m.user_id=v_uid and self_m.left_at is null
        )
      )
      and (
        v_system_admin
        or not g.participants_hidden
        or private.hoviyat_can_manage_chat('group',g.id,v_uid,'view_participants')
        or m.user_id=v_uid
      )
    union all
    select g.id,null::uuid,false,false,null::timestamptz,
      (select count(*) from public.hoviyat_chat_memberships cm
       where cm.chat_type='group' and cm.chat_id=g.id and cm.left_at is null)
    from public.groups g
    where g.id=any(p_chat_ids) and g.is_public and not v_system_admin
      and not exists (
        select 1 from public.hoviyat_chat_memberships self_m
        where self_m.chat_type='group' and self_m.chat_id=g.id
          and self_m.user_id=v_uid and self_m.left_at is null
      );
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
      and (
        v_system_admin
        or exists (
          select 1 from public.hoviyat_chat_memberships self_m
          where self_m.chat_type='channel' and self_m.chat_id=c.id
            and self_m.user_id=v_uid and self_m.left_at is null
        )
      )
      and (
        v_system_admin
        or not c.participants_hidden
        or private.hoviyat_can_manage_chat('channel',c.id,v_uid,'view_participants')
        or m.user_id=v_uid
      )
    union all
    select c.id,null::uuid,false,false,null::timestamptz,
      (select count(*) from public.hoviyat_chat_memberships cm
       where cm.chat_type='channel' and cm.chat_id=c.id and cm.left_at is null)
    from public.channels c
    where c.id=any(p_chat_ids) and c.is_public and not v_system_admin
      and not exists (
        select 1 from public.hoviyat_chat_memberships self_m
        where self_m.chat_type='channel' and self_m.chat_id=c.id
          and self_m.user_id=v_uid and self_m.left_at is null
      );
  end if;
end;
$$;
revoke all on function public.hoviyat_get_chat_member_directory(text,uuid[]) from public,anon;
grant execute on function public.hoviyat_get_chat_member_directory(text,uuid[]) to authenticated;
