-- Complete the existing HOVIYAT management RPC surface consumed by native Web K settings.
create table if not exists public.hoviyat_chat_member_tags (
  chat_type text not null check (chat_type in ('group','channel')),
  chat_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  rank text not null default '' check (char_length(rank)<=32),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key(chat_type,chat_id,user_id)
);
alter table public.hoviyat_chat_member_tags enable row level security;
revoke all on public.hoviyat_chat_member_tags from anon,authenticated;
grant all on public.hoviyat_chat_member_tags to service_role;
create policy hoviyat_chat_member_tags_select_chat on public.hoviyat_chat_member_tags
  for select to authenticated
  using (user_id=(select auth.uid()) or private.hoviyat_can_manage_chat(chat_type,chat_id,(select auth.uid()),'change_info'));
grant select on public.hoviyat_chat_member_tags to authenticated;

create or replace function public.hoviyat_set_chat_member_rank(
  p_chat_type text,p_chat_id uuid,p_user_id uuid,p_rank text
) returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_uid uuid:=auth.uid(); v_members uuid[];
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_chat_type not in ('group','channel') or p_chat_id is null or p_user_id is null then
    raise exception 'INVALID_MEMBER_TAG_INPUT' using errcode='22023';
  end if;
  if char_length(coalesce(p_rank,''))>32 then raise exception 'MEMBER_TAG_TOO_LONG' using errcode='22023'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,v_uid,'change_info') then
    raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501';
  end if;
  if p_chat_type='group' then select members into v_members from public.groups where id=p_chat_id for update;
  else select subscribers into v_members from public.channels where id=p_chat_id for update;
  end if;
  if v_members is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if not (p_user_id=any(v_members)) then raise exception 'TARGET_IS_NOT_A_MEMBER'; end if;
  if coalesce(p_rank,'')='' then
    delete from public.hoviyat_chat_member_tags where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id;
  else
    insert into public.hoviyat_chat_member_tags(chat_type,chat_id,user_id,rank,updated_by)
    values(p_chat_type,p_chat_id,p_user_id,left(p_rank,32),v_uid)
    on conflict(chat_type,chat_id,user_id) do update set rank=excluded.rank,updated_by=v_uid,updated_at=now();
  end if;
  return jsonb_build_object('ok',true,'user_id',p_user_id,'rank',coalesce(p_rank,''));
end;
$$;

create or replace function public.hoviyat_list_chat_member_tags(p_chat_type text,p_chat_id uuid)
returns table(user_id uuid,rank text)
language plpgsql security definer
set search_path=''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,auth.uid(),'change_info') then
    if p_chat_type='group' and not exists(select 1 from public.groups g where g.id=p_chat_id and auth.uid()=any(g.members)) then raise exception 'CHAT_NOT_FOUND_OR_FORBIDDEN'; end if;
    if p_chat_type='channel' and not exists(select 1 from public.channels c where c.id=p_chat_id and auth.uid()=any(c.subscribers)) then raise exception 'CHAT_NOT_FOUND_OR_FORBIDDEN'; end if;
  end if;
  return query select t.user_id,t.rank from public.hoviyat_chat_member_tags t
    where t.chat_type=p_chat_type and t.chat_id=p_chat_id;
end;
$$;

create or replace function public.hoviyat_review_chat_join_request_by_user(
  p_chat_type text,p_chat_id uuid,p_user_id uuid,p_approved boolean
) returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_request uuid;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,auth.uid(),'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  select id into v_request from public.hoviyat_chat_join_requests
    where chat_type=p_chat_type and chat_id=p_chat_id and user_id=p_user_id and status='pending'
    order by created_at desc limit 1 for update;
  if v_request is null then raise exception 'JOIN_REQUEST_NOT_FOUND'; end if;
  return public.hoviyat_review_chat_join_request(v_request,p_approved);
end;
$$;

create or replace function public.hoviyat_review_all_chat_join_requests(
  p_chat_type text,p_chat_id uuid,p_approved boolean,p_token text default null
) returns integer
language plpgsql security definer
set search_path=''
as $$
declare v_row record; v_count integer:=0; v_invite_id uuid;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,auth.uid(),'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  if p_token is not null then
    select id into v_invite_id from public.hoviyat_chat_invite_links
      where chat_type=p_chat_type and chat_id=p_chat_id and token=p_token;
    if v_invite_id is null then raise exception 'INVITE_NOT_FOUND'; end if;
  end if;
  for v_row in
    select id from public.hoviyat_chat_join_requests
    where chat_type=p_chat_type and chat_id=p_chat_id and status='pending'
      and (v_invite_id is null or invite_id=v_invite_id)
    order by created_at for update
  loop
    perform public.hoviyat_review_chat_join_request(v_row.id,p_approved);
    v_count:=v_count+1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.hoviyat_preview_chat_invite(p_token text)
returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_inv public.hoviyat_chat_invite_links; v_row jsonb; v_join_required boolean:=false;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  select * into v_inv from public.hoviyat_chat_invite_links where token=p_token;
  if v_inv.id is null or v_inv.revoked_at is not null then raise exception 'INVITE_INVALID'; end if;
  if v_inv.expires_at is not null and v_inv.expires_at<=now() then raise exception 'INVITE_EXPIRED'; end if;
  if v_inv.usage_limit is not null and v_inv.usage_count>=v_inv.usage_limit then raise exception 'INVITE_USAGE_LIMIT_REACHED'; end if;
  if v_inv.chat_type='group' then
    select jsonb_build_object('_','chat','id',g.id,'title',g.name,'about',g.description,
      'photo_url',g.photo_url,'members_count',cardinality(g.members),'is_public',g.is_public),
      g.join_approval into v_row,v_join_required from public.groups g where g.id=v_inv.chat_id;
  else
    select jsonb_build_object('_','channel','id',c.id,'title',c.name,'about',c.description,
      'photo_url',c.photo_url,'members_count',cardinality(c.subscribers),'is_public',c.is_public),
      c.join_approval into v_row,v_join_required from public.channels c where c.id=v_inv.chat_id;
  end if;
  if v_row is null then raise exception 'CHAT_NOT_FOUND'; end if;
  return jsonb_build_object('chat',v_row,'link','ir.hoviyat.app://join/'||v_inv.token,
    'request_needed',(v_inv.request_needed or coalesce(v_join_required,false)),
    'usage_limit',v_inv.usage_limit,'usage_count',v_inv.usage_count,
    'expires_at',v_inv.expires_at);
