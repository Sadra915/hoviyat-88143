alter table public.hoviyat_scheduled_messages enable row level security;
drop policy if exists "scheduled own" on public.hoviyat_scheduled_messages;
drop policy if exists hoviyat_scheduled_messages_read_own on public.hoviyat_scheduled_messages;
create policy hoviyat_scheduled_messages_read_own
  on public.hoviyat_scheduled_messages
  for select to authenticated
  using(user_id=(select auth.uid()));

revoke all on public.hoviyat_scheduled_messages from public,anon,authenticated;
grant select on public.hoviyat_scheduled_messages to authenticated;

revoke all on function public.hoviyat_schedule_message(bigint,text,timestamptz,uuid) from public,anon;
revoke all on function public.hoviyat_list_scheduled_messages(bigint,integer) from public,anon;
revoke all on function public.hoviyat_cancel_scheduled_messages(uuid[]) from public,anon;
revoke all on function public.hoviyat_send_scheduled_messages_now(uuid[]) from public,anon;
revoke all on function public.process_hoviyat_scheduled_messages(uuid[]) from public,anon,authenticated;
grant execute on function public.hoviyat_schedule_message(bigint,text,timestamptz,uuid) to authenticated;
grant execute on function public.hoviyat_list_scheduled_messages(bigint,integer) to authenticated;
grant execute on function public.hoviyat_cancel_scheduled_messages(uuid[]) to authenticated;
grant execute on function public.hoviyat_send_scheduled_messages_now(uuid[]) to authenticated;
