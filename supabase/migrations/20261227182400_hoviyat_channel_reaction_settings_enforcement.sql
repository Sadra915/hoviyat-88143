create or replace function public.toggle_channel_reaction(
  p_channel_id uuid,p_post_id uuid,p_emoji text
) returns public.channel_posts
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_allowed jsonb;
  v_limit integer;
  v_reactions jsonb;
  v_existing boolean;
  v_distinct integer;
  v_post public.channel_posts;
  v_recent integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.user_action_allowed(v_uid,'react') then
    raise exception 'واکنش‌ها برای این حساب محدود شده است' using errcode='42501';
  end if;
  if p_emoji is null or char_length(p_emoji)>32 then
    raise exception 'واکنش نامعتبر است' using errcode='22023';
  end if;
  select allowed_reactions,reactions_limit into v_allowed,v_limit
  from public.channels c
  where c.id=p_channel_id
    and (c.is_public=true or v_uid=any(coalesce(c.subscribers,'{}'::uuid[]))
      or v_uid=any(coalesce(c.admins,'{}'::uuid[])) or c.owner_id=v_uid);
  if not found then raise exception 'دسترسی به کانال مجاز نیست' using errcode='42501'; end if;

  if coalesce(v_allowed->>'_','chatReactionsAll')='chatReactionsNone' then
    raise exception 'واکنش در این کانال غیرفعال است' using errcode='42501';
  end if;
  if v_allowed->>'_'='chatReactionsSome' and not exists(
    select 1 from jsonb_array_elements(coalesce(v_allowed->'reactions','[]'::jsonb)) r
    where coalesce(r->>'emoticon',r->>'emoji',trim(both '"' from r::text))=p_emoji
  ) then
    raise exception 'این واکنش در کانال مجاز نیست' using errcode='42501';
  end if;

  select count(*) into v_recent from public._rate_events
  where uid=v_uid and kind='channel_reaction' and created_at>now()-interval '10 seconds';
  if v_recent>=40 then raise exception 'تعداد واکنش‌ها زیاد است' using errcode='42900'; end if;
  insert into public._rate_events(uid,kind) values(v_uid,'channel_reaction');

  select reactions into v_reactions from public.channel_posts
  where id=p_post_id and channel_id=p_channel_id and deleted_at is null
  for update;
  if v_reactions is null then raise exception 'پست پیدا نشد یا قابل‌دسترسی نیست'; end if;

  v_existing:=(v_reactions->>v_uid::text)=p_emoji;
  if v_existing then
    v_reactions:=v_reactions-v_uid::text;
  else
    select count(distinct value) into v_distinct from jsonb_each_text(v_reactions);
    if v_limit is not null and v_limit>0 and not exists(
      select 1 from jsonb_each_text(v_reactions) e where e.value=p_emoji
    ) and v_distinct>=v_limit then
      raise exception 'به حداکثر تعداد واکنش‌های مجاز این کانال رسیده‌اید' using errcode='22023';
    end if;
    v_reactions:=jsonb_set(coalesce(v_reactions,'{}'::jsonb),array[v_uid::text],to_jsonb(p_emoji),true);
  end if;

  update public.channel_posts set reactions=v_reactions
  where id=p_post_id and channel_id=p_channel_id
  returning * into v_post;
  return v_post;
end;
$$;
revoke all on function public.toggle_channel_reaction(uuid,uuid,text) from public,anon;
grant execute on function public.toggle_channel_reaction(uuid,uuid,text) to authenticated;
