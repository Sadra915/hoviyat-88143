create table if not exists public.hoviyat_chat_admin_logs (
  id bigint generated always as identity primary key,
  chat_type text not null check(chat_type in ('group','channel')),
  chat_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  target_user_id uuid references auth.users(id) on delete set null,
  action text not null check(char_length(action) between 1 and 100),
  details jsonb not null default '{}'::jsonb check(jsonb_typeof(details)='object'),
  created_at timestamptz not null default now()
);
create index if not exists hoviyat_chat_admin_logs_page_idx
  on public.hoviyat_chat_admin_logs(chat_type,chat_id,id desc);
create index if not exists hoviyat_chat_admin_logs_actor_idx
  on public.hoviyat_chat_admin_logs(chat_type,chat_id,actor_id,id desc);
alter table public.hoviyat_chat_admin_logs enable row level security;
revoke all on public.hoviyat_chat_admin_logs from public,anon,authenticated;

create or replace function private.hoviyat_write_chat_admin_log(
  p_chat_type text,p_chat_id uuid,p_action text,p_target_user_id uuid default null,
  p_details jsonb default '{}'::jsonb,p_actor_id uuid default null
) returns void
language plpgsql
security definer
set search_path=''
as $$
declare v_actor uuid:=coalesce(p_actor_id,(select auth.uid()));
begin
  if p_chat_type not in ('group','channel') or p_chat_id is null
     or p_action is null or char_length(p_action) not between 1 and 100
     or jsonb_typeof(coalesce(p_details,'{}'::jsonb))<>'object' then
    raise exception 'INVALID_CHAT_ADMIN_LOG_EVENT' using errcode='22023';
  end if;
  insert into public.hoviyat_chat_admin_logs(chat_type,chat_id,actor_id,target_user_id,action,details)
  values(p_chat_type,p_chat_id,v_actor,p_target_user_id,
    left(p_action,100),coalesce(p_details,'{}'::jsonb));
end;
$$;
revoke all on function private.hoviyat_write_chat_admin_log(text,uuid,text,uuid,jsonb,uuid) from public,anon,authenticated;

create or replace function private.hoviyat_log_chat_admin_change()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_chat_type text;
  v_chat_id uuid;
  v_actor uuid;
  v_target uuid;
  v_action text;
  v_details jsonb:='{}'::jsonb;
