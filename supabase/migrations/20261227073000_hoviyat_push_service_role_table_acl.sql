-- Permit the trusted Edge Function service role to read and prune expired
-- browser push subscriptions. RLS stays enabled and client roles receive no
-- table privileges; only the backend service_role gets these two capabilities.
grant select, delete on table public.hoviyat_push_subscriptions to service_role;
