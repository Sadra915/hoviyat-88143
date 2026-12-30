-- Close SQL three-valued-logic gaps in public Secret Chat JWK validation.
-- Every required JWK field must be present before value checks are evaluated.

CREATE OR REPLACE FUNCTION public.publish_secret_public_key(p_pubkey jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_old jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF NOT private.user_action_allowed(v_uid,'secret_chat') THEN
    RAISE EXCEPTION 'SECRET_CHAT_NOT_ALLOWED' USING ERRCODE='42501';
  END IF;
  IF p_pubkey IS NULL OR jsonb_typeof(p_pubkey)<>'object' OR pg_column_size(p_pubkey)>2048 THEN
    RAISE EXCEPTION 'INVALID_SECRET_PUBLIC_KEY' USING ERRCODE='22023';
  END IF;
  IF NOT (p_pubkey ?& ARRAY['kty','crv','x','y']::text[]) THEN
    RAISE EXCEPTION 'SECRET_PUBLIC_KEY_REQUIRED_FIELDS_MISSING' USING ERRCODE='22023';
  END IF;
  IF p_pubkey->>'kty' IS DISTINCT FROM 'EC'
     OR p_pubkey->>'crv' IS DISTINCT FROM 'P-256'
     OR coalesce(p_pubkey->>'x','') !~ '^[A-Za-z0-9_-]{43}$'
     OR coalesce(p_pubkey->>'y','') !~ '^[A-Za-z0-9_-]{43}$'
     OR p_pubkey ? 'd' THEN
    RAISE EXCEPTION 'SECRET_PUBLIC_KEY_MUST_BE_PUBLIC_P256_JWK' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_pubkey) AS key_name
    WHERE key_name NOT IN ('kty','crv','x','y','ext','key_ops','alg','use')
  ) THEN
    RAISE EXCEPTION 'SECRET_PUBLIC_KEY_HAS_UNSUPPORTED_FIELDS' USING ERRCODE='22023';
  END IF;
  IF p_pubkey ? 'key_ops'
     AND (jsonb_typeof(p_pubkey->'key_ops')<>'array' OR jsonb_array_length(p_pubkey->'key_ops')<>0) THEN
    RAISE EXCEPTION 'SECRET_PUBLIC_KEY_OPERATIONS_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_pubkey ? 'ext' AND p_pubkey->'ext'<>'true'::jsonb THEN
    RAISE EXCEPTION 'SECRET_PUBLIC_KEY_EXT_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT secret_pubkey INTO v_old
  FROM public.profiles
  WHERE id=v_uid
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND' USING ERRCODE='P0002';
  END IF;
  IF v_old IS NOT NULL AND v_old IS DISTINCT FROM p_pubkey THEN
    RAISE EXCEPTION 'SECRET_IDENTITY_KEY_REPLACEMENT_REQUIRES_RECOVERY_FLOW' USING ERRCODE='22023';
  END IF;

  UPDATE public.profiles SET secret_pubkey=p_pubkey WHERE id=v_uid;
  RETURN p_pubkey;
END;
$function$;

REVOKE ALL ON FUNCTION public.publish_secret_public_key(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_secret_public_key(jsonb) TO authenticated;

COMMENT ON FUNCTION public.publish_secret_public_key(jsonb) IS
  'Authenticated-only, fail-closed publication of a public P-256 JWK; requires kty/crv/x/y, rejects private d and never replaces an existing identity key.';
