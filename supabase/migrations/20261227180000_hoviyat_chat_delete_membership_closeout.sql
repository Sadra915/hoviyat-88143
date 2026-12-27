-- Close membership intervals on chat deletion so former members refresh/remove stale dialogs.
create or replace function private.hoviyat_emit_chat_metadata_event()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_chat_type text;
  v_chat_id uuid;
  v_event text:=tg_op;
  v_actor uuid:=(select auth.uid());
begin
  if tg_table_name='groups' then
    v_chat_type:='group';
  else
    v_chat_type:='channel';
  end if;
  if tg_op='DELETE' then
    v_chat_id:=old.id;
    update public.hoviyat_chat_memberships
      set left_at=coalesce(left_at,now())
      where chat_type=v_chat_type and chat_id=v_chat_id and left_at is null;
  else
    v_chat_id:=new.id;
  end if;
  insert into public.hoviyat_chat_metadata_events(chat_type,chat_id,event_type,actor_id)
  values(v_chat_type,v_chat_id,v_event,v_actor);
  if tg_op='DELETE' then return old; else return new; end if;
end;
$$;