begin
  if tg_table_name='hoviyat_chat_admin_rights' then
    v_chat_type:=coalesce(new.chat_type,old.chat_type);
    v_chat_id:=coalesce(new.chat_id,old.chat_id);
    v_target:=coalesce(new.user_id,old.user_id);
    v_actor:=coalesce(new.assigned_by,old.assigned_by,(select auth.uid()));
    v_action:='admin_rights_changed';
    v_details:=jsonb_build_object(
      'previous_rights',case when tg_op='INSERT' then '{}'::jsonb else to_jsonb(old.rights) end,
      'new_rights',case when tg_op='DELETE' then '{}'::jsonb else to_jsonb(new.rights) end,
      'previous_rank',case when tg_op='INSERT' then '' else old.rank end,
      'new_rank',case when tg_op='DELETE' then '' else new.rank end
    );
  elsif tg_table_name='hoviyat_chat_member_restrictions' then
    v_chat_type:=coalesce(new.chat_type,old.chat_type);
    v_chat_id:=coalesce(new.chat_id,old.chat_id);
    v_target:=coalesce(new.user_id,old.user_id);
    v_actor:=coalesce(new.updated_by,old.updated_by,(select auth.uid()));
    v_action:='member_restrictions_changed';
    v_details:=jsonb_build_object(
      'previous_rights',case when tg_op='INSERT' then '{}'::jsonb else old.rights end,
      'new_rights',case when tg_op='DELETE' then '{}'::jsonb else new.rights end,
      'previous_until',case when tg_op='INSERT' then null else old.until_at end,
      'new_until',case when tg_op='DELETE' then null else new.until_at end,
      'reason',case when tg_op='DELETE' then null else new.reason end
    );
  elsif tg_table_name='hoviyat_chat_member_tags' then
    v_chat_type:=coalesce(new.chat_type,old.chat_type);
    v_chat_id:=coalesce(new.chat_id,old.chat_id);
    v_target:=coalesce(new.user_id,old.user_id);
    v_actor:=coalesce(new.updated_by,old.updated_by,(select auth.uid()));
    v_action:='member_rank_changed';
    v_details:=jsonb_build_object(
      'previous_rank',case when tg_op='INSERT' then '' else old.rank end,
      'new_rank',case when tg_op='DELETE' then '' else new.rank end
    );
  elsif tg_table_name='hoviyat_chat_invite_links' then
    v_chat_type:=coalesce(new.chat_type,old.chat_type);
    v_chat_id:=coalesce(new.chat_id,old.chat_id);
    v_actor:=coalesce((select auth.uid()),new.created_by,old.created_by);
    v_action:=case
      when tg_op='INSERT' then 'invite_link_created'
      when tg_op='DELETE' then 'invite_link_deleted'
      when old.revoked_at is null and new.revoked_at is not null then 'invite_link_revoked'
      else 'invite_link_edited' end;
    v_details:=jsonb_build_object(
      'invite_id',coalesce(new.id,old.id),
      'title',coalesce(new.title,old.title),
      'expires_at',case when tg_op='DELETE' then old.expires_at else new.expires_at end,
      'usage_limit',case when tg_op='DELETE' then old.usage_limit else new.usage_limit end,
      'request_needed',case when tg_op='DELETE' then old.request_needed else new.request_needed end
    );
  elsif tg_table_name='hoviyat_chat_join_requests' then
    v_chat_type:=coalesce(new.chat_type,old.chat_type);
    v_chat_id:=coalesce(new.chat_id,old.chat_id);
    v_target:=coalesce(new.user_id,old.user_id);
    v_actor:=coalesce(new.reviewed_by,old.reviewed_by,(select auth.uid()),new.user_id,old.user_id);
    v_action:=case
      when tg_op='INSERT' then 'join_request_submitted'
      when new.status='approved' then 'join_request_approved'
      when new.status='declined' then 'join_request_declined'
      else 'join_request_updated' end;
    v_details:=jsonb_build_object('request_id',coalesce(new.id,old.id),'invite_id',coalesce(new.invite_id,old.invite_id));
  elsif tg_table_name='hoviyat_chat_memberships' then
    v_chat_type:=coalesce(new.chat_type,old.chat_type);
    v_chat_id:=coalesce(new.chat_id,old.chat_id);
    v_target:=coalesce(new.user_id,old.user_id);
    v_actor:=coalesce((select auth.uid()),new.user_id,old.user_id);
    v_action:=case
      when tg_op='INSERT' then 'member_joined'
      when tg_op='UPDATE' and old.left_at is null and new.left_at is not null then 'member_left'
      when tg_op='UPDATE' and old.left_at is not null and new.left_at is null then 'member_rejoined'
      else 'membership_updated' end;
    if tg_op='UPDATE' and old.left_at is not distinct from new.left_at then return coalesce(new,old); end if;
    v_details:=jsonb_build_object('joined_at',case when tg_op='DELETE' then old.joined_at else new.joined_at end);
  else
    return coalesce(new,old);
  end if;
  perform private.hoviyat_write_chat_admin_log(v_chat_type,v_chat_id,v_action,v_target,v_details,v_actor);
  if tg_op='DELETE' then return old; else return new; end if;
end;
$$;
revoke all on function private.hoviyat_log_chat_admin_change() from public,anon,authenticated;

drop trigger if exists hoviyat_chat_admin_rights_audit on public.hoviyat_chat_admin_rights;
create trigger hoviyat_chat_admin_rights_audit
  after insert or update or delete on public.hoviyat_chat_admin_rights
  for each row execute function private.hoviyat_log_chat_admin_change();
