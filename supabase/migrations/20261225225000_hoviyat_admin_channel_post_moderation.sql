-- Admin soft moderation for regular HOVIYAT channel posts.
-- Soft-hidden posts remain recoverable and are excluded from member reads.

create or replace function public.admin_moderate_channel_post(
  p_post_id uuid,
  p_action text,
  p_reason text default null
)
returns public.channel_posts
language plpgsql
security definer
set search_path='public','pg_catalog'
as $function$
declare
  v_post public.channel_posts;
  v_action text:=lower(trim(coalesce(p_action,'')));
  v_reason text:=left(trim(coalesce(p_reason,'')),1000);
begin
  if not public.is_admin() then raise exception 'فقط مدیر سامانه مجاز است'; end if;
  if p_post_id is null then raise exception 'شناسه پست نامعتبر است'; end if;
  if v_action not in ('hide','restore') then raise exception 'عملیات پست نامعتبر است'; end if;

  select * into v_post from public.channel_posts where id=p_post_id for update;
  if not found then raise exception 'پست کانال پیدا نشد'; end if;

  if v_action='hide' then
    update public.channel_posts set deleted_at=coalesce(deleted_at,now())
      where id=p_post_id returning * into v_post;
  else
    update public.channel_posts set deleted_at=null
      where id=p_post_id returning * into v_post;
  end if;

  perform public.admin_write_action_log(
    case when v_action='hide' then 'channel_post_hidden' else 'channel_post_restored' end,
    'channel_post',
    p_post_id,
    v_post.channel_id,
    jsonb_build_object('reason',v_reason,'action',v_action)
  );
  return v_post;
end;
$function$;

revoke all on function public.admin_moderate_channel_post(uuid,text,text) from public,anon;
grant execute on function public.admin_moderate_channel_post(uuid,text,text) to authenticated;

drop policy if exists channel_posts_select on public.channel_posts;
create policy channel_posts_select on public.channel_posts for select to authenticated
using (
  public.is_admin()
  or (
    deleted_at is null
    and exists (
      select 1 from public.channels ch
      where ch.id=channel_posts.channel_id
        and (ch.is_public=true or (select auth.uid())=any(ch.subscribers))
    )
  )
);
