-- Grant authenticated clients the SQL privileges required by the HOVIYAT groups adapter.
-- Row-level security remains enabled; existing groups_* policies continue to decide
-- which rows each authenticated user may read or mutate. Anonymous access is not granted.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.groups TO authenticated;