drop trigger if exists hoviyat_chat_member_restrictions_audit on public.hoviyat_chat_member_restrictions;
create trigger hoviyat_chat_member_restrictions_audit
  after insert or update or delete on public.hoviyat_chat_member_restrictions
  for each row execute function private.hoviyat_log_chat_admin_change();
drop trigger if exists hoviyat_chat_member_tags_audit on public.hoviyat_chat_member_tags;
create trigger hoviyat_chat_member_tags_audit
  after insert or update or delete on public.hoviyat_chat_member_tags
  for each row execute function private.hoviyat_log_chat_admin_change();
drop trigger if exists hoviyat_chat_invite_links_audit on public.hoviyat_chat_invite_links;
create trigger hoviyat_chat_invite_links_audit
  after insert or update or delete on public.hoviyat_chat_invite_links
  for each row execute function private.hoviyat_log_chat_admin_change();
drop trigger if exists hoviyat_chat_join_requests_audit on public.hoviyat_chat_join_requests;
create trigger hoviyat_chat_join_requests_audit
  after insert or update on public.hoviyat_chat_join_requests
  for each row execute function private.hoviyat_log_chat_admin_change();
drop trigger if exists hoviyat_chat_memberships_audit on public.hoviyat_chat_memberships;
create trigger hoviyat_chat_memberships_audit
  after insert or update on public.hoviyat_chat_memberships
  for each row execute function private.hoviyat_log_chat_admin_change();

create or replace function private.hoviyat_log_chat_settings()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_type text;
  v_actor uuid:=(select auth.uid());
  v_id uuid;
  v_keys text[]:='{}'::text[];
  v_key text;
  v_old jsonb:=to_jsonb(old);
  v_new jsonb:=to_jsonb(new);
begin
  v_type:=case when tg_table_name='groups' then 'group' else 'channel' end;
  v_id:=new.id;
  foreach v_key in array array[
    'name','description','rules','username','is_public','permissions','max_members','slow_mode_seconds',
    'join_approval','content_protection','welcome_message','member_tags_enabled','admin_log_enabled',
    'is_forum','participants_hidden','pre_history_hidden','join_to_send','anti_spam_enabled',
    'view_forum_as_messages','autotranslation_enabled','allowed_reactions','reactions_limit',
    'paid_reactions_enabled','sticker_set','emoji_set','boosts_to_unblock_restrictions',
    'comments_enabled','signatures_enabled','signatures_profiles_enabled','scheduled_posts_enabled',
    'paid_messages_stars','paid_messages_enabled','discussion_group_id','linked_channel_id'
  ] loop
    if v_old->v_key is distinct from v_new->v_key then
      v_keys:=array_append(v_keys,v_key);
      perform private.hoviyat_write_chat_admin_log(
        v_type,v_id,'setting_'||v_key,null,
        jsonb_build_object('previous',v_old->v_key,'new',v_new->v_key),v_actor
      );
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function private.hoviyat_log_chat_settings() from public,anon,authenticated;
drop trigger if exists hoviyat_groups_settings_audit on public.groups;
create trigger hoviyat_groups_settings_audit after update on public.groups
  for each row execute function private.hoviyat_log_chat_settings();
drop trigger if exists hoviyat_channels_settings_audit on public.channels;
create trigger hoviyat_channels_settings_audit after update on public.channels
  for each row execute function private.hoviyat_log_chat_settings();

-- Replace the old global-admin-only log call: chat moderators are not system administrators.
do $$
declare
  v_definition text;
  v_old text;
begin
  v_definition:=pg_get_functiondef(
    'public.group_moderation_action(uuid,uuid,text,integer,text,jsonb,text,boolean)'::regprocedure
  );
  v_old:='perform public.admin_write_action_log(''group_''||p_action,''group_member'',p_target_uid,p_group_id,jsonb_build_object(''duration_minutes'',p_duration_minutes,''reason'',p_reason,''role'',p_role));';
  if position(v_old in v_definition)=0 then
    raise exception 'GROUP_MODERATION_AUDIT_CALL_ANCHOR_NOT_FOUND';
  end if;
  v_definition:=replace(v_definition,v_old,
    'perform private.hoviyat_write_chat_admin_log(''group'',p_group_id,''group_''||p_action,p_target_uid,jsonb_build_object(''duration_minutes'',p_duration_minutes,''reason'',p_reason,''role'',p_role),v_actor);'
  );
  execute v_definition;
