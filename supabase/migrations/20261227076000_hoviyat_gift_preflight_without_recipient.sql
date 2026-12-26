-- Gift picker preflight may run before a recipient has been chosen.
-- It verifies catalog status and sender balance; the final send RPC still
-- validates the concrete recipient, blocks and message permissions atomically.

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
  if not found then
    return jsonb_build_object('can_send',false,'reason','GIFT_NOT_AVAILABLE');
  end if;

  select coalesce(w.balance,0) into v_balance
  from public.hoviyat_star_wallets w where w.user_id=v_uid;
  v_balance:=coalesce(v_balance,0);

  if p_recipient_id is not null then
    if p_recipient_id=v_uid then
      return jsonb_build_object(
        'can_send',false,'reason','INVALID_GIFT_RECIPIENT',
        'price_stars',v_gift.price_stars,'stars_balance',v_balance
      );
    end if;
    begin
      perform private.hoviyat_assert_gift_delivery_allowed(v_uid,p_recipient_id);
    exception when others then
      return jsonb_build_object(
        'can_send',false,'reason',sqlerrm,
        'price_stars',v_gift.price_stars,'stars_balance',v_balance
      );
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

revoke all on function public.check_hoviyat_gift_send_allowed(uuid,text) from public,anon;
grant execute on function public.check_hoviyat_gift_send_allowed(uuid,text) to authenticated;
