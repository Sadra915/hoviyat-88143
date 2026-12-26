-- HOVIYAT-native Star Gift and Premium Gift service messages, chat gift
-- notification preferences, real Boost listings, and send preflight checks.
-- Existing Web K messageAction renderers remain unchanged.

alter table public.chat_messages
  drop constraint if exists chat_messages_type_check;
alter table public.chat_messages
  add constraint chat_messages_type_check
  check (type = any (array['text','image','video','voice','sticker','document','service']::text[]));

alter table public.hoviyat_user_gifts
  add column if not exists message_id uuid references public.chat_messages(id) on delete set null;
alter table public.hoviyat_premium_orders
  add column if not exists message_id uuid references public.chat_messages(id) on delete set null;

create index if not exists idx_hoviyat_user_gifts_message_id
  on public.hoviyat_user_gifts(message_id) where message_id is not null;
create index if not exists idx_hoviyat_premium_orders_message_id
  on public.hoviyat_premium_orders(message_id) where message_id is not null;

create table if not exists public.hoviyat_chat_gift_preferences (
  chat_id text not null references public.chats(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  notifications_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key(chat_id,user_id)
);
alter table public.hoviyat_chat_gift_preferences enable row level security;
revoke all on public.hoviyat_chat_gift_preferences from public,anon,authenticated;
grant select,insert,update,delete on public.hoviyat_chat_gift_preferences to service_role;

create or replace function private.hoviyat_assert_gift_delivery_allowed(
  p_sender_id uuid,
  p_recipient_id uuid
)
returns void
language plpgsql
security definer
set search_path to 'public','private','pg_catalog'
as $function$
declare
  v_permission text;
begin
  if p_sender_id is null or p_recipient_id is null or p_sender_id=p_recipient_id then
    raise exception 'INVALID_GIFT_RECIPIENT' using errcode='22023';
  end if;
  if not exists(select 1 from public.profiles p where p.id=p_sender_id)
     or not exists(select 1 from public.profiles p where p.id=p_recipient_id) then
    raise exception 'GIFT_USER_NOT_FOUND' using errcode='P0002';
  end if;
  if not private.user_action_allowed(p_sender_id,'send_messages') then
    raise exception 'GIFT_SENDING_RESTRICTED' using errcode='42501';
  end if;
  if exists(
    select 1 from public.blocked_users b
    where (b.blocker_id=p_sender_id and b.blocked_id=p_recipient_id)
       or (b.blocker_id=p_recipient_id and b.blocked_id=p_sender_id)
  ) then
    raise exception 'GIFT_RECIPIENT_BLOCKED' using errcode='42501';
  end if;
  select coalesce(pp.message_permission,'everyone') into v_permission
  from public.hoviyat_privacy_preferences pp
  where pp.uid=p_recipient_id;
  v_permission:=coalesce(v_permission,'everyone');
  if v_permission='nobody' then
    raise exception 'GIFT_RECIPIENT_MESSAGES_DISABLED' using errcode='42501';
  end if;
  if v_permission='contacts' and not exists(
    select 1 from public.hoviyat_contacts hc
    where hc.owner_id=p_recipient_id and hc.contact_id=p_sender_id
  ) then
    raise exception 'GIFT_RECIPIENT_CONTACTS_ONLY' using errcode='42501';
  end if;
end;
$function$;

revoke all on function private.hoviyat_assert_gift_delivery_allowed(uuid,uuid) from public,anon,authenticated;

create or replace function private.hoviyat_create_gift_service_message(
  p_sender_id uuid,
  p_recipient_id uuid,
  p_action jsonb,
  p_summary text
)
returns uuid
language plpgsql
security definer
set search_path to 'public','private','auth','pg_catalog','extensions'
as $function$
declare
  v_chat_id text;
  v_message_id uuid;
  v_lock_key text;
  v_members uuid[];
  v_payload text;
begin
  perform private.hoviyat_assert_gift_delivery_allowed(p_sender_id,p_recipient_id);

  v_lock_key:=least(p_sender_id::text,p_recipient_id::text)||':'||greatest(p_sender_id::text,p_recipient_id::text);
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));

  select c.id into v_chat_id
  from public.chats c
  where c.members @> array[p_sender_id,p_recipient_id]::uuid[]
    and cardinality(c.members)=2
  order by c.created_at
  limit 1
  for update;

  if v_chat_id is null then
    v_chat_id:=gen_random_uuid()::text;
    v_members:=array[
      case when p_sender_id::text<p_recipient_id::text then p_sender_id else p_recipient_id end,
      case when p_sender_id::text<p_recipient_id::text then p_recipient_id else p_sender_id end
    ];
    insert into public.chats(id,members,member_info,last_message,last_message_at,unread_counts,last_read)
    values(v_chat_id,v_members,'{}'::jsonb,'',now(),'{}'::jsonb,'{}'::jsonb);
  end if;

  v_payload:=jsonb_build_object('action',p_action)::text;
  insert into public.chat_messages(
    chat_id,sender_id,type,body,body_enc,media_url,duration,waveform,reactions,created_at,reply_to
  )
  values(
    v_chat_id,p_sender_id,'service',null,
    extensions.pgp_sym_encrypt(v_payload,public._msg_key()),
    null,null,'[]'::jsonb,'{}'::jsonb,now(),null
  )
  returning id into v_message_id;

  perform set_config('app.hoviyat_server_write','1',true);
  update public.chats
  set last_message=left(coalesce(p_summary,'🎁 هدیه هویت'),120),
      last_message_at=now(),
      last_sender_id=p_sender_id,
      unread_counts=public._jsonb_increment(coalesce(unread_counts,'{}'::jsonb),p_recipient_id::text)
  where id=v_chat_id;
  perform set_config('app.hoviyat_server_write','',true);

  return v_message_id;
