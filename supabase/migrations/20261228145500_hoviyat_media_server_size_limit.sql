-- Align private Storage and the server-side media ownership check with the
-- HOVIYAT client upload contract (6 MiB). This prevents API clients from
-- bypassing the front-end size check while preserving existing stored objects.

UPDATE storage.buckets
SET file_size_limit=6291456
WHERE id IN ('chat-media','group-media','channel-media')
  AND file_size_limit IS DISTINCT FROM 6291456;

CREATE OR REPLACE FUNCTION private.hoviyat_storage_media_owned(
  p_bucket text,
  p_conversation_id text,
  p_media_url text,
  p_user_id uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path='storage','pg_catalog'
AS $$
  SELECT coalesce(
    p_user_id IS NOT NULL
    AND p_media_url IS NOT NULL
    AND left(p_media_url,length('storage://'||p_bucket||'/'))='storage://'||p_bucket||'/'
    AND EXISTS (
      SELECT 1
      FROM storage.objects o
      WHERE o.bucket_id=p_bucket
        AND o.name=substring(p_media_url FROM length('storage://'||p_bucket||'/')+1)
        AND split_part(o.name,'/',1)=p_conversation_id
        AND split_part(o.name,'/',2)=p_user_id::text
        AND split_part(o.name,'/',3)<>''
        AND (o.owner=p_user_id OR o.owner_id=p_user_id::text)
        AND coalesce(nullif(o.metadata->>'size','')::bigint,0) BETWEEN 1 AND 6291456
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION private.hoviyat_storage_media_owned(text,text,text,uuid) FROM PUBLIC,anon,authenticated;
