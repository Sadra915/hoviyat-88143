-- Restore the first-party HOVIYAT Mini App product after the temporary
-- retirement migration. No tables or historical rows are dropped. Existing
-- sessions remain revoked; users must launch a fresh 15-minute session.
-- Public anonymous access remains disabled. Admin RPCs still call is_admin().

DO $restore$
DECLARE
  v_signature text;
BEGIN
  FOR v_signature IN
    SELECT format('%I.%I(%s)',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid))
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public'
      AND p.proname ILIKE '%mini_app%'
  LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION '||v_signature||
      ' FROM PUBLIC, anon, authenticated, service_role';
  END LOOP;
END
$restore$;

-- Authenticated end-user API: catalogue, launch/install, revoke own session,
-- and user-scoped session helpers.
GRANT EXECUTE ON FUNCTION public.get_hoviyat_mini_apps() TO authenticated;
GRANT EXECUTE ON FUNCTION public.launch_hoviyat_mini_app(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.install_hoviyat_mini_app(uuid,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_hoviyat_mini_app_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_hoviyat_mini_app_context(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_request(uuid,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_request_premium(uuid,text) TO authenticated;

-- Authenticated admin endpoints. Each function independently enforces
-- public.is_admin(); granting EXECUTE does not bypass the administrator check.
GRANT EXECUTE ON FUNCTION public.admin_list_hoviyat_mini_apps() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_upsert_hoviyat_mini_app(
  uuid,text,text,text,text,text,text,text,text,text[],text,text,integer
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_hoviyat_mini_app_screenshots(uuid,jsonb) TO authenticated;

-- Service-role-only API used by the Edge Function. These grants are never
-- given to anon or authenticated users; the Edge Function validates short-lived
-- per-session bearer tokens, exact Origin, capability scopes and request limits.
GRANT EXECUTE ON FUNCTION public.resolve_hoviyat_mini_app_session(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_api_rate_allow(uuid,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_context(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_create_premium_request(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_create_stars_topup(uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_send_gift(uuid,uuid,text,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_send_notification(uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_apply_theme(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_send_data(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_storage_get(uuid,uuid,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hoviyat_mini_app_storage_set(uuid,uuid,uuid,text,jsonb) TO service_role;

-- Explicitly keep all first-party Mini App RPCs unavailable to anonymous users.
REVOKE ALL ON FUNCTION public.get_hoviyat_mini_apps() FROM anon;
REVOKE ALL ON FUNCTION public.launch_hoviyat_mini_app(uuid,text) FROM anon;
REVOKE ALL ON FUNCTION public.install_hoviyat_mini_app(uuid,boolean) FROM anon;
REVOKE ALL ON FUNCTION public.revoke_hoviyat_mini_app_session(uuid) FROM anon;
