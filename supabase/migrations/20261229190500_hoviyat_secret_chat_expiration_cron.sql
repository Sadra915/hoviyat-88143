-- Secret Chat expiration must be server-owned. Client code cannot execute this cleanup RPC.
-- secret_chat_messages.secret_chat_id uses ON DELETE CASCADE, so ciphertext rows are removed too.

REVOKE ALL ON FUNCTION public.cleanup_expired_secret_chats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_secret_chats() TO service_role;

DO $$
DECLARE
  v_job_id bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
    RAISE WARNING 'pg_cron is not installed; HOVIYAT Secret Chat expiry job was not scheduled.';
    RETURN;
  END IF;

  FOR v_job_id IN
    SELECT jobid FROM cron.job WHERE jobname='hoviyat-secret-chat-expiration'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'hoviyat-secret-chat-expiration',
    '* * * * *',
    'select public.cleanup_expired_secret_chats();'
  );
END
$$;
