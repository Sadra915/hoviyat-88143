-- Per-account, cross-device recent reaction history for the native HOVIYAT picker.
-- Clients cannot mutate the table directly; all writes are validated by RPC.

CREATE TABLE IF NOT EXISTS public.hoviyat_recent_reactions (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reaction text NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hoviyat_recent_reactions_pkey PRIMARY KEY (user_id,reaction),
  CONSTRAINT hoviyat_recent_reactions_emoji_check
    CHECK (reaction IN ('👍','❤️','😂','😮','😢','🙏','🔥','👏','🎉','💯','🤔','🥰'))
);

CREATE INDEX IF NOT EXISTS idx_hoviyat_recent_reactions_user_recent
  ON public.hoviyat_recent_reactions(user_id,last_used_at DESC);

ALTER TABLE public.hoviyat_recent_reactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hoviyat_recent_reactions_read_own ON public.hoviyat_recent_reactions;
CREATE POLICY hoviyat_recent_reactions_read_own
  ON public.hoviyat_recent_reactions
  FOR SELECT TO authenticated
  USING (user_id=(SELECT auth.uid()));

REVOKE ALL ON TABLE public.hoviyat_recent_reactions FROM PUBLIC,anon,authenticated;
GRANT SELECT ON TABLE public.hoviyat_recent_reactions TO authenticated;

CREATE OR REPLACE FUNCTION public.hoviyat_get_recent_reactions()
RETURNS TABLE(reaction text,last_used_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=''
AS $$
  SELECT r.reaction,r.last_used_at
  FROM public.hoviyat_recent_reactions r
  WHERE r.user_id=(SELECT auth.uid())
  ORDER BY r.last_used_at DESC
  LIMIT 12;
$$;

CREATE OR REPLACE FUNCTION public.hoviyat_record_recent_reaction(p_reaction text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_uid uuid:=(SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING errcode='28000'; END IF;
  IF p_reaction IS NULL OR p_reaction NOT IN ('👍','❤️','😂','😮','😢','🙏','🔥','👏','🎉','💯','🤔','🥰') THEN
    RAISE EXCEPTION 'HOVIYAT_REACTION_NOT_SUPPORTED' USING errcode='22023';
  END IF;
  IF NOT private.user_action_allowed(v_uid,'react') THEN
    RAISE EXCEPTION 'REACTION_ACTION_RESTRICTED' USING errcode='42501';
  END IF;

  INSERT INTO public.hoviyat_recent_reactions(user_id,reaction,last_used_at)
  VALUES(v_uid,p_reaction,clock_timestamp())
  ON CONFLICT(user_id,reaction)
  DO UPDATE SET last_used_at=EXCLUDED.last_used_at;

  DELETE FROM public.hoviyat_recent_reactions r
  WHERE r.user_id=v_uid
    AND r.reaction NOT IN (
      SELECT keep.reaction
      FROM public.hoviyat_recent_reactions keep
      WHERE keep.user_id=v_uid
      ORDER BY keep.last_used_at DESC
      LIMIT 12
    );
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.hoviyat_clear_recent_reactions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_uid uuid:=(SELECT auth.uid());
  v_deleted integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING errcode='28000'; END IF;
  DELETE FROM public.hoviyat_recent_reactions WHERE user_id=v_uid;
  GET DIAGNOSTICS v_deleted=ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.hoviyat_get_recent_reactions() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.hoviyat_record_recent_reaction(text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.hoviyat_clear_recent_reactions() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hoviyat_get_recent_reactions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoviyat_record_recent_reaction(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoviyat_clear_recent_reactions() TO authenticated;
