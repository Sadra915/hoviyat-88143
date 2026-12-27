-- Remove the last operational PremiumBot payload and optimize user-scoped RLS predicates.
-- Historical notification records are intentionally left untouched.
create or replace function public.admin_review_hoviyat_premium_purchase(
  p_request_id uuid,
  p_approve boolean,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'auth', 'pg_catalog'
as $function$
declare
  v_admin uuid := auth.uid();
  v_req public.hoviyat_premium_purchase_requests%rowtype;
  v_result jsonb;
  v_event_id uuid;
begin
  if not private.hoviyat_is_billing_admin() then
    raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است' using errcode='42501';
  end if;

  select * into v_req
  from public.hoviyat_premium_purchase_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Purchase request not found' using errcode='P0002';
  end if;

  if v_req.status = 'approved' then
    return jsonb_build_object('approved',true,'already_reviewed',true);
  end if;

  if v_req.status <> 'submitted' or coalesce(v_req.payment_reference,'') = '' then
    raise exception 'A submitted payment reference is required before review' using errcode='22023';
  end if;

  if p_approve then
    select public.admin_grant_premium(
      v_req.user_id,
      v_req.duration_days,
      'premium',
      'Premium request '||v_req.id::text||': '||left(coalesce(p_note,''),300),
      v_req.id
    ) into v_result;

    select id into v_event_id
    from public.hoviyat_entitlement_events
    where operation_id = v_req.id;

    update public.hoviyat_premium_purchase_requests
    set status='approved',
        admin_note=left(coalesce(p_note,''),500),
        reviewed_by=v_admin,
        reviewed_at=now(),
        entitlement_event_id=v_event_id,
        updated_at=now()
    where id=p_request_id;

    if private.hoviyat_notifications_allowed(v_req.user_id,'economy') then
      insert into public.notifications(user_id,actor_id,type,target_id,metadata)
      values(
        v_req.user_id,
        v_admin,
        'premium_purchase_approved',
        p_request_id,
        jsonb_build_object(
          'brand','HOVIYAT',
          'plan_key',v_req.plan_key,
          'duration_days',v_req.duration_days
        )
      );
    end if;

    return jsonb_build_object('approved',true,'premium_until',v_result->'premium_until');
  else
    update public.hoviyat_premium_purchase_requests
    set status='rejected',
        admin_note=left(coalesce(p_note,''),500),
        reviewed_by=v_admin,
        reviewed_at=now(),
        updated_at=now()
    where id=p_request_id;

    return jsonb_build_object('approved',false);
  end if;
end;
$function$;

alter policy "users can read their premium orders"
on public.hoviyat_premium_orders
using (
  purchaser_id = (select auth.uid())
  or recipient_id = (select auth.uid())
);

alter policy "users can read their star transfers"
on public.hoviyat_star_transfers
using (
  sender_id = (select auth.uid())
  or recipient_id = (select auth.uid())
);
