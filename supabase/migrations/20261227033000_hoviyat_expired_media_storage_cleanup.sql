create or replace function public.get_hoviyat_expired_media_cleanup_config()
returns table(cleanup_token text)
language sql
security definer
set search_path = public,vault,pg_catalog
as $function$
  select decrypted_secret
  from vault.decrypted_secrets
  where name='hoviyat_expiry_cleanup_token'
  limit 1;
$function$;

create or replace function public.claim_hoviyat_expired_media_cleanup(p_limit integer default 100)
returns table(id bigint,bucket_id text,object_path text)
language plpgsql
security definer
set search_path = public,private,pg_catalog
as $function$
begin
  return query
  with candidates as (
    select q.id
    from private.hoviyat_expired_media_queue q
    where q.processed_at is null
      and q.attempts<12
    order by q.queued_at
    for update skip locked
    limit greatest(1,least(coalesce(p_limit,100),500))
  ), claimed as (
    update private.hoviyat_expired_media_queue q
      set attempts=attempts+1
      from candidates c
      where q.id=c.id
      returning q.id,q.bucket_id,q.object_path
  )
  select claimed.id,claimed.bucket_id,claimed.object_path from claimed;
end;
$function$;

create or replace function public.finish_hoviyat_expired_media_cleanup(
  p_id bigint,
  p_success boolean,
  p_error text default null
)
returns boolean
language plpgsql
security definer
set search_path = public,private,pg_catalog
as $function$
begin
  if p_success then
    update private.hoviyat_expired_media_queue
      set processed_at=now(),last_error=null
      where id=p_id and processed_at is null;
  else
    update private.hoviyat_expired_media_queue
      set last_error=left(coalesce(p_error,'Storage object cleanup failed'),500)
      where id=p_id and processed_at is null;
  end if;
  return found;
end;
$function$;

do $$
begin
  if not exists(select 1 from vault.secrets where name='hoviyat_expiry_cleanup_token') then
    perform vault.create_secret(
      encode(gen_random_bytes(32),'hex'),
      'hoviyat_expiry_cleanup_token',
      'HOVIYAT scheduled storage cleanup webhook authentication token'
    );
  end if;
end $$;

create or replace function private.request_hoviyat_expired_media_cleanup()
returns bigint
language plpgsql
security definer
set search_path = public,private,vault,net,pg_catalog
as $function$
declare
  v_token text;
  v_request_id bigint;
begin
  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name='hoviyat_expiry_cleanup_token'
  limit 1;
  if coalesce(v_token,'')='' then
    raise exception 'HOVIYAT_EXPIRY_CLEANUP_TOKEN_MISSING';
  end if;
  select net.http_post(
    url:='https://ejftgzrrjttntbsapjgz.supabase.co/functions/v1/hoviyat-expiry-cleanup',
    body:='{}'::jsonb,
    headers:=jsonb_build_object(
      'Content-Type','application/json',
      'x-hoviyat-cleanup-token',v_token
    ),
    timeout_milliseconds:=10000
  ) into v_request_id;
  return v_request_id;
end;
$function$;

revoke all on function private.request_hoviyat_expired_media_cleanup() from public,anon,authenticated;
revoke all on function public.get_hoviyat_expired_media_cleanup_config() from public,anon,authenticated;
revoke all on function public.claim_hoviyat_expired_media_cleanup(integer) from public,anon,authenticated;
revoke all on function public.finish_hoviyat_expired_media_cleanup(bigint,boolean,text) from public,anon,authenticated;
grant execute on function public.get_hoviyat_expired_media_cleanup_config() to service_role;
grant execute on function public.claim_hoviyat_expired_media_cleanup(integer) to service_role;
grant execute on function public.finish_hoviyat_expired_media_cleanup(bigint,boolean,text) to service_role;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    begin
      perform cron.unschedule(jobid) from cron.job where jobname='hoviyat-expired-media-cleanup';
      perform cron.schedule(
        'hoviyat-expired-media-cleanup',
        '* * * * *',
        'select private.request_hoviyat_expired_media_cleanup();'
      );
    exception when others then
      raise warning 'Could not schedule HOVIYAT media cleanup webhook: %',sqlerrm;
    end;
  end if;
end $$;
