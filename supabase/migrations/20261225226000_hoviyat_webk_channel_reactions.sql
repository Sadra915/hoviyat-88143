create or replace function public.toggle_channel_reaction(
  p_channel_id uuid,
  p_post_id uuid,
  p_emoji text
)
returns public.channel_posts
language plpgsql
security definer
set search_path='public','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_reactions jsonb;
  v_post public.channel_posts;
  v_recent integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not public.user_action_allowed(v_uid,'react') then
    raise exception 'واکنش‌ها برای این حساب محدود شده است';
  end if;
  if p_emoji is null or char_length(p_emoji)>32 then raise exception 'واکنش نامعتبر است'; end if;
  if not exists(
    select 1 from public.channels c
    where c.id=p_channel_id
      and (c.is_public=true or v_uid=any(coalesce(c.subscribers,'{}'::uuid[]))
        or v_uid=any(coalesce(c.admins,'{}'::uuid[])) or c.owner_id=v_uid)
  ) then raise exception 'دسترسی به کانال مجاز نیست'; end if;

  select count(*) into v_recent from public._rate_events
  where uid=v_uid and kind='channel_reaction' and created_at>now()-interval '10 seconds';
  if v_recent>=40 then raise exception 'تعداد واکنش‌ها زیاد است'; end if;
  insert into public._rate_events(uid,kind) values(v_uid,'channel_reaction');

  select reactions into v_reactions from public.channel_posts
  where id=p_post_id and channel_id=p_channel_id and deleted_at is null
  for update;
  if v_reactions is null then raise exception 'پست پیدا نشد یا قابل‌دسترسی نیست'; end if;

  if v_reactions->>v_uid::text=p_emoji then
    v_reactions:=v_reactions-v_uid::text;
  else
    v_reactions:=jsonb_set(coalesce(v_reactions,'{}'::jsonb),array[v_uid::text],to_jsonb(p_emoji),true);
  end if;

  update public.channel_posts set reactions=v_reactions
  where id=p_post_id and channel_id=p_channel_id
  returning * into v_post;
  return v_post;
end;
$function$;

revoke all on function public.toggle_channel_reaction(uuid,uuid,text) from public,anon;
grant execute on function public.toggle_channel_reaction(uuid,uuid,text) to authenticated;
