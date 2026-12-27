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
  if p_blocked is null then
    raise exception 'Block state is required' using errcode='22023';
  end if;
  if not exists(select 1 from public.profiles p where p.id=p_target_user) then
    raise exception 'User not found' using errcode='P0002';
  end if;

  insert into public.blocked_users(blocker_id,blocked_id,is_blocked,block_my_stories_from)
  values(
    v_uid,p_target_user,
    case when p_block_my_stories_from is null then p_blocked else false end,
    case when p_block_my_stories_from is not null then p_blocked else false end
  )
  on conflict(blocker_id,blocked_id) do update
    set is_blocked=case
          when p_block_my_stories_from is null then p_blocked
          else public.blocked_users.is_blocked
        end,
        block_my_stories_from=case
          when p_block_my_stories_from is not null then p_blocked
          else public.blocked_users.block_my_stories_from
        end;

  select b.is_blocked,b.block_my_stories_from into v_is_blocked,v_story_block
  from public.blocked_users b
  where b.blocker_id=v_uid and b.blocked_id=p_target_user;

  if not coalesce(v_is_blocked,false) and not coalesce(v_story_block,false) then
    delete from public.blocked_users
    where blocker_id=v_uid and blocked_id=p_target_user;
  end if;
  return coalesce(v_is_blocked,false);
end;
$function$;

revoke all on function public.set_my_user_block(uuid,boolean,boolean) from public,anon;
grant execute on function public.set_my_user_block(uuid,boolean,boolean) to authenticated;
