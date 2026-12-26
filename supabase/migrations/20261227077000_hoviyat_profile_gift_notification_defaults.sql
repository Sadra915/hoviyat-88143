create or replace function public.get_hoviyat_chat_gift_notifications(p_peer_id bigint)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_other uuid;
  v_chat_id text;
  v_enabled boolean;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_peer_id is null or p_peer_id<=0 then raise exception 'INVALID_GIFT_CHAT' using errcode='22023'; end if;
  select m.entity_uuid into v_other
  from public.hoviyat_peer_identity_map m
  where m.entity_type='user' and m.peer_id=p_peer_id;
  if v_other is null then raise exception 'GIFT_CHAT_NOT_FOUND' using errcode='P0002'; end if;

  -- Reading gifts on one's own profile has no peer chat preference to disable.
  if v_other=v_uid then return true; end if;

  select c.id into v_chat_id
  from public.chats c
  where c.members @> array[v_uid,v_other]::uuid[] and cardinality(c.members)=2
  limit 1;
  if v_chat_id is null then return true; end if;

  select pref.notifications_enabled into v_enabled
  from public.hoviyat_chat_gift_preferences pref
  where pref.chat_id=v_chat_id and pref.user_id=v_uid;
  return coalesce(v_enabled,true);
end;
$function$;

revoke all on function public.get_hoviyat_chat_gift_notifications(bigint) from public,anon;
grant execute on function public.get_hoviyat_chat_gift_notifications(bigint) to authenticated;
