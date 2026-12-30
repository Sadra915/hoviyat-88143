-- Channels are read by the authenticated HOVIYAT Web K client.
-- Keep anonymous access disabled. Existing channels_select RLS policy still
-- limits rows to public channels or channels the caller subscribes to.
GRANT SELECT ON TABLE public.channels TO authenticated;
