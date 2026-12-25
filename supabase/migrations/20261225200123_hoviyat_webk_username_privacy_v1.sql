-- Keep exact username lookup compatible with HOVIYAT's profile privacy settings.
-- Lookup can establish identity by exact handle; private biography, avatar and
-- presence are only returned according to the target account's privacy policy.

create or replace function public.search_profile_by_username(p_username text)
returns table(
  id uuid,
  username text,
  display_name text,
  photo_url text,
  bio text,
  verified boolean,
  online boolean
)
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_uname text := lower(regexp_replace(trim(p_username),'^@',''));
  v_uid uuid := auth.uid();
  v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if v_uname !~ '^[a-z0-9_]{3,20}$' then return; end if;

  select count(*) into v_calls from public._rate_events r
  where r.uid=v_uid and r.kind='username_search'
    and r.created_at>now()-interval '10 minutes';
  if v_calls>=30 then raise exception 'USERNAME_SEARCH_RATE_LIMITED' using errcode='54000'; end if;
  insert into public._rate_events(uid,kind) values(v_uid,'username_search');

  return query
  select
    p.id,
    p.username,
    p.display_name,
    case
      when coalesce(pp.profile_photo_visibility,'everyone')='everyone'
        or (coalesce(pp.profile_photo_visibility,'everyone')='contacts' and (
          p.id=v_uid
          or exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
          or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
          or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
        )) then p.photo_url else null end,
    case
      when p.id=v_uid
        or coalesce(pp.profile_visibility,'contacts')='everyone'
        or (coalesce(pp.profile_visibility,'contacts')='contacts' and (
          exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
          or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
          or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
        )) then p.bio else null end,
    p.verified,
    case
      when coalesce(pp.online_status,true) and (
        p.id=v_uid
        or coalesce(pp.last_seen_visibility,'contacts')='everyone'
        or (coalesce(pp.last_seen_visibility,'contacts')='contacts' and (
          exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
          or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
          or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
        ))
      ) then p.online else false end
  from public.profiles p
  left join public.hoviyat_privacy_preferences pp on pp.uid=p.id
  where p.username=v_uname;
end;
$function$;

revoke all on function public.search_profile_by_username(text) from public,anon;
grant execute on function public.search_profile_by_username(text) to authenticated;

create or replace function public.get_hoviyat_peer_users(p_peer_ids bigint[])
returns table(
  peer_id bigint,
  entity_uuid uuid,
  username text,
  display_name text,
  photo_url text,
  bio text,
  verified boolean,
  online boolean,
  last_seen_at timestamptz,
  is_contact boolean,
  is_self boolean
)
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_uid uuid:=auth.uid();
  v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_peer_ids),0)>100 then raise exception 'TOO_MANY_PEERS' using errcode='22023'; end if;
  select count(*) into v_calls from public._rate_events r
    where r.uid=v_uid and r.kind='peer_user_read' and r.created_at>now()-interval '1 minute';
  if v_calls>=120 then raise exception 'PEER_USER_RATE_LIMITED' using errcode='54000'; end if;

  return query
  select
    m.peer_id,p.id,p.username,p.display_name,
    case when coalesce(pp.profile_photo_visibility,'everyone')='everyone'
      or (coalesce(pp.profile_photo_visibility,'everyone')='contacts' and (
        p.id=v_uid
        or exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
        or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
        or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
      )) then p.photo_url else null end,
    case when p.id=v_uid
      or coalesce(pp.profile_visibility,'contacts')='everyone'
      or (coalesce(pp.profile_visibility,'contacts')='contacts' and (
        exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
        or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
        or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
      )) then p.bio else null end,
    p.verified,
    case when coalesce(pp.online_status,true) and (
      p.id=v_uid or coalesce(pp.last_seen_visibility,'contacts')='everyone'
      or (coalesce(pp.last_seen_visibility,'contacts')='contacts' and (
        exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
        or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
        or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
      ))) then p.online else false end,
    case when p.id=v_uid or coalesce(pp.last_seen_visibility,'contacts')='everyone'
      or (coalesce(pp.last_seen_visibility,'contacts')='contacts' and (
        exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
        or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
        or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
      )) then p.last_seen_at else null end,
    exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id),
    p.id=v_uid
  from public.hoviyat_peer_identity_map m
  join public.profiles p on p.id=m.entity_uuid
  left join public.hoviyat_privacy_preferences pp on pp.uid=p.id
  where m.entity_type='user' and m.peer_id=any(coalesce(p_peer_ids,array[]::bigint[]))
    and (p.id=v_uid
      or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
      or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
      or exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
      or p.username is not null);

  insert into public._rate_events(uid,kind) values(v_uid,'peer_user_read');
end;
$function$;

revoke all on function public.get_hoviyat_peer_users(bigint[]) from public,anon;
grant execute on function public.get_hoviyat_peer_users(bigint[]) to authenticated;
