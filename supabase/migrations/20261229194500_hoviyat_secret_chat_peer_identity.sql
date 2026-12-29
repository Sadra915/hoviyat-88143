-- Resolve a peer's public key only by an exact username lookup, with rate limiting.
-- This deliberately returns no phone, email, photo, bio, message or private-key material.

CREATE OR REPLACE FUNCTION public.get_secret_chat_peer_identity_by_username(p_username text)
RETURNS TABLE(peer_id uuid, peer_username text, peer_display_name text, peer_secret_pubkey jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_username text := lower(regexp_replace(trim(coalesce(p_username,'')),'^@',''));
  v_calls integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF NOT private.user_action_allowed(v_uid,'secret_chat') THEN
    RAISE EXCEPTION 'SECRET_CHAT_NOT_ALLOWED' USING ERRCODE='42501';
  END IF;
  IF v_username !~ '^[a-z0-9_]{3,20}$' THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_calls
  FROM public._rate_events r
  WHERE r.uid=v_uid AND r.kind='secret_key_lookup'
    AND r.created_at>now()-interval '10 minutes';
  IF v_calls>=20 THEN
    RAISE EXCEPTION 'SECRET_KEY_LOOKUP_RATE_LIMITED' USING ERRCODE='54000';
  END IF;
  INSERT INTO public._rate_events(uid,kind) VALUES(v_uid,'secret_key_lookup');

  RETURN QUERY
  SELECT p.id,p.username,p.display_name,p.secret_pubkey
  FROM public.profiles p
  WHERE lower(p.username)=v_username
    AND p.id<>v_uid
    AND p.secret_pubkey IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.blocked_users b
      WHERE (b.blocker_id=v_uid AND b.blocked_id=p.id)
         OR (b.blocker_id=p.id AND b.blocked_id=v_uid)
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_secret_chat_peer_identity_by_username(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_secret_chat_peer_identity_by_username(text) TO authenticated;

COMMENT ON FUNCTION public.get_secret_chat_peer_identity_by_username(text) IS
  'Exact username lookup for Secret Chat setup; returns only peer UUID, username, display name and public ECDH key under rate limit.';
