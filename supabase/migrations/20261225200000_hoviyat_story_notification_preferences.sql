begin;

create or replace function private.create_story_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $hoviyat$
declare
  owner_uid uuid;
  actor_uid uuid;
  actor_name text;
  notification_category text;
begin
  select s.user_id into owner_uid from public.stories s where s.id = new.story_id;
  if owner_uid is null then return new; end if;

  if tg_table_name = 'story_reactions' then
    actor_uid := new.user_id;
    notification_category := 'reactions';
  elsif tg_table_name = 'story_replies' then
    actor_uid := new.sender_id;
    notification_category := 'stories';
  else
    return new;
  end if;

  if owner_uid = actor_uid
     or not private.hoviyat_notifications_allowed(owner_uid,notification_category) then
    return new;
  end if;

  select coalesce(p.display_name,p.username,'کاربر') into actor_name
    from public.profiles p where p.id = actor_uid;

  if tg_table_name = 'story_reactions' then
    insert into public.notifications(user_id,actor_id,type,target_id,metadata)
    values(owner_uid,actor_uid,'story_like',new.story_id,
      jsonb_build_object('actor_name',actor_name,'reaction',new.reaction));
  else
    insert into public.notifications(user_id,actor_id,type,target_id,metadata)
    values(owner_uid,actor_uid,'story_reply',new.story_id,
      jsonb_build_object('actor_name',actor_name,'preview',left(new.body,120)));
  end if;
  return new;
end;
$hoviyat$;

revoke all on function private.create_story_notification() from public, anon, authenticated;

commit;