end;
$$;

-- Record successful direct joins as invite imports too, so both active and revoked-link screens can show history.
create or replace function public.hoviyat_submit_chat_join_request(p_token text)
returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_uid uuid:=auth.uid(); v_inv public.hoviyat_chat_invite_links; v_member boolean; v_join_required boolean; v_request_id uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  select * into v_inv from public.hoviyat_chat_invite_links where token=p_token for update;
  if v_inv.id is null or v_inv.revoked_at is not null then raise exception 'INVITE_INVALID'; end if;
  if v_inv.expires_at is not null and v_inv.expires_at<=now() then raise exception 'INVITE_EXPIRED'; end if;
  if v_inv.usage_limit is not null and v_inv.usage_count>=v_inv.usage_limit then raise exception 'INVITE_USAGE_LIMIT_REACHED'; end if;
  if v_inv.chat_type='group' then
    select v_uid=any(members),join_approval into v_member,v_join_required from public.groups where id=v_inv.chat_id for update;
  else
    select v_uid=any(subscribers),join_approval into v_member,v_join_required from public.channels where id=v_inv.chat_id for update;
  end if;
  if v_member is null then raise exception 'CHAT_NOT_FOUND'; end if;
  if v_member then return jsonb_build_object('status','already_member','chat_type',v_inv.chat_type,'chat_id',v_inv.chat_id); end if;
  if v_inv.request_needed or coalesce(v_join_required,false) then
    select id into v_request_id from public.hoviyat_chat_join_requests
      where chat_type=v_inv.chat_type and chat_id=v_inv.chat_id and user_id=v_uid and status='pending';
    if v_request_id is null then
      insert into public.hoviyat_chat_join_requests(chat_type,chat_id,user_id,invite_id)
      values(v_inv.chat_type,v_inv.chat_id,v_uid,v_inv.id) returning id into v_request_id;
    end if;
    return jsonb_build_object('status','pending','request_id',v_request_id);
  end if;
  if v_inv.chat_type='group' then
    update public.groups set members=case when v_uid=any(members) then members else members||v_uid end where id=v_inv.chat_id;
  else
    update public.channels set subscribers=case when v_uid=any(subscribers) then subscribers else subscribers||v_uid end where id=v_inv.chat_id;
  end if;
  insert into public.hoviyat_chat_join_requests(chat_type,chat_id,user_id,invite_id,status,reviewed_at,reviewed_by)
  values(v_inv.chat_type,v_inv.chat_id,v_uid,v_inv.id,'approved',now(),v_uid)
  on conflict do nothing;
  update public.hoviyat_chat_invite_links set usage_count=usage_count+1 where id=v_inv.id;
  return jsonb_build_object('status','joined','chat_type',v_inv.chat_type,'chat_id',v_inv.chat_id);
end;
$$;

create or replace function public.hoviyat_list_chat_join_requests(p_chat_type text,p_chat_id uuid)
returns jsonb
language plpgsql security definer
set search_path=''
as $$
declare v_result jsonb;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.hoviyat_can_manage_chat(p_chat_type,p_chat_id,auth.uid(),'invite_users') then raise exception 'CHAT_PERMISSION_DENIED' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'user_id',r.user_id,'invite_id',r.invite_id,'display_name',p.display_name,'username',p.username,
    'photo_url',p.photo_url,'created_at',r.created_at,'reviewed_at',r.reviewed_at,'status',r.status
  ) order by r.created_at desc),'[]'::jsonb)
  into v_result
  from public.hoviyat_chat_join_requests r
  join public.profiles p on p.id=r.user_id
  where r.chat_type=p_chat_type and r.chat_id=p_chat_id;
  return v_result;
end;
$$;

revoke all on function public.hoviyat_set_chat_member_rank(text,uuid,uuid,text) from public,anon;
revoke all on function public.hoviyat_list_chat_member_tags(text,uuid) from public,anon;
revoke all on function public.hoviyat_review_chat_join_request_by_user(text,uuid,uuid,boolean) from public,anon;
revoke all on function public.hoviyat_review_all_chat_join_requests(text,uuid,boolean,text) from public,anon;
revoke all on function public.hoviyat_preview_chat_invite(text) from public,anon;
grant execute on function public.hoviyat_set_chat_member_rank(text,uuid,uuid,text) to authenticated;
grant execute on function public.hoviyat_list_chat_member_tags(text,uuid) to authenticated;
grant execute on function public.hoviyat_review_chat_join_request_by_user(text,uuid,uuid,boolean) to authenticated;
grant execute on function public.hoviyat_review_all_chat_join_requests(text,uuid,boolean,text) to authenticated;
grant execute on function public.hoviyat_preview_chat_invite(text) to authenticated;

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoviyat_chat_member_tags') then
    alter publication supabase_realtime add table public.hoviyat_chat_member_tags;
  end if;
end $$;
