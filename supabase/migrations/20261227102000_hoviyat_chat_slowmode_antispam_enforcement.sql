-- Server-enforced per-member slow mode and basic anti-spam rate limiting.
create table if not exists public.hoviyat_chat_send_rate_limits (
  chat_type text not null check (chat_type in ('group','channel')),
  chat_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_sent_at timestamptz not null,
  primary key(chat_type,chat_id,user_id)
);
alter table public.hoviyat_chat_send_rate_limits enable row level security;
revoke all on public.hoviyat_chat_send_rate_limits from anon,authenticated;
grant all on public.hoviyat_chat_send_rate_limits to service_role;

create or replace function private.hoviyat_guard_chat_member_restriction()
returns trigger
language plpgsql security definer
set search_path=''
as $$
declare
  v_type text;
  v_chat_id uuid;
  v_actor uuid:=auth.uid();
  v_rights jsonb;
  v_until timestamptz;
  v_message_type text;
  v_boost_state jsonb;
  v_boost_exempt boolean:=false;
  v_owner uuid;
  v_admins uuid[];
  v_slow integer:=0;
  v_anti_spam boolean:=false;
  v_required_interval integer:=0;
  v_last timestamptz;
begin
  if coalesce(auth.role(),'')='service_role' then return new; end if;
  if v_actor is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if tg_table_name='group_messages' then
    v_type:='group'; v_chat_id:=new.group_id; v_message_type:=coalesce(new.type,'text');
    select owner_id,admins,slow_mode_seconds,anti_spam_enabled
      into v_owner,v_admins,v_slow,v_anti_spam from public.groups where id=v_chat_id;
  else
    v_type:='channel'; v_chat_id:=new.channel_id; v_message_type:=coalesce(new.type,'text');
    select owner_id,admins,slow_mode_seconds,anti_spam_enabled
      into v_owner,v_admins,v_slow,v_anti_spam from public.channels where id=v_chat_id;
  end if;
  if v_owner is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if v_actor=v_owner or v_actor=any(coalesce(v_admins,'{}'::uuid[])) then return new; end if;

  select r.rights,r.until_at into v_rights,v_until
  from public.hoviyat_chat_member_restrictions r
  where r.chat_type=v_type and r.chat_id=v_chat_id and r.user_id=v_actor;
  if found and (v_until is null or v_until>now()) then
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
  end if;

  v_required_interval:=greatest(0,coalesce(v_slow,0));
  if coalesce(v_anti_spam,false) then
    v_required_interval:=greatest(v_required_interval,2);
  end if;
  if v_boost_exempt and coalesce(v_slow,0)>0 then
    v_required_interval:=case when coalesce(v_anti_spam,false) then 2 else 0 end;
  end if;

  if v_required_interval>0 then
    insert into public.hoviyat_chat_send_rate_limits(chat_type,chat_id,user_id,last_sent_at)
    values(v_type,v_chat_id,v_actor,now())
    on conflict(chat_type,chat_id,user_id) do update
      set last_sent_at=excluded.last_sent_at
      where public.hoviyat_chat_send_rate_limits.last_sent_at
        <= now()-make_interval(secs=>v_required_interval)
    returning last_sent_at into v_last;
    if not found then
      raise exception 'HOVIYAT_SLOW_MODE_ACTIVE|%',v_required_interval using errcode='42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.hoviyat_guard_chat_member_restriction() from public,anon,authenticated;
