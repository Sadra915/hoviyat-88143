alter table public.blocked_users
  add column if not exists is_blocked boolean not null default true,
  add column if not exists block_my_stories_from boolean not null default false;

create index if not exists idx_blocked_users_owner_blocked
  on public.blocked_users(blocker_id,blocked_id)
  where is_blocked=true;

create index if not exists idx_blocked_users_owner_story_blocked
  on public.blocked_users(blocker_id,blocked_id)
  where block_my_stories_from=true;

create or replace function public.get_my_blocked_user_ids(
  p_offset integer default 0,
  p_limit integer default 50,
  p_my_stories_from boolean default false
)
returns table(blocked_user_id uuid,total_count bigint)
language plpgsql
stable
security definer
set search_path = public, auth, pg_catalog
as $function$
declare v_uid uuid:=auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 or p_limit is null or p_limit<0 or p_limit>100 then
    raise exception 'Invalid blocked-user pagination' using errcode='22023';
  end if;

  return query
  with selected as (
    select b.blocked_id
    from public.blocked_users b
    where b.blocker_id=v_uid
      and case when coalesce(p_my_stories_from,false)
        then b.block_my_stories_from
        else b.is_blocked
      end
  ), counted as (
    select count(*)::bigint as total from selected
  )
  select selected.blocked_id,counted.total
  from selected cross join counted
  order by selected.blocked_id
  offset p_offset
  limit case when p_limit=0 then 100 else p_limit end;
end;
$function$;

create or replace function public.set_my_user_block(
  p_target_user uuid,
  p_blocked boolean,
  p_block_my_stories_from boolean default null
)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_catalog
as $function$
declare
  v_uid uuid:=auth.uid();
  v_is_blocked boolean;
  v_story_block boolean;
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_target_user is null or p_target_user=v_uid then
    raise exception 'Invalid block target' using errcode='22023';
  end if;
  if not exists(select 1 from public.profiles p where p.id=p_target_user) then
    raise exception 'User not found' using errcode='P0002';
  end if;

  insert into public.blocked_users(blocker_id,blocked_id,is_blocked,block_my_stories_from)
  values(v_uid,p_target_user,coalesce(p_blocked,false),coalesce(p_block_my_stories_from,false))
  on conflict(blocker_id,blocked_id) do update
    set is_blocked=case
          when p_block_my_stories_from is null then coalesce(p_blocked,false)
          else public.blocked_users.is_blocked
        end,
        block_my_stories_from=case
          when p_block_my_stories_from is not null then p_block_my_stories_from
          else public.blocked_users.block_my_stories_from
        end;

  select b.is_blocked,b.block_my_stories_from into v_is_blocked,v_story_block
  from public.blocked_users b
  where b.blocker_id=v_uid and b.blocked_id=p_target_user;

  if not coalesce(v_is_blocked,false) and not coalesce(v_story_block,false) then
    delete from public.blocked_users where blocker_id=v_uid and blocked_id=p_target_user;
  end if;
  return coalesce(v_is_blocked,false);
end;
$function$;

revoke all on function public.get_my_blocked_user_ids(integer,integer,boolean) from public,anon;
revoke all on function public.set_my_user_block(uuid,boolean,boolean) from public,anon;
grant execute on function public.get_my_blocked_user_ids(integer,integer,boolean) to authenticated;
grant execute on function public.set_my_user_block(uuid,boolean,boolean) to authenticated;
