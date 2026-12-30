-- Restrict the own-row contact and block-list reads to only the columns
-- consumed by the authenticated HOVIYAT adapter.
REVOKE SELECT ON TABLE public.hoviyat_contacts FROM authenticated;
GRANT SELECT (owner_id, contact_id) ON TABLE public.hoviyat_contacts TO authenticated;

REVOKE SELECT ON TABLE public.blocked_users FROM authenticated;
GRANT SELECT (blocker_id, blocked_id, created_at, is_blocked, block_my_stories_from)
  ON TABLE public.blocked_users TO authenticated;
