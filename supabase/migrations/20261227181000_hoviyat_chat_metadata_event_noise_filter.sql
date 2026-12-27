-- Ignore high-frequency message/receipt mutations; emit only chat metadata changes.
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

  if tg_op='UPDATE' then
    if tg_table_name='groups'
       and (to_jsonb(new)-array['last_message','last_message_at','last_sender_id','unread_counts','last_read','member_info'])
         =(to_jsonb(old)-array['last_message','last_message_at','last_sender_id','unread_counts','last_read','member_info']) then
      return new;
    elsif tg_table_name='channels'
       and (to_jsonb(new)-array['last_message','last_message_at'])
         =(to_jsonb(old)-array['last_message','last_message_at']) then
      return new;
    end if;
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
