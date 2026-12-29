-- Retire only the duplicate HOVIYAT-owned Mini App product.
-- Telegram Web K's own Web App UI is intentionally not affected.
-- Keep the schema and historical rows for audit/rollback; do not DROP tables.

UPDATE public.hoviyat_mini_apps
SET status='suspended',updated_at=now()
WHERE status<>'suspended';

UPDATE public.hoviyat_mini_app_sessions
SET revoked_at=coalesce(revoked_at,now())
WHERE revoked_at IS NULL;

-- Fail closed across every public first-party Mini App RPC, including
-- catalogue/admin endpoints and service-role helpers used by the retired Edge Function.
DO $retire$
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
$retire$;

-- RLS stays enabled on all hoviyat_mini_app_* tables; client table privileges
-- remain revoked. Historical schema/data are retained intentionally.
