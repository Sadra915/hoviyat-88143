begin;

alter table public.notifications
 drop constraint if exists notifications_type_check;
alter table public.notifications
 add constraint notifications_type_check
 check (type = any(array[
  'story_like'::text,'story_reply'::text,'story_view'::text,'system'::text,
  'new_message'::text,'group_message'::text,'admin_stars_grant'::text,
  'admin_premium_grant'::text,'admin_premium_revoke'::text,
  'gift_received'::text,'admin_gift_grant'::text,
  'paid_post_sale'::text,'paid_post_deactivated'::text,
  'boost_activated'::text
 ]));

-- Prevent tampering with user-visible gift/purchase history. Admin revocation is
-- represented by a separate event in future migrations, never by rewriting history.
create or replace function private.hoviyat_prevent_commerce_history_mutation()
returns trigger language plpgsql set search_path=pg_catalog as $hoviyat$
begin
 raise exception 'HOVIYAT commerce history is append-only';
end;
$hoviyat$;

drop trigger if exists hoviyat_user_gifts_immutable on public.hoviyat_user_gifts;
create trigger hoviyat_user_gifts_immutable before update or delete on public.hoviyat_user_gifts
 for each row execute function private.hoviyat_prevent_commerce_history_mutation();

drop trigger if exists hoviyat_paid_unlocks_immutable on public.hoviyat_paid_post_unlocks;
create trigger hoviyat_paid_unlocks_immutable before update or delete on public.hoviyat_paid_post_unlocks
 for each row execute function private.hoviyat_prevent_commerce_history_mutation();

drop trigger if exists hoviyat_boosts_immutable on public.hoviyat_boosts;
create trigger hoviyat_boosts_immutable before update or delete on public.hoviyat_boosts
 for each row execute function private.hoviyat_prevent_commerce_history_mutation();

revoke all on function private.hoviyat_prevent_commerce_history_mutation() from public,anon,authenticated;

commit;