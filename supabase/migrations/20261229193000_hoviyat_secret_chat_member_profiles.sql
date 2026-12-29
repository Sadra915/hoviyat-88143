-- Return only the minimal peer identity needed to render a member's own Secret Chat list.
-- The caller must be one of the two participants; no keys, contact data or message bodies are exposed.

CREATE OR REPLACE FUNCTION public.list_my_secret_chats()
RETURNS TABLE(
  secret_chat_id uuid,
  created_at timestamptz,
  last_message_at timestamptz,
  peer_id uuid,
  peer_username text,
  peer_display_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501';
  END IF;

  IF NOT private.user_action_allowed(v_uid,'secret_chat') THEN
    RAISE EXCEPTION 'SECRET_CHAT_NOT_ALLOWED' USING ERRCODE='42501';
  END IF;

  RETURN QUERY
  SELECT
    sc.id,
    sc.created_at,
    sc.last_message_at,
    peer.id,
    peer.username,
    peer.display_name
  FROM public.secret_chats sc
  JOIN public.profiles peer
    ON peer.id = CASE WHEN sc.user_a = v_uid THEN sc.user_b ELSE sc.user_a END
  WHERE sc.user_a = v_uid OR sc.user_b = v_uid
  ORDER BY sc.last_message_at DESC, sc.created_at DESC;
END;
$function$;

REVOKE ALL ON FUNCTION public.list_my_secret_chats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_secret_chats() TO authenticated;

COMMENT ON FUNCTION public.list_my_secret_chats() IS
  'Lists only the caller''s Secret Chats and minimal peer identity fields. Never returns public keys, phone, email or message ciphertext.';
