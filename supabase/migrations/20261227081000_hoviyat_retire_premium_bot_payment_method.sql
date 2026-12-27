create or replace function public.create_hoviyat_premium_purchase_request(
  p_plan_key text,
  p_payment_method text default 'manual',
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_plan public.hoviyat_premium_plans%rowtype;
  v_id uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if not private.user_action_allowed(v_uid,'purchase_premium') then
    raise exception 'PREMIUM_PURCHASE_NOT_ALLOWED' using errcode='42501';
  end if;
  if p_payment_method is distinct from 'manual' then
    raise exception 'HOVIYAT_PREMIUM_PAYMENT_METHOD_UNAVAILABLE' using errcode='22023';
  end if;

  select * into v_plan
  from public.hoviyat_premium_plans
  where plan_key=p_plan_key and active=true;
  if not found then raise exception 'PREMIUM_PLAN_NOT_FOUND' using errcode='P0002'; end if;

  insert into public.hoviyat_premium_purchase_requests(
    user_id,plan_key,duration_days,price_stars,payment_method,user_note
  )
  values(
    v_uid,v_plan.plan_key,v_plan.duration_days,v_plan.price_stars,
    'manual',left(coalesce(p_note,''),500)
  )
  returning id into v_id;
  return v_id;
end;
$function$;

revoke all on function public.create_hoviyat_premium_purchase_request(text,text,text) from public,anon;
grant execute on function public.create_hoviyat_premium_purchase_request(text,text,text) to authenticated;
