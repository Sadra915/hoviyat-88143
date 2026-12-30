-- These two user-owned resources are read directly by the authenticated client.
-- Their existing owner-scoped RLS policies remain the row-level authorization boundary.
-- Do not grant access to internal peer identity maps or server-only tables here.
GRANT SELECT ON TABLE public.hoviyat_contacts TO authenticated;
GRANT SELECT ON TABLE public.blocked_users TO authenticated;
