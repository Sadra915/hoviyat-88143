-- Distinguish Boost-liftable member restrictions from permanent bans.
create or replace function public.get_hoviyat_my_chat_boost_state(
  p_target_type text,p_target_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $$
declare
  v_uid uuid:=auth.uid();
  v_threshold integer:=0;
  v_total bigint:=0;
  v_mine bigint:=0;
  v_restricted text[]:='{}'::text[];
  v_visible boolean:=false;
  v_permanent_ban boolean:=false;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_target_type not in ('group','channel') or p_target_id is null then raise exception 'INVALID_BOOST_TARGET'; end if;
  if p_target_type='group' then
    select boosts_to_unblock_restrictions,(v_uid=owner_id or v_uid=any(members) or is_public)
      into v_threshold,v_visible from public.groups where id=p_target_id;
  else
    select boosts_to_unblock_restrictions,(v_uid=owner_id or v_uid=any(subscribers) or is_public)
      into v_threshold,v_visible from public.channels where id=p_target_id;
  end if;
  if v_visible is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if not v_visible then raise exception 'CHAT_NOT_FOUND_OR_FORBIDDEN' using errcode='42501'; end if;

  select count(*) into v_total from public.hoviyat_boosts
    where target_type=p_target_type and target_id=p_target_id and starts_at<=now() and expires_at>now();
  select count(*) into v_mine from public.hoviyat_boosts
    where target_type=p_target_type and target_id=p_target_id and purchaser_id=v_uid
      and starts_at<=now() and expires_at>now();

  select coalesce(bool_or((r.rights->>'view_messages')::boolean),false)
    into v_permanent_ban
  from public.hoviyat_chat_member_restrictions r
  where r.chat_type=p_target_type and r.chat_id=p_target_id and r.user_id=v_uid
    and (r.until_at is null or r.until_at>now());

  if p_target_type='group' and exists(
    select 1 from public.group_member_moderation m
    where m.group_id=p_target_id and m.user_id=v_uid and m.banned_until>now()
  ) then v_permanent_ban:=true; end if;

  select coalesce(array_agg(distinct action),'{}'::text[]) into v_restricted
  from (
    select e.key as action
    from public.hoviyat_chat_member_restrictions r
    cross join lateral jsonb_each(r.rights) e
    where r.chat_type=p_target_type and r.chat_id=p_target_id and r.user_id=v_uid
      and (r.until_at is null or r.until_at>now())
      and e.value='true'::jsonb and e.key<>'view_messages'
    union all
    select 'send_messages' where p_target_type='group' and exists(
      select 1 from public.group_member_moderation m
      where m.group_id=p_target_id and m.user_id=v_uid and (
        (m.muted_until is not null and m.muted_until>now()) or
        (m.restricted_until is not null and m.restricted_until>now()
          and not coalesce((m.permissions->>'send_messages')::boolean,false))
      )
    )
  ) restricted;

  return jsonb_build_object(
    'boosts_unrestrict',coalesce(v_threshold,0),
    'boosts_applied',v_mine,
    'active_boosts',v_total,
    'restricted_actions',to_jsonb(v_restricted),
    'permanent_ban',v_permanent_ban
  );
end;
$$;

create or replace function private.hoviyat_guard_chat_member_restriction()
returns trigger
language plpgsql security definer
set search_path=''
as $$
declare
  v_type text;
  v_chat_id uuid;
  v_rights jsonb;
  v_until timestamptz;
  v_message_type text;
  v_boost_state jsonb;
  v_boost_exempt boolean:=false;
begin
  if tg_table_name='group_messages' then
    v_type:='group'; v_chat_id:=new.group_id; v_message_type:=coalesce(new.type,'text');
  else
    v_type:='channel'; v_chat_id:=new.channel_id; v_message_type:=coalesce(new.type,'text');
  end if;

  select r.rights,r.until_at into v_rights,v_until
  from public.hoviyat_chat_member_restrictions r
  where r.chat_type=v_type and r.chat_id=v_chat_id and r.user_id=new.sender_id;
  if not found or (v_until is not null and v_until<=now()) then return new; end if;

  if coalesce((v_rights->>'view_messages')::boolean,false) then
    raise exception 'HOVIYAT_MEMBER_BANNED' using errcode='42501';
  end if;

  v_boost_state:=public.get_hoviyat_my_chat_boost_state(v_type,v_chat_id);
  v_boost_exempt:=
    not coalesce((v_boost_state->>'permanent_ban')::boolean,false)
    and coalesce((v_boost_state->>'boosts_unrestrict')::integer,0)>0
    and coalesce((v_boost_state->>'boosts_applied')::integer,0)>=coalesce((v_boost_state->>'boosts_unrestrict')::integer,0);

  if coalesce((v_rights->>'send_messages')::boolean,false) and not v_boost_exempt then
    raise exception 'HOVIYAT_SEND_MESSAGES_RESTRICTED' using errcode='42501';
  end if;
  if v_message_type in ('photo','image','video','document','file','audio','voice','sticker','gif','media')
     and coalesce((v_rights->>'send_media')::boolean,false) and not v_boost_exempt then
    raise exception 'HOVIYAT_SEND_MEDIA_RESTRICTED' using errcode='42501';
  end if;
  if v_message_type in ('poll','quiz') and coalesce((v_rights->>'send_polls')::boolean,false) and not v_boost_exempt then
    raise exception 'HOVIYAT_SEND_POLLS_RESTRICTED' using errcode='42501';
  end if;
  if v_message_type in ('link','webpage') and coalesce((v_rights->>'embed_links')::boolean,false) and not v_boost_exempt then
    raise exception 'HOVIYAT_EMBED_LINKS_RESTRICTED' using errcode='42501';
  end if;
  return new;
end;
$$;
