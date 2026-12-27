-- PostgreSQL does not provide jsonb_object_length(); provide a private immutable helper
-- and resolve it only from a locked-down private search_path in the SECURITY DEFINER RPC.
create or replace function private.jsonb_object_length(p_value jsonb)
returns integer
language sql
immutable
strict
set search_path = pg_catalog
as $$
  select count(*)::integer from jsonb_object_keys(p_value);
$$;
revoke all on function private.jsonb_object_length(jsonb) from public,anon,authenticated;
alter function public.hoviyat_update_chat_settings(text,uuid,jsonb)
  set search_path = private, pg_catalog;
