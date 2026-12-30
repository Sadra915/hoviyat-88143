-- Direct membership reads expose only the authenticated user's own rows.
-- Group and channel member directories are served by authorization-aware RPCs.

DROP POLICY IF EXISTS hoviyat_chat_memberships_select_self_or_admin
  ON public.hoviyat_chat_memberships;

DROP POLICY IF EXISTS hoviyat_chat_memberships_select_own_rows
  ON public.hoviyat_chat_memberships;

CREATE POLICY hoviyat_chat_memberships_select_own_rows
  ON public.hoviyat_chat_memberships
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));
