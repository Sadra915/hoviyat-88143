create or replace function public._only_reactions_changed()
returns trigger
language plpgsql
set search_path = public,pg_catalog
as $function$
declare
  v_edit_mode text:=current_setting('app.hoviyat_message_edit',true);
  v_server_write text:=current_setting('app.hoviyat_server_write',true);
begin
  -- Only SECURITY DEFINER server-owned RPCs set this transaction-local marker.
  -- This is required for TTL backfills and cleanup metadata; it is not exposed as an RPC.
  if v_server_write='1' and current_user='postgres' then
    return new;
  end if;

  if (to_jsonb(new)-'reactions') is distinct from (to_jsonb(old)-'reactions') then
    if v_edit_mode in ('self','admin')
       and (to_jsonb(new)-array['reactions','body','body_enc','edited_at']::text[])
           is not distinct from
           (to_jsonb(old)-array['reactions','body','body_enc','edited_at']::text[])
       and new.type='text'
       and new.edited_at is distinct from old.edited_at
       and old.created_at>=now()-interval '48 hours'
       and (
         (v_edit_mode='self' and auth.uid()=old.sender_id)
         or v_edit_mode='admin'
       ) then
      return new;
    end if;
    raise exception 'فقط ری‌اکشن یا ویرایش مجاز پیام قابل تغییر است';
  end if;
  return new;
end;
$function$;
