-- Fix the append-only gift ledger contract: write the message_id in the first
-- INSERT instead of attempting a later UPDATE. Also omit absent Telegram TL
-- optional fields from the native StarGift payload.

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
    'pFlags',case when v_gift.premium_only then jsonb_build_object('require_premium',true) else '{}'::jsonb end,
    'id',(1000000000+abs(hashtextextended(v_gift.gift_key,0)%4000000000)),
    'sticker',jsonb_build_object('_','documentEmpty','id',0),
    'stars',v_gift.price_stars::text,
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

  -- The gift ledger is append-only. Create the service message first and
  -- attach its id in the initial INSERT; never UPDATE a committed gift row.
  v_message_id:=private.hoviyat_create_gift_service_message(
    v_sender,p_recipient_id,v_action,'🎁 '||v_gift.title
  );

  insert into public.hoviyat_user_gifts(
    operation_id,gift_key,sender_id,recipient_id,note,source,stars_spent,message_id
  )
  values(
    p_operation_id,p_gift_key,v_sender,p_recipient_id,v_note,
    'user_purchase',v_gift.price_stars,v_message_id
  )
  returning id into v_gift_id;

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


revoke all on function public.send_hoviyat_gift(uuid,text,text,uuid) from public,anon;
grant execute on function public.send_hoviyat_gift(uuid,text,text,uuid) to authenticated;
