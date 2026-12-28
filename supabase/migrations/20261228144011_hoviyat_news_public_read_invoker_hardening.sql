-- Keep public News Center reads public, but execute them with the caller's privileges.
-- The invoker queries are constrained by the same published-only RLS policies as direct reads.

ALTER FUNCTION public.hoviyat_get_news_feed(text, text, timestamptz, integer) SECURITY INVOKER;
ALTER FUNCTION public.hoviyat_get_news_post(text) SECURITY INVOKER;

DROP POLICY IF EXISTS hoviyat_news_posts_read ON public.hoviyat_news_posts;
CREATE POLICY hoviyat_news_posts_read
  ON public.hoviyat_news_posts
  FOR SELECT
  TO anon, authenticated
  USING (status = 'published' AND published_at <= now());

DROP POLICY IF EXISTS hoviyat_news_media_read ON public.hoviyat_news_media;
CREATE POLICY hoviyat_news_media_read
  ON public.hoviyat_news_media
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.hoviyat_news_posts AS published_post
      WHERE published_post.id = hoviyat_news_media.post_id
        AND published_post.status = 'published'
        AND published_post.published_at <= now()
    )
  );

-- Make the intended public API permissions explicit instead of relying on PUBLIC's
-- default EXECUTE grant. Drafts and revisions remain available through admin RPCs only.
REVOKE EXECUTE ON FUNCTION public.hoviyat_get_news_feed(text, text, timestamptz, integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hoviyat_get_news_post(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hoviyat_get_news_feed(text, text, timestamptz, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hoviyat_get_news_post(text) TO anon, authenticated;
