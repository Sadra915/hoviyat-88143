begin;

drop policy if exists hoviyat_paid_posts_read_preview on public.hoviyat_paid_posts;
create policy hoviyat_paid_posts_read_preview on public.hoviyat_paid_posts
 for select to authenticated using (
   private.hoviyat_is_billing_admin()
   or (
     active and exists(select 1 from public.channels c
       where c.id=channel_id and (c.is_public or (select auth.uid())=any(c.subscribers)))
   )
 );

drop policy if exists hoviyat_boosts_read_authenticated on public.hoviyat_boosts;
create policy hoviyat_boosts_read_authenticated on public.hoviyat_boosts
 for select to authenticated using (purchaser_id=(select auth.uid()));

drop policy if exists hoviyat_paid_unlocks_read_buyer on public.hoviyat_paid_post_unlocks;
create policy hoviyat_paid_unlocks_read_buyer on public.hoviyat_paid_post_unlocks
 for select to authenticated using (
   buyer_id=(select auth.uid())
   or exists(select 1 from public.hoviyat_paid_posts p
     where p.id=post_id and p.creator_id=(select auth.uid()))
   or private.hoviyat_is_billing_admin()
 );

commit;