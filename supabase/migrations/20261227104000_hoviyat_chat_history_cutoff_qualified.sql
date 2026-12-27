-- Qualify the outer message timestamp in the restrictive RLS predicates.
drop policy if exists hoviyat_group_messages_pre_history_cutoff on public.group_messages;
create policy hoviyat_group_messages_pre_history_cutoff
  on public.group_messages as restrictive for select to authenticated
  using (
    not exists(select 1 from public.groups g where g.id=group_id and g.pre_history_hidden)
    or exists(
      select 1
      from public.groups g
      join public.hoviyat_chat_memberships m
        on m.chat_type='group' and m.chat_id=g.id and m.user_id=(select auth.uid())
      where g.id=group_id and m.left_at is null
        and (
          (select auth.uid())=g.owner_id
          or (select auth.uid())=any(coalesce(g.admins,'{}'::uuid[]))
          or public.group_messages.created_at>=m.joined_at
        )
    )
  );

drop policy if exists hoviyat_channel_posts_pre_history_cutoff on public.channel_posts;
create policy hoviyat_channel_posts_pre_history_cutoff
  on public.channel_posts as restrictive for select to authenticated
  using (
    not exists(select 1 from public.channels c where c.id=channel_id and c.pre_history_hidden)
    or exists(
      select 1
      from public.channels c
      join public.hoviyat_chat_memberships m
        on m.chat_type='channel' and m.chat_id=c.id and m.user_id=(select auth.uid())
      where c.id=channel_id and m.left_at is null
        and (
          (select auth.uid())=c.owner_id
          or (select auth.uid())=any(coalesce(c.admins,'{}'::uuid[]))
          or public.channel_posts.created_at>=m.joined_at
        )
    )
  );
