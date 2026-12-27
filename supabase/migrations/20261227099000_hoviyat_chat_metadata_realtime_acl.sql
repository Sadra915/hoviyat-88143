-- Enable secure realtime delivery for invite and member restriction state.
grant select on public.hoviyat_chat_invite_links to authenticated;
drop policy if exists hoviyat_chat_invite_links_select_managers on public.hoviyat_chat_invite_links;
create policy hoviyat_chat_invite_links_select_managers
  on public.hoviyat_chat_invite_links
  for select to authenticated
  using (
    created_by=(select auth.uid())
    or private.hoviyat_can_manage_chat(chat_type,chat_id,(select auth.uid()),'invite_users')
  );

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_chat_member_restrictions') then
      alter publication supabase_realtime add table public.hoviyat_chat_member_restrictions;
    end if;
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_chat_invite_links') then
      alter publication supabase_realtime add table public.hoviyat_chat_invite_links;
    end if;
  end if;
end $$;