exception when others then
  perform set_config('app.hoviyat_server_write','',true);
  raise;
end;
$function$;

revoke all on function private.hoviyat_create_gift_service_message(uuid,uuid,jsonb,text) from public,anon,authenticated;

create or replace function public.send_hoviyat_gift(
  p_recipient_id uuid,
  p_gift_key text,
  p_note text,
  p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to 'public','private','auth','pg_catalog'
as $function$
declare
  v_sender uuid:=auth.uid();
  v_gift public.hoviyat_gift_catalog%rowtype;
  v_existing public.hoviyat_user_gifts%rowtype;
  v_balance bigint;
  v_gift_id uuid;
  v_message_id uuid;
  v_chat_id text;
  v_note text:=left(btrim(coalesce(p_note,'')),240);
  v_action jsonb;
  v_gift_payload jsonb;
begin
  if v_sender is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_operation_id is null then raise exception 'INVALID_OPERATION_ID' using errcode='22023'; end if;

  select * into v_existing from public.hoviyat_user_gifts where operation_id=p_operation_id;
  if found then
    if v_existing.sender_id<>v_sender or v_existing.recipient_id<>p_recipient_id or v_existing.gift_key<>p_gift_key then
      raise exception 'DUPLICATE_OPERATION_MISMATCH' using errcode='23505';
    end if;
    select balance into v_balance from public.hoviyat_star_wallets where user_id=v_sender;
    return jsonb_build_object(
      'gift_id',v_existing.id,'message_id',v_existing.message_id,
      'stars_balance',coalesce(v_balance,0),'duplicate',true
    );
  end if;

  perform private.hoviyat_assert_gift_delivery_allowed(v_sender,p_recipient_id);
  select * into v_gift from public.hoviyat_gift_catalog
  where gift_key=p_gift_key and active=true
  for share;
  if not found then raise exception 'GIFT_NOT_AVAILABLE' using errcode='P0002'; end if;

  insert into public.hoviyat_star_wallets(user_id,balance)
  values(v_sender,0)
  on conflict(user_id) do nothing;
  select balance into v_balance from public.hoviyat_star_wallets
  where user_id=v_sender
  for update;
  if coalesce(v_balance,0)<v_gift.price_stars then
    raise exception 'INSUFFICIENT_STARS' using errcode='P0001';
  end if;

  update public.hoviyat_star_wallets
  set balance=balance-v_gift.price_stars,updated_at=now()
  where user_id=v_sender
  returning balance into v_balance;

  if v_gift.price_stars>0 then
    insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
    values(p_operation_id,v_sender,v_gift.price_stars,v_balance,'gift_purchase',v_sender,'ارسال هدیه: '||v_gift.title);
    insert into public.hoviyat_platform_revenue(operation_id,product_type,user_id,target_id,gross_stars,platform_share,creator_share)
    values(p_operation_id,'gift_purchase',v_sender,p_recipient_id,v_gift.price_stars,v_gift.price_stars,0);
  end if;

  v_gift_payload:=jsonb_build_object(
    '_','starGift',
    'pFlags',jsonb_build_object('require_premium',case when v_gift.premium_only then true else null end),
    'id',(1000000000+abs(hashtextextended(v_gift.gift_key,0)%4000000000)),
    'sticker',jsonb_build_object('_','documentEmpty','id',0),
    'stars',v_gift.price_stars::text,
    'availability_remains',null,
    'availability_total',null,
    'convert_stars',floor(v_gift.price_stars*0.8)::bigint::text,
    'title',v_gift.title,
    'hoviyat_gift_key',v_gift.gift_key,
    'hoviyat_emoji',v_gift.emoji,
    'hoviyat_asset_path',v_gift.asset_path,
    'hoviyat_animation_path',v_gift.animation_path,
    'hoviyat_background_path',v_gift.background_path,
    'hoviyat_rarity',coalesce(v_gift.rarity,'common'),
    'hoviyat_animation_asset',case when v_gift.rarity='epic' then 'Gift12' when v_gift.rarity='rare' then 'Gift6' else 'Gift3' end
  );
  v_action:=jsonb_build_object(
    '_','messageActionStarGift',
    'pFlags','{}'::jsonb,
    'gift',v_gift_payload
  );
  if v_note<>'' then
    v_action:=v_action||jsonb_build_object('message',jsonb_build_object('_','textWithEntities','text',v_note,'entities','[]'::jsonb));
  end if;

  insert into public.hoviyat_user_gifts(operation_id,gift_key,sender_id,recipient_id,note,source,stars_spent)
  values(p_operation_id,p_gift_key,v_sender,p_recipient_id,v_note,'user_purchase',v_gift.price_stars)
  returning id into v_gift_id;

  v_message_id:=private.hoviyat_create_gift_service_message(
    v_sender,p_recipient_id,v_action,'🎁 '||v_gift.title
  );
  update public.hoviyat_user_gifts set message_id=v_message_id where id=v_gift_id;
  select m.chat_id into v_chat_id from public.chat_messages m where m.id=v_message_id;

  if private.hoviyat_notifications_allowed(p_recipient_id,'economy')
     and coalesce((
       select pref.notifications_enabled
       from public.hoviyat_chat_gift_preferences pref
       where pref.chat_id=v_chat_id and pref.user_id=p_recipient_id
     ),true) then
    insert into public.notifications(user_id,actor_id,type,target_id,metadata)
    values(p_recipient_id,v_sender,'gift_received',v_gift_id,
      jsonb_build_object('gift_key',p_gift_key,'title',v_gift.title,'emoji',v_gift.emoji,
        'note',v_note,'message_id',v_message_id,'chat_id',v_chat_id,'brand','HOVIYAT'));
  end if;

  return jsonb_build_object(
    'gift_id',v_gift_id,'message_id',v_message_id,
    'stars_balance',v_balance,'duplicate',false
  );
end;
$function$;

create or replace function public.gift_hoviyat_premium(
  p_recipient_id uuid,
  p_plan_key text,
  p_note text,
  p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to 'public','private','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_plan public.hoviyat_premium_catalog%rowtype;
  v_order public.hoviyat_premium_orders%rowtype;
  v_balance bigint;
  v_previous timestamptz;
  v_until timestamptz;
  v_note text:=left(btrim(coalesce(p_note,'')),240);
  v_message_id uuid;
  v_chat_id text;
  v_action jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_recipient_id is null or p_recipient_id=v_uid or p_operation_id is null then
    raise exception 'INVALID_PREMIUM_GIFT' using errcode='22023';
  end if;
  if length(v_note)=0 then raise exception 'PREMIUM_GIFT_NOTE_REQUIRED' using errcode='22023'; end if;

  select * into v_order from public.hoviyat_premium_orders where operation_id=p_operation_id;
  if found then
    if v_order.purchaser_id<>v_uid or v_order.recipient_id<>p_recipient_id or v_order.order_type<>'gift' then
      raise exception 'DUPLICATE_OPERATION_MISMATCH' using errcode='23505';
    end if;
    select balance into v_balance from public.hoviyat_star_wallets where user_id=v_uid;
    return jsonb_build_object(
      'duplicate',true,'stars_balance',coalesce(v_balance,0),
      'premium_until',v_order.new_expires_at,'plan_key',v_order.plan_key,
      'message_id',v_order.message_id
    );
  end if;

  perform private.hoviyat_assert_gift_delivery_allowed(v_uid,p_recipient_id);
  select * into v_plan from public.hoviyat_premium_catalog
  where plan_key=p_plan_key and active=true
  for share;
  if not found then raise exception 'PREMIUM_PLAN_UNAVAILABLE' using errcode='P0002'; end if;

  insert into public.hoviyat_star_wallets(user_id,balance)
  values(v_uid,0)
  on conflict(user_id) do nothing;
  select balance into v_balance from public.hoviyat_star_wallets
  where user_id=v_uid
  for update;
  if coalesce(v_balance,0)<v_plan.price_stars then
    raise exception 'INSUFFICIENT_STARS' using errcode='P0001';
  end if;

  insert into public.hoviyat_user_entitlements(user_id)
  values(p_recipient_id)
  on conflict(user_id) do nothing;
  select premium_until into v_previous
  from public.hoviyat_user_entitlements
  where user_id=p_recipient_id
  for update;
  v_until:=greatest(coalesce(v_previous,now()),now())+make_interval(days=>v_plan.duration_days);

  update public.hoviyat_star_wallets
  set balance=balance-v_plan.price_stars,updated_at=now()
  where user_id=v_uid
  returning balance into v_balance;
  update public.hoviyat_user_entitlements
  set premium_plan=v_plan.plan_key,premium_until=v_until,updated_by=v_uid,updated_at=now()
  where user_id=p_recipient_id;

  insert into public.hoviyat_star_ledger(operation_id,user_id,amount,balance_after,entry_type,actor_id,reason)
  values(gen_random_uuid(),v_uid,v_plan.price_stars,v_balance,'premium_gift_purchase',v_uid,'هدیه '||v_plan.title);

  v_action:=jsonb_build_object(
    '_','messageActionGiftPremium',
    'currency','XTR',
    'amount',v_plan.price_stars::text,
    'days',v_plan.duration_days,
    'message',jsonb_build_object('_','textWithEntities','text',v_note,'entities','[]'::jsonb)
  );
  v_message_id:=private.hoviyat_create_gift_service_message(
    v_uid,p_recipient_id,v_action,'⭐ هدیه پرمیوم هویت'
  );

  insert into public.hoviyat_premium_orders(
    operation_id,purchaser_id,recipient_id,plan_key,order_type,duration_days,
    stars_spent,previous_expires_at,new_expires_at,message_id
  )
  values(
    p_operation_id,v_uid,p_recipient_id,v_plan.plan_key,'gift',v_plan.duration_days,
    v_plan.price_stars,v_previous,v_until,v_message_id
  )
  returning * into v_order;

  insert into public.hoviyat_entitlement_events(
    operation_id,user_id,event_type,plan_key,duration_days,
    previous_expires_at,new_expires_at,actor_id,reason
  )
  values(
    p_operation_id,p_recipient_id,'premium_gift',v_plan.plan_key,v_plan.duration_days,
    v_previous,v_until,v_uid,v_note
  );

  select m.chat_id into v_chat_id from public.chat_messages m where m.id=v_message_id;
  if private.hoviyat_notifications_allowed(p_recipient_id,'economy')
     and coalesce((
       select pref.notifications_enabled
       from public.hoviyat_chat_gift_preferences pref
       where pref.chat_id=v_chat_id and pref.user_id=p_recipient_id
     ),true) then
    insert into public.notifications(user_id,actor_id,type,target_id,metadata)
    values(p_recipient_id,v_uid,'premium_gift_received',v_order.id,
      jsonb_build_object('plan',v_plan.plan_key,'days',v_plan.duration_days,
        'premium_until',v_until,'note',v_note,'message_id',v_message_id,
        'chat_id',v_chat_id,'brand','HOVIYAT'));
  end if;

  return jsonb_build_object(
    'duplicate',false,'stars_balance',v_balance,'premium_until',v_until,
    'plan_key',v_plan.plan_key,'stars_spent',v_plan.price_stars,
    'message_id',v_message_id
  );
end;
$function$;

create or replace function public.check_hoviyat_gift_send_allowed(
  p_recipient_id uuid,
  p_gift_key text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public','private','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_gift public.hoviyat_gift_catalog%rowtype;
  v_balance bigint;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_recipient_id is null or p_recipient_id=v_uid then
    return jsonb_build_object('can_send',false,'reason','INVALID_GIFT_RECIPIENT');
  end if;
  select * into v_gift from public.hoviyat_gift_catalog
  where gift_key=p_gift_key and active=true;
  if not found then
    return jsonb_build_object('can_send',false,'reason','GIFT_NOT_AVAILABLE');
  end if;
  select coalesce(w.balance,0) into v_balance
  from public.hoviyat_star_wallets w where w.user_id=v_uid;
  v_balance:=coalesce(v_balance,0);
  begin
    perform private.hoviyat_assert_gift_delivery_allowed(v_uid,p_recipient_id);
  exception when others then
    return jsonb_build_object(
      'can_send',false,'reason',sqlerrm,
      'price_stars',v_gift.price_stars,'stars_balance',v_balance
    );
  end;
  return jsonb_build_object(
    'can_send',v_balance>=v_gift.price_stars,
    'reason',case when v_balance>=v_gift.price_stars then null else 'INSUFFICIENT_STARS' end,
    'price_stars',v_gift.price_stars,'stars_balance',v_balance,
    'gift_key',v_gift.gift_key,'recipient_id',p_recipient_id
  );
end;
$function$;

create or replace function public.get_hoviyat_chat_gift_notifications(p_peer_id bigint)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_other uuid;
  v_chat_id text;
  v_enabled boolean;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_peer_id is null or p_peer_id<=0 then raise exception 'INVALID_GIFT_CHAT' using errcode='22023'; end if;
  select m.entity_uuid into v_other from public.hoviyat_peer_identity_map m
  where m.entity_type='user' and m.peer_id=p_peer_id;
  if v_other is null or v_other=v_uid then raise exception 'GIFT_CHAT_NOT_FOUND' using errcode='P0002'; end if;
  select c.id into v_chat_id from public.chats c
  where c.members @> array[v_uid,v_other]::uuid[] and cardinality(c.members)=2
  limit 1;
  if v_chat_id is null then return true; end if;
  select pref.notifications_enabled into v_enabled
  from public.hoviyat_chat_gift_preferences pref
  where pref.chat_id=v_chat_id and pref.user_id=v_uid;
  return coalesce(v_enabled,true);
end;
$function$;

create or replace function public.set_hoviyat_chat_gift_notifications(
  p_peer_id bigint,
  p_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_other uuid;
  v_chat_id text;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_peer_id is null or p_peer_id<=0 then raise exception 'INVALID_GIFT_CHAT' using errcode='22023'; end if;
  if p_enabled is null then raise exception 'INVALID_GIFT_NOTIFICATION_SETTING' using errcode='22023'; end if;
  select m.entity_uuid into v_other from public.hoviyat_peer_identity_map m
  where m.entity_type='user' and m.peer_id=p_peer_id;
  if v_other is null or v_other=v_uid then raise exception 'GIFT_CHAT_NOT_FOUND' using errcode='P0002'; end if;
  select c.id into v_chat_id from public.chats c
  where c.members @> array[v_uid,v_other]::uuid[] and cardinality(c.members)=2
  limit 1;
  if v_chat_id is null then raise exception 'GIFT_CHAT_NOT_FOUND' using errcode='P0002'; end if;
  insert into public.hoviyat_chat_gift_preferences(chat_id,user_id,notifications_enabled,updated_at)
  values(v_chat_id,v_uid,p_enabled,now())
  on conflict(chat_id,user_id) do update
    set notifications_enabled=excluded.notifications_enabled,updated_at=now();
  return p_enabled;
end;
$function$;

create or replace function public.get_hoviyat_target_boosts(
  p_target_type text,
  p_target_id uuid,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_visible boolean;
  v_count bigint;
  v_boosts jsonb;
  v_users jsonb;
  v_limit integer:=greatest(1,least(coalesce(p_limit,50),100));
  v_offset integer:=greatest(0,coalesce(p_offset,0));
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  if p_target_type not in ('group','channel') or p_target_id is null then
    raise exception 'INVALID_BOOST_TARGET' using errcode='22023';
  end if;
  if p_target_type='group' then
    select exists(select 1 from public.groups g where g.id=p_target_id
      and (g.is_public or v_uid=g.owner_id or v_uid=any(g.members))) into v_visible;
  else
    select exists(select 1 from public.channels c where c.id=p_target_id
      and (c.is_public or v_uid=c.owner_id or v_uid=any(c.subscribers))) into v_visible;
  end if;
  if not v_visible then raise exception 'BOOST_TARGET_ACCESS_DENIED' using errcode='42501'; end if;

  select count(*) into v_count from public.hoviyat_boosts b
  where b.target_type=p_target_type and b.target_id=p_target_id
    and b.starts_at<=now() and b.expires_at>now();

  with page as (
    select b.id,b.plan_key,b.purchaser_id,b.stars_spent,b.starts_at,b.expires_at,
      m.peer_id,p.username,p.display_name,p.photo_url,
      row_number() over(order by b.created_at desc,b.id) as slot
    from public.hoviyat_boosts b
    join public.hoviyat_peer_identity_map m
      on m.entity_type='user' and m.entity_uuid=b.purchaser_id
    join public.profiles p on p.id=b.purchaser_id
    where b.target_type=p_target_type and b.target_id=p_target_id
      and b.starts_at<=now() and b.expires_at>now()
    order by b.created_at desc,b.id
    limit v_limit offset v_offset
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      '_','boost','user_id',jsonb_build_object('_','peerUser','user_id',peer_id),
      'date',extract(epoch from starts_at)::bigint,
      'expires',extract(epoch from expires_at)::bigint,
      'slot',slot,'plan_key',plan_key,'stars_spent',stars_spent
    ) order by slot),'[]'::jsonb),
    coalesce(jsonb_agg(distinct jsonb_build_object(
      '_','user','id',peer_id,'pFlags','{}'::jsonb,
      'first_name',coalesce(display_name,username,''),
      'last_name','','username',username,
      'photo',jsonb_build_object('_','userProfilePhotoEmpty'),
      'status',jsonb_build_object('_','userStatusEmpty')
    )),'[]'::jsonb)
  into v_boosts,v_users
  from page;

  return jsonb_build_object(
    'count',v_count,'boosts',v_boosts,'users',v_users,'chats','[]'::jsonb,
    'next_offset',case when v_offset+v_limit<v_count then (v_offset+v_limit)::text else '' end
  );
end;
$function$;

create or replace function public.get_hoviyat_my_boosts()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public','auth','pg_catalog'
as $function$
declare
  v_uid uuid:=auth.uid();
  v_my jsonb;
  v_chats jsonb;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='42501'; end if;
  with mine as (
    select b.*,m.peer_id,
      case when b.target_type='group' then g.name else c.name end as target_name,
      case when b.target_type='group' then g.photo_url else c.photo_url end as target_photo,
      row_number() over(order by b.created_at desc,b.id) as slot
    from public.hoviyat_boosts b
    left join public.hoviyat_peer_identity_map m
      on m.entity_type=b.target_type and m.entity_uuid=b.target_id
    left join public.groups g on b.target_type='group' and g.id=b.target_id
    left join public.channels c on b.target_type='channel' and c.id=b.target_id
    where b.purchaser_id=v_uid and b.starts_at<=now() and b.expires_at>now()
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      '_','myBoost','slot',slot,'date',extract(epoch from starts_at)::bigint,
      'expires',extract(epoch from expires_at)::bigint,
      'peer_id',peer_id,'target_type',target_type,'plan_key',plan_key
    ) order by slot),'[]'::jsonb),
    coalesce(jsonb_agg(distinct case
      when target_type='group' then jsonb_build_object(
        '_','chat','id',abs(peer_id),'title',coalesce(target_name,'گروه'),
        'photo',jsonb_build_object('_','chatPhotoEmpty'),'pFlags',jsonb_build_object('creator',false)
      )
      when target_type='channel' then jsonb_build_object(
        '_','channel','id',abs(peer_id),'title',coalesce(target_name,'کانال'),
        'photo',jsonb_build_object('_','chatPhotoEmpty'),'pFlags',jsonb_build_object('broadcast',true)
      )
      else null end
    ) filter(where peer_id is not null),'[]'::jsonb)
  into v_my,v_chats
  from mine;
  return jsonb_build_object('my_boosts',v_my,'chats',v_chats,'users','[]'::jsonb);
end;
$function$;

revoke all on function public.check_hoviyat_gift_send_allowed(uuid,text) from public,anon;
revoke all on function public.get_hoviyat_chat_gift_notifications(bigint) from public,anon;
revoke all on function public.set_hoviyat_chat_gift_notifications(bigint,boolean) from public,anon;
revoke all on function public.get_hoviyat_target_boosts(text,uuid,integer,integer) from public,anon;
revoke all on function public.get_hoviyat_my_boosts() from public,anon;
grant execute on function public.check_hoviyat_gift_send_allowed(uuid,text) to authenticated;
grant execute on function public.get_hoviyat_chat_gift_notifications(bigint) to authenticated;
grant execute on function public.set_hoviyat_chat_gift_notifications(bigint,boolean) to authenticated;
grant execute on function public.get_hoviyat_target_boosts(text,uuid,integer,integer) to authenticated;
grant execute on function public.get_hoviyat_my_boosts() to authenticated;
grant execute on function public.send_hoviyat_gift(uuid,text,text,uuid) to authenticated;
grant execute on function public.gift_hoviyat_premium(uuid,text,text,uuid) to authenticated;
