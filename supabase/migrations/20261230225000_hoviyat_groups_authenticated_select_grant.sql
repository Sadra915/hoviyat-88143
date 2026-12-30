-- Restore authenticated Data API access to groups while retaining row-level isolation.
-- The SELECT policy groups_select_member continues to restrict visible rows to
-- administrators, members, and public groups. This GRANT only enables PostgREST
-- to evaluate that policy; it does not make private groups publicly readable.
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.groups TO authenticated;
