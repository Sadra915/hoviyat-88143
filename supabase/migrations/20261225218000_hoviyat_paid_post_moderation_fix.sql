begin;

create or replace function public.admin_deactivate_paid_post(p_post_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path=public,pg_catalog as $hoviyat$
declare
 v_admin uuid := (select auth.uid());
 v_creator uuid;
 v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
 if not private.hoviyat_is_billing_admin() then
   raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
 end if;
 if char_length(v_reason)<3 then raise exception 'دلیل غیرفعال‌سازی الزامی است'; end if;

 update public.hoviyat_paid_posts
    set active=false
  where id=p_post_id and active=true
  returning creator_id into v_creator;

 if not found then
   if exists(select 1 from public.hoviyat_paid_posts where id=p_post_id and active=false) then
     return jsonb_build_object('deactivated',true,'already_deactivated',true);
   end if;
   raise exception 'محتوای ویژه پیدا نشد';
 end if;

 insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
 values(v_admin,'economy_deactivate_paid_post','paid_post',p_post_id,
   jsonb_build_object('reason',v_reason));

 if private.hoviyat_notifications_allowed(v_creator,'economy') then
   insert into public.notifications(user_id,actor_id,type,target_id,metadata)
   values(v_creator,v_admin,'paid_post_deactivated',p_post_id,
     jsonb_build_object('reason',left(v_reason,300)));
 end if;

 return jsonb_build_object('deactivated',true,'already_deactivated',false);
end;
$hoviyat$;

revoke all on function public.admin_deactivate_paid_post(uuid,text) from public,anon;
grant execute on function public.admin_deactivate_paid_post(uuid,text) to authenticated;

commit;