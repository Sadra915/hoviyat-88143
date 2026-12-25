begin;

create schema if not exists private;

-- Admin-managed HOVIYAT Stars and Premium. No client-side balance mutation is granted.
create table if not exists public.hoviyat_star_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance bigint not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.hoviyat_star_ledger (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount bigint not null check (amount > 0),
  balance_after bigint not null check (balance_after >= 0),
  entry_type text not null check (entry_type in ('admin_grant','admin_adjustment','admin_debit','refund')),
  actor_id uuid not null references auth.users(id),
  reason text not null,
  created_at timestamptz not null default now()
);

create index if not exists hoviyat_star_ledger_user_created_idx
  on public.hoviyat_star_ledger(user_id, created_at desc);

create table if not exists public.hoviyat_user_entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  premium_plan text,
  premium_until timestamptz,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

create table if not exists public.hoviyat_entitlement_events (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('premium_grant','premium_revoke')),
  plan_key text,
  duration_days integer check (duration_days is null or duration_days between 1 and 3650),
  previous_expires_at timestamptz,
  new_expires_at timestamptz,
  actor_id uuid not null references auth.users(id),
  reason text not null,
  created_at timestamptz not null default now()
);

create index if not exists hoviyat_entitlement_events_user_created_idx
  on public.hoviyat_entitlement_events(user_id, created_at desc);

alter table public.hoviyat_star_wallets enable row level security;
alter table public.hoviyat_star_ledger enable row level security;
alter table public.hoviyat_user_entitlements enable row level security;
alter table public.hoviyat_entitlement_events enable row level security;

drop policy if exists hoviyat_star_wallets_read_own on public.hoviyat_star_wallets;
create policy hoviyat_star_wallets_read_own on public.hoviyat_star_wallets
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists hoviyat_star_ledger_read_own on public.hoviyat_star_ledger;
create policy hoviyat_star_ledger_read_own on public.hoviyat_star_ledger
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists hoviyat_entitlements_read_own on public.hoviyat_user_entitlements;
create policy hoviyat_entitlements_read_own on public.hoviyat_user_entitlements
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists hoviyat_entitlement_events_read_own on public.hoviyat_entitlement_events;
create policy hoviyat_entitlement_events_read_own on public.hoviyat_entitlement_events
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.hoviyat_star_wallets, public.hoviyat_star_ledger,
  public.hoviyat_user_entitlements, public.hoviyat_entitlement_events
  from anon, authenticated;
grant select on public.hoviyat_star_wallets, public.hoviyat_star_ledger,
  public.hoviyat_user_entitlements, public.hoviyat_entitlement_events
  to authenticated;

-- Only enabled admin/superadmin accounts may issue paid entitlements.
create or replace function private.hoviyat_is_billing_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select exists (
    select 1
      from public.admin_allowlist a
     where a.uid = (select auth.uid())
       and a.enabled = true
       and lower(btrim(a.role)) in ('admin','superadmin')
  );
$$;

revoke all on function private.hoviyat_is_billing_admin() from public, anon;
grant execute on function private.hoviyat_is_billing_admin() to authenticated;

