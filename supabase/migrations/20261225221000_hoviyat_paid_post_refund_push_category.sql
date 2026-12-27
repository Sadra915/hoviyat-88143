begin;

-- Ensure the notification trigger always executes with the database owner's
-- privileges; clients never receive permission to invoke it directly.
create or replace function private.hoviyat_queue_background_push()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog, net, vault
as $hoviyat$
declare
  v_token text;
  v_config jsonb;
  v_category text;
begin
  if new.user_id is null then return new; end if;
  select decrypted_secret::jsonb into v_config
    from vault.decrypted_secrets
   where name='hoviyat_push_server_config'
   limit 1;
  v_token := v_config ->> 'webhookToken';
  if coalesce(v_token,'')='' then return new; end if;

  v_category := case
    when new.type in ('new_message','group_message') then 'messages'
    when new.type='story_like' then 'reactions'
    when new.type in ('story_reply','story_view') then 'stories'
    when new.type in (
      'admin_stars_grant','admin_premium_grant','admin_premium_revoke',
      'gift_received','admin_gift_grant','paid_post_sale',
      'paid_post_deactivated','paid_post_refund','boost_activated'
    ) then 'economy'
    else 'security'
  end;

  if not private.hoviyat_notifications_allowed(new.user_id,v_category) then
    return new;
  end if;

  perform net.http_post(
    url := 'https://ejftgzrrjttntbsapjgz.supabase.co/functions/v1/hoviyat-push',
    body := jsonb_build_object('notification_id',new.id),
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'x-hoviyat-push-token',v_token
    ),
    timeout_milliseconds := 3000
  );
  return new;
end;
$hoviyat$;

revoke all on function private.hoviyat_queue_background_push() from public,anon,authenticated;

commit;