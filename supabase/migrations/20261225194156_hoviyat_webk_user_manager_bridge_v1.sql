-- Supabase UUID identity to stable positive UI peer IDs, with profile privacy checks.
create or replace function public.resolve_hoviyat_peer_ids(p_entity_type text,p_entity_ids uuid[])
returns table(entity_uuid uuid,peer_id bigint)
language plpgsql security definer set search_path=''
as $function$
declare v_uid uuid:=auth.uid(); v_entity uuid; v_allowed boolean; v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_entity_type not in ('user','group','channel') then raise exception 'INVALID_ENTITY_TYPE' using errcode='22023'; end if;
  if coalesce(cardinality(p_entity_ids),0)>100 then raise exception 'TOO_MANY_ENTITIES' using errcode='22023'; end if;
  select count(*) into v_calls from public._rate_events r
    where r.uid=v_uid and r.kind='peer_identity_resolve' and r.created_at>now()-interval '1 minute';
  if v_calls>=120 then raise exception 'PEER_IDENTITY_RATE_LIMITED' using errcode='54000'; end if;
  for v_entity in select distinct x.entity_id from unnest(coalesce(p_entity_ids,array[]::uuid[])) as x(entity_id)
  loop
    if v_entity is null then raise exception 'INVALID_ENTITY_ID' using errcode='22023'; end if;
    v_allowed:=case p_entity_type
      when 'user' then v_entity=v_uid
        or exists(select 1 from public.chats c where c.members @> array[v_uid,v_entity]::uuid[])
        or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,v_entity]::uuid[])
        or exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=v_entity)
        or exists(select 1 from public.profiles p left join public.hoviyat_privacy_preferences pp on pp.uid=p.id
                  where p.id=v_entity and p.username is not null and coalesce(pp.profile_visibility,'contacts')='everyone')
      when 'group' then exists(select 1 from public.groups g where g.id=v_entity and not coalesce(g.is_blocked,false) and v_uid=any(g.members))
      when 'channel' then exists(select 1 from public.channels c where c.id=v_entity and (c.is_public=true or v_uid=any(c.subscribers)))
      else false end;
    if not coalesce(v_allowed,false) then raise exception 'ENTITY_NOT_FOUND_OR_FORBIDDEN' using errcode='42501'; end if;
    insert into public.hoviyat_peer_identity_map as m(entity_type,entity_uuid)
      values(p_entity_type,v_entity) on conflict on constraint hoviyat_peer_identity_map_pk do nothing;
    return query select m.entity_uuid,m.peer_id from public.hoviyat_peer_identity_map m
      where m.entity_type=p_entity_type and m.entity_uuid=v_entity;
  end loop;
  insert into public._rate_events(uid,kind) values(v_uid,'peer_identity_resolve');
end;
$function$;

create or replace function public.get_hoviyat_peer_users(p_peer_ids bigint[])
returns table(
  peer_id bigint,entity_uuid uuid,username text,display_name text,photo_url text,bio text,
  verified boolean,online boolean,last_seen_at timestamptz,is_contact boolean,is_self boolean
)
language plpgsql security definer set search_path=''
as $function$
declare v_uid uuid:=auth.uid(); v_calls integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if coalesce(cardinality(p_peer_ids),0)>100 then raise exception 'TOO_MANY_PEERS' using errcode='22023'; end if;
  select count(*) into v_calls from public._rate_events r
    where r.uid=v_uid and r.kind='peer_user_read' and r.created_at>now()-interval '1 minute';
  if v_calls>=120 then raise exception 'PEER_USER_RATE_LIMITED' using errcode='54000'; end if;
  return query
  select m.peer_id,p.id,p.username,p.display_name,
    case when coalesce(pp.profile_photo_visibility,'everyone')='everyone'
      or (coalesce(pp.profile_photo_visibility,'everyone')='contacts' and (
        p.id=v_uid
        or exists(select 1 from public.hoviyat_contacts hc where hc.owner_id=v_uid and hc.contact_id=p.id)
        or exists(select 1 from public.chats c where c.members @> array[v_uid,p.id]::uuid[])
        or exists(select 1 from public.groups g where not coalesce(g.is_blocked,false) and g.members @> array[v_uid,p.id]::uuid[])
      )) then p.photo_url else null end,
    p.bio,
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
      or (p.username is not null and coalesce(pp.profile_visibility,'contacts')='everyone'));
  insert into public._rate_events(uid,kind) values(v_uid,'peer_user_read');
end;
$function$;

revoke all on function public.resolve_hoviyat_peer_ids(text,uuid[]) from public,anon;
grant execute on function public.resolve_hoviyat_peer_ids(text,uuid[]) to authenticated;
revoke all on function public.get_hoviyat_peer_users(bigint[]) from public,anon;
grant execute on function public.get_hoviyat_peer_users(bigint[]) to authenticated;
