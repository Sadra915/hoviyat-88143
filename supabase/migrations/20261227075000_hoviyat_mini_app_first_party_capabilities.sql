-- HOVIYAT Mini App capabilities and first-party Premium payment handling.
-- This removes the remaining operational PremiumBot payment hand-off.

create or replace function public.check_hoviyat_gift_send_allowed(
  p_recipient_id uuid,
  p_gift_key text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public','private','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_gift public.hoviyat_gift_catalog%rowtype;
  v_balance bigint;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  select * into v_gift from public.hoviyat_gift_catalog
  where gift_key=p_gift_key and active=true;
  if not found then return jsonb_build_object('can_send',false,'reason','GIFT_NOT_AVAILABLE'); end if;

  select coalesce(w.balance,0) into v_balance
  from public.hoviyat_star_wallets w where w.user_id=v_uid;
  v_balance:=coalesce(v_balance,0);

  if p_recipient_id is not null then
    if p_recipient_id=v_uid then
      return jsonb_build_object('can_send',false,'reason','INVALID_GIFT_RECIPIENT',
        'price_stars',v_gift.price_stars,'stars_balance',v_balance);
    end if;
    begin
      perform private.hoviyat_assert_gift_delivery_allowed(v_uid,p_recipient_id);
    exception when others then
      return jsonb_build_object('can_send',false,'reason',sqlerrm,
        'price_stars',v_gift.price_stars,'stars_balance',v_balance);
    end;
  end if;

  return jsonb_build_object(
    'can_send',v_balance>=v_gift.price_stars,
    'reason',case when v_balance>=v_gift.price_stars then null else 'INSUFFICIENT_STARS' end,
    'price_stars',v_gift.price_stars,'stars_balance',v_balance,
    'gift_key',v_gift.gift_key,'recipient_id',p_recipient_id
  );
end;
$function$;

create or replace function public.hoviyat_mini_app_create_premium_request(
  p_session_id uuid,
  p_plan_key text
)
returns uuid
language plpgsql
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_user uuid;
  v_id uuid;
  v_plan public.hoviyat_premium_plans%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select s.user_id into v_user
  from public.hoviyat_mini_app_sessions s
  where s.id=p_session_id and s.revoked_at is null and s.expires_at>now()
    and 'premium.request'=any(s.capabilities);
  if v_user is null then
    raise exception 'Mini App Premium capability denied' using errcode='42501';
  end if;
  select * into v_plan from public.hoviyat_premium_plans
  where plan_key=p_plan_key and active=true;
  if not found then raise exception 'Premium plan unavailable' using errcode='P0002'; end if;

  insert into public.hoviyat_premium_purchase_requests(
    user_id,plan_key,duration_days,price_stars,payment_method,user_note
  )
  values(v_user,v_plan.plan_key,v_plan.duration_days,v_plan.price_stars,'manual','درخواست پرمیوم از مینی‌اپ هویت')
  returning id into v_id;

  insert into public.hoviyat_mini_app_events(app_id,user_id,session_id,event_type,event_data)
  select s.app_id,v_user,p_session_id,'premium_request_created',
    jsonb_build_object('request_id',v_id,'plan_key',v_plan.plan_key,'payment_method','manual')
  from public.hoviyat_mini_app_sessions s where s.id=p_session_id;

  return v_id;
end;
$function$;

create or replace function public.hoviyat_mini_app_send_notification(
  p_session_id uuid,
  p_title text,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public','private','auth','pg_catalog'
as $function$
declare
  v_user uuid;
  v_app uuid;
  v_title text:=left(btrim(coalesce(p_title,'')),64);
  v_body text:=left(btrim(coalesce(p_body,'')),240);
  v_notification uuid;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select s.user_id,s.app_id into v_user,v_app
  from public.hoviyat_mini_app_sessions s
  where s.id=p_session_id and s.revoked_at is null and s.expires_at>now()
    and 'notifications.send'=any(s.capabilities);
  if v_user is null then
    raise exception 'Mini App notification capability denied' using errcode='42501';
  end if;
  if v_title='' or v_body='' then
    raise exception 'MINI_APP_NOTIFICATION_CONTENT_REQUIRED' using errcode='22023';
  end if;
  if not private.hoviyat_notifications_allowed(v_user,'security') then
    return jsonb_build_object('sent',false,'skipped','USER_NOTIFICATION_PREFERENCES');
  end if;

  insert into public.notifications(user_id,type,metadata)
  values(v_user,'mini_app_notification',jsonb_build_object(
    'title',v_title,'body',v_body,'app_id',v_app,'source','hoviyat_mini_app','brand','HOVIYAT'
  ))
  returning id into v_notification;

  insert into public.hoviyat_mini_app_events(app_id,user_id,session_id,event_type,event_data)
  values(v_app,v_user,p_session_id,'notification_sent',jsonb_build_object('notification_id',v_notification));

  return jsonb_build_object('sent',true,'notification_id',v_notification);
end;
$function$;

create or replace function public.hoviyat_mini_app_apply_theme(
  p_session_id uuid,
  p_theme text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_user uuid;
  v_app uuid;
  v_theme text:=lower(btrim(coalesce(p_theme,'')));
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select s.user_id,s.app_id into v_user,v_app
  from public.hoviyat_mini_app_sessions s
  where s.id=p_session_id and s.revoked_at is null and s.expires_at>now()
    and 'theme.apply'=any(s.capabilities);
  if v_user is null then
    raise exception 'Mini App theme capability denied' using errcode='42501';
  end if;
  if v_theme not in ('light','dark','system') then
    raise exception 'Unsupported HOVIYAT theme' using errcode='22023';
  end if;

  update public.hoviyat_app_preferences
  set theme=v_theme,updated_at=now()
  where uid=v_user;
  if not found then
    raise exception 'HOVIYAT_APP_PREFERENCES_NOT_INITIALIZED' using errcode='P0002';
  end if;

  insert into public.hoviyat_mini_app_events(app_id,user_id,session_id,event_type,event_data)
  values(v_app,v_user,p_session_id,'theme_applied',jsonb_build_object('theme',v_theme));

  return jsonb_build_object('applied',true,'theme',v_theme);
end;
$function$;

revoke all on function public.hoviyat_mini_app_send_notification(uuid,text,text) from public,anon,authenticated;
revoke all on function public.hoviyat_mini_app_apply_theme(uuid,text) from public,anon,authenticated;
grant execute on function public.hoviyat_mini_app_send_notification(uuid,text,text) to service_role;
grant execute on function public.hoviyat_mini_app_apply_theme(uuid,text) to service_role;
grant execute on function public.hoviyat_mini_app_create_premium_request(uuid,text) to service_role;
