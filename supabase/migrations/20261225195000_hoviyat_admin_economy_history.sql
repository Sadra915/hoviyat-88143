begin;

create or replace function public.admin_get_economy_history(
  p_user_id uuid,
  p_limit integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $hoviyat$
declare
  v_limit integer := least(greatest(coalesce(p_limit,30),1),100);
begin
  if not private.hoviyat_is_billing_admin() then
    raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
  end if;
  if p_user_id is null or not exists(select 1 from public.profiles p where p.id=p_user_id) then
    raise exception 'کاربر پیدا نشد';
  end if;

  return jsonb_build_object(
    'stars',
    coalesce((
      select jsonb_agg(to_jsonb(history_row))
      from (
        select amount,balance_after,entry_type,reason,actor_id,created_at
          from public.hoviyat_star_ledger
         where user_id=p_user_id
         order by created_at desc
         limit v_limit
      ) history_row
    ),'[]'::jsonb),
    'entitlements',
    coalesce((
      select jsonb_agg(to_jsonb(history_row))
      from (
        select event_type,plan_key,duration_days,previous_expires_at,new_expires_at,reason,actor_id,created_at
          from public.hoviyat_entitlement_events
         where user_id=p_user_id
         order by created_at desc
         limit v_limit
      ) history_row
    ),'[]'::jsonb)
  );
end;
$hoviyat$;

revoke all on function public.admin_get_economy_history(uuid,integer) from public, anon;
grant execute on function public.admin_get_economy_history(uuid,integer) to authenticated;

commit;