end
$$;

create or replace function public.hoviyat_get_chat_admin_logs(
  p_chat_type text,p_chat_id uuid,p_offset_id bigint default null,p_limit integer default 50,
  p_search text default '',p_flags jsonb default '{}'::jsonb,p_admin_ids uuid[] default null
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_uid uuid:=(select auth.uid());
  v_enabled boolean:=true;
  v_items jsonb;
  v_flags_active boolean:=false;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null then raise exception 'INVALID_CHAT_TARGET' using errcode='22023'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'view_admin_log') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  if p_chat_type='group' then
    select admin_log_enabled into v_enabled from public.groups where id=p_chat_id;
  else
    select true into v_enabled from public.channels where id=p_chat_id;
  end if;
  if v_enabled is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if not v_enabled then return jsonb_build_object('items','[]'::jsonb,'count',0); end if;

  v_flags_active:=coalesce(jsonb_typeof(p_flags),'object')='object'
    and exists(select 1 from jsonb_each(p_flags) e where e.value='true'::jsonb);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',q.id,'chat_type',q.chat_type,'chat_id',q.chat_id,'actor_id',q.actor_id,
    'target_user_id',q.target_user_id,'action',q.action,'details',q.details,
    'created_at',q.created_at,'date',floor(extract(epoch from q.created_at))::bigint
  ) order by q.id desc),'[]'::jsonb)
  into v_items
  from (
    select l.* from public.hoviyat_chat_admin_logs l
    where l.chat_type=p_chat_type and l.chat_id=p_chat_id
      and (p_offset_id is null or l.id<p_offset_id)
      and (coalesce(trim(p_search),'')='' or l.action ilike '%'||trim(p_search)||'%' or l.details::text ilike '%'||trim(p_search)||'%')
      and (p_admin_ids is null or cardinality(p_admin_ids)=0 or l.actor_id=any(p_admin_ids))
      and (
        not v_flags_active
        or (l.action like 'setting_%' and (coalesce((p_flags->>'info')::boolean,false) or coalesce((p_flags->>'settings')::boolean,false)))
        or (l.action in ('admin_rights_changed','member_rank_changed') and (coalesce((p_flags->>'promote')::boolean,false) or coalesce((p_flags->>'demote')::boolean,false)))
        or (l.action in ('member_restrictions_changed','group_ban','group_mute','group_restrict') and (coalesce((p_flags->>'ban')::boolean,false) or coalesce((p_flags->>'unban')::boolean,false)))
        or (l.action in ('member_joined','member_rejoined','join_request_approved') and coalesce((p_flags->>'join')::boolean,false))
        or (l.action in ('member_left','group_remove') and coalesce((p_flags->>'leave')::boolean,false))
        or (l.action like 'invite_link_%' or l.action like 'join_request_%') and (coalesce((p_flags->>'invites')::boolean,false) or coalesce((p_flags->>'invite')::boolean,false))
      )
    order by l.id desc
    limit greatest(1,least(100,coalesce(p_limit,50)))
  ) q;
  return jsonb_build_object('items',v_items,'count',jsonb_array_length(v_items));
end;
$$;
revoke all on function public.hoviyat_get_chat_admin_logs(text,uuid,bigint,integer,text,jsonb,uuid[]) from public,anon;
grant execute on function public.hoviyat_get_chat_admin_logs(text,uuid,bigint,integer,text,jsonb,uuid[]) to authenticated;

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_chat_admin_logs') then
    alter publication supabase_realtime add table public.hoviyat_chat_admin_logs;
  end if;
end
$$;
