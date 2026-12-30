-- Allow a signed-in user to update only their own presence fields.
-- This avoids routing Telegram's account.updateStatus call to MTProto in HOVIYAT.
CREATE OR REPLACE FUNCTION public.set_my_hoviyat_online_status(p_online boolean)
RETURNS TABLE(online boolean, last_seen_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '28000';
  END IF;

  UPDATE public.profiles AS p
     SET online = COALESCE(p_online, false),
         last_seen_at = now()
   WHERE p.id = v_uid
   RETURNING p.online, p.last_seen_at
        INTO online, last_seen_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOVIYAT_SELF_PROFILE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_my_hoviyat_online_status(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_hoviyat_online_status(boolean) TO authenticated;