create or replace function private.hoviyat_notifications_allowed(p_user_id uuid, p_category text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select
    coalesce((select p.notifications_enabled
                from public.hoviyat_app_preferences p
               where p.uid = p_user_id), true)
    and coalesce((select p.notification_preferences ->> p_category
                    from public.hoviyat_app_preferences p
                   where p.uid = p_user_id), 'true') <> 'false';
$$;

-- A safe self-service read endpoint; users cannot write their own balance or entitlement.
create or replace function public.get_my_economy()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := (select auth.uid());
  v_balance bigint;
  v_plan text;
  v_until timestamptz;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select w.balance into v_balance
    from public.hoviyat_star_wallets w where w.user_id = v_uid;
  select e.premium_plan, e.premium_until into v_plan, v_until
    from public.hoviyat_user_entitlements e where e.user_id = v_uid;
  return jsonb_build_object(
    'stars_balance', coalesce(v_balance, 0),
    'premium_active', coalesce(v_until > now(), false),
    'premium_plan', v_plan,
    'premium_until', v_until
  );
end;
$$;

-- Admin read endpoint returns only the account/economy fields required by the console.
create or replace function public.admin_get_economy_user(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_balance bigint;
  v_plan text;
  v_until timestamptz;
  v_username text;
  v_display_name text;
begin
  if not private.hoviyat_is_billing_admin() then
    raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
  end if;
  if p_user_id is null then raise exception 'شناسه کاربر نامعتبر است'; end if;

  select p.username, p.display_name into v_username, v_display_name
    from public.profiles p where p.id = p_user_id;
  if not found then raise exception 'کاربر پیدا نشد'; end if;

  select w.balance into v_balance
    from public.hoviyat_star_wallets w where w.user_id = p_user_id;
  select e.premium_plan, e.premium_until into v_plan, v_until
    from public.hoviyat_user_entitlements e where e.user_id = p_user_id;

  return jsonb_build_object(
    'user_id', p_user_id,
    'username', v_username,
    'display_name', v_display_name,
    'stars_balance', coalesce(v_balance, 0),
    'premium_active', coalesce(v_until > now(), false),
    'premium_plan', v_plan,
    'premium_until', v_until
  );
end;
$$;

create or replace function public.admin_grant_stars(
  p_user_id uuid,
  p_amount bigint,
  p_reason text,
  p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_admin uuid := (select auth.uid());
  v_balance bigint;
  v_existing public.hoviyat_star_ledger%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
  if not private.hoviyat_is_billing_admin() then
    raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
  end if;
  if p_user_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000000 then
    raise exception 'مقدار استارز باید بین ۱ تا ۱٬۰۰۰٬۰۰۰ باشد';
  end if;
  if length(v_reason) < 3 then raise exception 'دلیل اعطای استارز الزامی است'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'کاربر پیدا نشد';
  end if;

  insert into public.hoviyat_star_wallets(user_id) values(p_user_id)
  on conflict (user_id) do nothing;
  select w.balance into v_balance from public.hoviyat_star_wallets w
   where w.user_id = p_user_id for update;

  select * into v_existing from public.hoviyat_star_ledger l
   where l.operation_id = p_operation_id;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.entry_type <> 'admin_grant' then
      raise exception 'کلید تکراری عملیات با درخواست دیگری استفاده شده است';
    end if;
    return jsonb_build_object('stars_balance',v_existing.balance_after,'duplicate',true);
  end if;

  update public.hoviyat_star_wallets
     set balance = balance + p_amount, updated_at = now()
   where user_id = p_user_id
   returning balance into v_balance;

  insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
  values(p_operation_id,p_user_id,p_amount,v_balance,'admin_grant',v_admin,v_reason);

  insert into public.notifications(user_id,actor_id,type,metadata)
  values(p_user_id,v_admin,'admin_stars_grant',
    jsonb_build_object('amount',p_amount,'balance_after',v_balance,'reason',v_reason,'brand','HOVIYAT'));

  insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
  values(v_admin,'economy_grant_stars','user',p_user_id,
    jsonb_build_object('amount',p_amount,'balance_after',v_balance,'reason',v_reason));

  return jsonb_build_object('stars_balance',v_balance,'duplicate',false);
end;
$$;

create or replace function public.admin_grant_premium(
  p_user_id uuid,
  p_days integer,
  p_plan text,
  p_reason text,
  p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_admin uuid := (select auth.uid());
  v_previous timestamptz;
  v_until timestamptz;
  v_existing public.hoviyat_entitlement_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_plan text := left(btrim(coalesce(p_plan,'premium')),40);
begin
  if not private.hoviyat_is_billing_admin() then
    raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
  end if;
  if p_user_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;
  if p_days is null or p_days < 1 or p_days > 3650 then
    raise exception 'مدت پرمیوم باید بین ۱ تا ۳۶۵۰ روز باشد';
  end if;
  if v_plan not in ('premium','premium_plus') then raise exception 'نوع اشتراک نامعتبر است'; end if;
  if length(v_reason) < 3 then raise exception 'دلیل اعطای پرمیوم الزامی است'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'کاربر پیدا نشد';
  end if;

  insert into public.hoviyat_user_entitlements(user_id) values(p_user_id)
  on conflict (user_id) do nothing;
  select e.premium_until into v_previous from public.hoviyat_user_entitlements e
   where e.user_id = p_user_id for update;

  select * into v_existing from public.hoviyat_entitlement_events e
   where e.operation_id = p_operation_id;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.event_type <> 'premium_grant' then
      raise exception 'کلید تکراری عملیات با درخواست دیگری استفاده شده است';
    end if;
    return jsonb_build_object('premium_until',v_existing.new_expires_at,'duplicate',true);
  end if;

  v_until := greatest(coalesce(v_previous,now()),now()) + make_interval(days => p_days);
  update public.hoviyat_user_entitlements
     set premium_plan = v_plan, premium_until = v_until, updated_by = v_admin, updated_at = now()
   where user_id = p_user_id;

  insert into public.hoviyat_entitlement_events(operation_id,user_id,event_type,plan_key,duration_days,previous_expires_at,new_expires_at,actor_id,reason)
  values(p_operation_id,p_user_id,'premium_grant',v_plan,p_days,v_previous,v_until,v_admin,v_reason);

  insert into public.notifications(user_id,actor_id,type,metadata)
  values(p_user_id,v_admin,'admin_premium_grant',
    jsonb_build_object('plan',v_plan,'days',p_days,'premium_until',v_until,'reason',v_reason,'brand','HOVIYAT'));

  insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
  values(v_admin,'economy_grant_premium','user',p_user_id,
    jsonb_build_object('plan',v_plan,'days',p_days,'premium_until',v_until,'reason',v_reason));

  return jsonb_build_object('premium_until',v_until,'duplicate',false);
end;
$$;

create or replace function public.admin_revoke_premium(
  p_user_id uuid,
  p_reason text,
  p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_admin uuid := (select auth.uid());
  v_previous timestamptz;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_existing public.hoviyat_entitlement_events%rowtype;
begin
  if not private.hoviyat_is_billing_admin() then
    raise exception 'فقط مدیر اصلی یا مدیرکل هویت مجاز است';
  end if;
  if p_user_id is null or p_operation_id is null then raise exception 'درخواست ناقص است'; end if;
  if length(v_reason) < 3 then raise exception 'دلیل لغو پرمیوم الزامی است'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'کاربر پیدا نشد';
  end if;

  insert into public.hoviyat_user_entitlements(user_id) values(p_user_id)
  on conflict (user_id) do nothing;
  select e.premium_until into v_previous from public.hoviyat_user_entitlements e
   where e.user_id = p_user_id for update;

  select * into v_existing from public.hoviyat_entitlement_events e
   where e.operation_id = p_operation_id;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.event_type <> 'premium_revoke' then
      raise exception 'کلید تکراری عملیات با درخواست دیگری استفاده شده است';
    end if;
    return jsonb_build_object('premium_until',v_existing.new_expires_at,'duplicate',true);
  end if;

  update public.hoviyat_user_entitlements
     set premium_plan = null, premium_until = now(), updated_by = v_admin, updated_at = now()
   where user_id = p_user_id;

  insert into public.hoviyat_entitlement_events(operation_id,user_id,event_type,plan_key,duration_days,previous_expires_at,new_expires_at,actor_id,reason)
  values(p_operation_id,p_user_id,'premium_revoke',null,null,v_previous,now(),v_admin,v_reason);

  insert into public.notifications(user_id,actor_id,type,metadata)
  values(p_user_id,v_admin,'admin_premium_revoke',
    jsonb_build_object('reason',v_reason,'brand','HOVIYAT'));

  insert into public.admin_action_log(actor_id,action,target_type,target_id,details)
  values(v_admin,'economy_revoke_premium','user',p_user_id,jsonb_build_object('reason',v_reason));

  return jsonb_build_object('premium_until',now(),'duplicate',false);
end;
$$;

revoke all on function public.get_my_economy() from public, anon;
revoke all on function public.admin_get_economy_user(uuid) from public, anon;
revoke all on function public.admin_grant_stars(uuid,bigint,text,uuid) from public, anon;
revoke all on function public.admin_grant_premium(uuid,integer,text,text,uuid) from public, anon;
revoke all on function public.admin_revoke_premium(uuid,text,uuid) from public, anon;
grant execute on function public.get_my_economy() to authenticated;
grant execute on function public.admin_get_economy_user(uuid) to authenticated;
grant execute on function public.admin_grant_stars(uuid,bigint,text,uuid) to authenticated;
grant execute on function public.admin_grant_premium(uuid,integer,text,text,uuid) to authenticated;
grant execute on function public.admin_revoke_premium(uuid,text,uuid) to authenticated;

-- In-app notifications: honor per-user preferences for social/message events.
create or replace function private.hoviyat_notify_private_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_recipient uuid;
begin
  if new.deleted_at is not null then return new; end if;
  for v_recipient in
    select distinct u.member_id
      from public.chats c
      cross join lateral unnest(c.members) as u(member_id)
     where c.id = new.chat_id and u.member_id <> new.sender_id
  loop
    if private.hoviyat_notifications_allowed(v_recipient,'messages') then
      insert into public.notifications(user_id,actor_id,type,target_id,metadata)
      values(v_recipient,new.sender_id,'new_message',new.id,
        jsonb_build_object('chat_id',new.chat_id,'message_type',new.type));
    end if;
  end loop;
  return new;
end;
$$;

create or replace function private.hoviyat_notify_group_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_recipient uuid;
  v_group_name text;
begin
  if new.deleted_at is not null then return new; end if;
  select g.name into v_group_name from public.groups g where g.id = new.group_id;
  for v_recipient in
    select distinct candidates.member_id
      from (
        select unnest(g.members) as member_id
          from public.groups g where g.id = new.group_id
        union
        select g.owner_id
          from public.groups g where g.id = new.group_id
      ) candidates
     where candidates.member_id is not null and candidates.member_id <> new.sender_id
  loop
    if private.hoviyat_notifications_allowed(v_recipient,'messages') then
      insert into public.notifications(user_id,actor_id,type,target_id,metadata)
      values(v_recipient,new.sender_id,'group_message',new.id,
        jsonb_build_object('group_id',new.group_id,'group_name',v_group_name,'message_type',new.type));
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists hoviyat_private_message_notification on public.chat_messages;
create trigger hoviyat_private_message_notification
  after insert on public.chat_messages
  for each row execute function private.hoviyat_notify_private_message();

drop trigger if exists hoviyat_group_message_notification on public.group_messages;
create trigger hoviyat_group_message_notification
  after insert on public.group_messages
  for each row execute function private.hoviyat_notify_group_message();

-- Preserve existing story notification semantics while respecting notification settings.
create or replace function private.create_story_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  owner_uid uuid;
  actor_uid uuid;
  actor_name text;
begin
  select s.user_id into owner_uid from public.stories s where s.id = new.story_id;
  if owner_uid is null then return new; end if;

  if tg_table_name = 'story_reactions' then
    actor_uid := new.user_id;
  elsif tg_table_name = 'story_replies' then
    actor_uid := new.sender_id;
  else
    return new;
  end if;

  if owner_uid = actor_uid
     or not private.hoviyat_notifications_allowed(owner_uid,'stories') then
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
$$;

create or replace function private.story_view_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  owner_uid uuid;
  actor_name text;
begin
  select s.user_id into owner_uid from public.stories s where s.id = new.story_id;
  if owner_uid is null or owner_uid = new.user_id
     or not private.hoviyat_notifications_allowed(owner_uid,'stories') then
    return new;
  end if;
  select coalesce(p.display_name,p.username,'کاربر') into actor_name
    from public.profiles p where p.id = new.user_id;
  insert into public.notifications(user_id,actor_id,type,target_id,metadata)
  values(owner_uid,new.user_id,'story_view',new.story_id,jsonb_build_object('actor_name',actor_name));
  return new;
end;
$$;


-- Keep financial/audit history append-only even if an accidental write policy is added later.
create or replace function private.hoviyat_prevent_economy_history_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $hoviyat$
begin
  raise exception 'HOVIYAT economy audit history is append-only';
end;
$hoviyat$;

drop trigger if exists hoviyat_star_ledger_immutable on public.hoviyat_star_ledger;
create trigger hoviyat_star_ledger_immutable
  before update or delete on public.hoviyat_star_ledger
  for each row execute function private.hoviyat_prevent_economy_history_mutation();

drop trigger if exists hoviyat_entitlement_events_immutable on public.hoviyat_entitlement_events;
create trigger hoviyat_entitlement_events_immutable
  before update or delete on public.hoviyat_entitlement_events
  for each row execute function private.hoviyat_prevent_economy_history_mutation();

revoke all on function private.hoviyat_notifications_allowed(uuid,text) from public, anon, authenticated;
revoke all on function private.hoviyat_notify_private_message() from public, anon, authenticated;
revoke all on function private.hoviyat_notify_group_message() from public, anon, authenticated;
revoke all on function private.create_story_notification() from public, anon, authenticated;
revoke all on function private.story_view_notification() from public, anon, authenticated;
revoke all on function private.hoviyat_prevent_economy_history_mutation() from public, anon, authenticated;

comment on table public.hoviyat_star_wallets is
  'HOVIYAT Stars balance. Client roles are read-only; all mutations are admin RPCs.';
comment on table public.hoviyat_star_ledger is
  'Append-only audit ledger for Stars grants and future economy movements.';
comment on table public.hoviyat_user_entitlements is
  'Server-controlled paid entitlements such as HOVIYAT Premium.';
comment on table public.hoviyat_entitlement_events is
  'Immutable audit history for administrator-granted and revoked entitlements.';

commit;
