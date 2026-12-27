-- Enforce group/channel settings at the send and reaction RPC boundaries.
create or replace function public.send_group_message(
  p_group_id uuid,p_type text,p_body text default null,p_media_url text default null,
  p_duration numeric default null,p_waveform jsonb default '[]'::jsonb,p_reply_to uuid default null
) returns public.group_messages
language plpgsql
security definer
set search_path='public','pg_catalog'
as $$
declare
  v_uid uuid:=auth.uid();
  v_group public.groups;
  v_mod public.group_member_moderation;
  v_sender_name text;
  v_msg public.group_messages;
  v_preview text;
  v_counts jsonb;
  v_last_sent timestamptz;
  v_recent int;
  v_group_recent int;
  v_member uuid;
  v_is_admin boolean;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.user_action_allowed(v_uid,'send_messages') then raise exception 'ارسال پیام برای این حساب محدود شده است'; end if;
  select * into v_group from public.groups where id=p_group_id for update;
  if not found then raise exception 'گروه پیدا نشد'; end if;
  if v_group.is_blocked then raise exception 'این گروه امکان ارسال پیام ندارد'; end if;
  if not (v_uid=any(coalesce(v_group.members,'{}'::uuid[]))) then raise exception 'عضو این گروه نیستید'; end if;
  -- The canonical owner is an administrator even when legacy admins arrays omit owner_id.
  v_is_admin := v_uid=v_group.owner_id or v_uid=any(coalesce(v_group.admins,'{}'::uuid[]));

  if not v_is_admin then
    if not coalesce((v_group.permissions->>'send_messages')::boolean,true) then raise exception 'ارسال پیام در این گروه توسط ادمین محدود شده است'; end if;
    select * into v_mod from public.group_member_moderation where group_id=p_group_id and user_id=v_uid;
    if v_mod.banned_until is not null and v_mod.banned_until>now() then raise exception 'دسترسی شما به این گروه مسدود شده است'; end if;
    if v_mod.muted_until is not null and v_mod.muted_until>now() then raise exception 'ارسال پیام برای شما موقتاً بی‌صدا شده است'; end if;
    if v_mod.restricted_until is not null and v_mod.restricted_until>now()
       and not coalesce((v_mod.permissions->>'send_messages')::boolean,false) then
      raise exception 'ارسال پیام برای شما محدود شده است';
    end if;
    if v_group.anti_spam_enabled then
      select count(*) into v_group_recent from public.group_messages
      where group_id=p_group_id and sender_id=v_uid and created_at>now()-interval '10 seconds';
      if v_group_recent>=5 then raise exception 'فیلتر ضداسپم فعال است؛ کمی بعد دوباره پیام بفرستید'; end if;
    end if;
  end if;

  if p_type not in ('text','sticker','image','video','voice','document') then raise exception 'نوع پیام نامعتبر است'; end if;
  if p_type='text' and (p_body is null or char_length(p_body)>4000) then raise exception 'پیام نامعتبر یا بیش از حد طولانی است'; end if;
  if p_type in ('image','video','voice','document') then
    if not private.user_action_allowed(v_uid,'send_media') then raise exception 'ارسال رسانه برای این حساب محدود شده است'; end if;
    if not private.hoviyat_storage_media_owned('group-media',p_group_id::text,p_media_url,v_uid) then
      raise exception 'فایل رسانه در Storage وجود ندارد یا متعلق به فرستنده نیست' using errcode='42501';
    end if;
    if not v_is_admin and not coalesce((v_group.permissions->>'media')::boolean,true) then raise exception 'ارسال رسانه در این گروه توسط ادمین محدود شده است'; end if;
  end if;
  if p_type='sticker' and p_media_url is not null
     and not private.hoviyat_storage_media_owned('group-media',p_group_id::text,p_media_url,v_uid) then
    raise exception 'فایل استیکر در Storage وجود ندارد یا متعلق به فرستنده نیست' using errcode='42501';
  end if;
  if p_type='voice' and not private.user_action_allowed(v_uid,'send_voice') then raise exception 'ارسال پیام صوتی برای این حساب محدود شده است'; end if;
  if p_type='sticker' and not v_is_admin and not coalesce((v_group.permissions->>'stickers_gifs')::boolean,true) then raise exception 'ارسال استیکر در این گروه محدود شده است'; end if;
  if p_type='text' and not v_is_admin and not coalesce((v_group.permissions->>'links')::boolean,true)
     and p_body ~* '(https?://|www\.)' then raise exception 'ارسال لینک در این گروه محدود شده است'; end if;
  if p_reply_to is not null and not exists(select 1 from public.group_messages m where m.id=p_reply_to and m.group_id=p_group_id) then
    raise exception 'پیام مرجع متعلق به این گروه نیست';
  end if;
  if not v_is_admin and coalesce(v_group.slow_mode_seconds,0)>0 then
    select max(created_at) into v_last_sent from public.group_messages where group_id=p_group_id and sender_id=v_uid;
    if v_last_sent is not null and v_last_sent+make_interval(secs=>v_group.slow_mode_seconds)>now() then
      raise exception 'حالت آهسته فعال است؛ کمی بعد دوباره پیام بفرستید';
    end if;
  end if;
  select count(*) into v_recent from public._rate_events where uid=v_uid and kind='send_group_message' and created_at>now()-interval '10 seconds';
  if v_recent>=20 then raise exception 'خیلی سریع پیام می‌فرستید، چند ثانیه صبر کنید'; end if;
  insert into public._rate_events(uid,kind) values(v_uid,'send_group_message');

  select display_name into v_sender_name from public.profiles where id=v_uid;
  v_sender_name:=coalesce(v_sender_name,'کاربر');
  insert into public.group_messages(group_id,sender_id,sender_name,type,body,media_url,duration,waveform,reply_to)
  values(p_group_id,v_uid,v_sender_name,p_type,p_body,p_media_url,p_duration,coalesce(p_waveform,'[]'),p_reply_to)
  returning * into v_msg;
  v_preview:=case p_type when 'image' then v_sender_name||': 📷 عکس'
    when 'video' then v_sender_name||': 🎬 ویدیو' when 'voice' then v_sender_name||': 🎙 پیام صوتی'
    when 'document' then v_sender_name||': 📎 فایل' when 'sticker' then v_sender_name||': 🧩 استیکر'
    else v_sender_name||': '||left(coalesce(p_body,''),60) end;
  v_counts:=coalesce(v_group.unread_counts,'{}'::jsonb);
  foreach v_member in array coalesce(v_group.members,'{}'::uuid[]) loop
    if v_member<>v_uid then v_counts:=public._jsonb_increment(v_counts,v_member::text); end if;
  end loop;
  update public.groups set last_message=v_preview,last_message_at=now(),last_sender_id=v_uid,unread_counts=v_counts where id=p_group_id;
  return v_msg;
end;
$$;

create or replace function public.post_channel_message(
  p_channel_id uuid,p_type text,p_body text default null,p_media_url text default null
) returns public.channel_posts
language plpgsql
security definer
set search_path='public','pg_catalog'
as $$
declare
  v_uid uuid:=auth.uid();
  v_channel public.channels;
  v_post public.channel_posts;
  v_preview text;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.user_action_allowed(v_uid,'send_messages') then raise exception 'ارسال پست برای این حساب محدود شده است'; end if;
  select * into v_channel from public.channels where id=p_channel_id;
  if not found then raise exception 'CHANNEL_NOT_FOUND'; end if;
  if not private.hoviyat_can_manage_chat('channel',p_channel_id,v_uid,'post_messages') then
    raise exception 'فقط مدیر دارای مجوز انتشار می‌تواند پست بگذارد' using errcode='42501';
  end if;
  if p_type in ('image','video','document') and not private.user_action_allowed(v_uid,'send_media') then
    raise exception 'ارسال رسانه برای این حساب محدود شده است';
  end if;
  if p_type not in ('text','image','video','document') then raise exception 'نوع پست نامعتبر است'; end if;
  if p_type='text' and (p_body is null or char_length(p_body)>4000) then raise exception 'متن پست نامعتبر یا بیش از حد طولانی است'; end if;
  if p_type in ('image','video','document')
     and not private.hoviyat_storage_media_owned('channel-media',p_channel_id::text,p_media_url,v_uid) then
    raise exception 'فایل رسانه در Storage وجود ندارد یا متعلق به فرستنده نیست' using errcode='42501';
  end if;
  insert into public.channel_posts(channel_id,sender_id,type,body,media_url)
  values(p_channel_id,v_uid,p_type,p_body,p_media_url) returning * into v_post;
  v_preview:=case p_type when 'image' then '📷 عکس' when 'video' then '🎬 ویدیو'
    when 'document' then '📎 فایل' else left(coalesce(p_body,''),80) end;
  update public.channels set last_message=v_preview,last_message_at=now() where id=p_channel_id;
  return v_post;
end;
$$;

create or replace function public.toggle_group_reaction(p_group_id uuid,p_message_id uuid,p_emoji text)
returns public.group_messages
language plpgsql
security definer
set search_path='public','pg_catalog'
as $$
declare
  v_uid uuid:=auth.uid();
  v_allowed jsonb;
  v_kind text;
  v_limit integer;
  v_reactions jsonb;
  v_existing boolean;
  v_distinct integer;
  v_msg public.group_messages;
  v_recent integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if not private.user_action_allowed(v_uid,'react') then raise exception 'واکنش‌ها برای این حساب محدود شده است'; end if;
  if p_emoji is null or char_length(p_emoji)>32 then raise exception 'واکنش نامعتبر است'; end if;
  if not exists(select 1 from public.groups g where g.id=p_group_id and v_uid=any(g.members)) then
    raise exception 'عضو این گروه نیستید';
  end if;
  select allowed_reactions,reactions_limit into v_allowed,v_limit from public.groups where id=p_group_id;
  v_kind:=coalesce(v_allowed->>'_','chatReactionsAll');
  if v_kind='chatReactionsNone' then raise exception 'واکنش در این گروه غیرفعال است'; end if;
  if v_kind='chatReactionsSome' and not exists(
    select 1 from jsonb_array_elements(coalesce(v_allowed->'reactions','[]'::jsonb)) r
    where coalesce(r->>'emoticon',r->>'emoji',trim(both '"' from r::text))=p_emoji
  ) then raise exception 'این واکنش در گروه مجاز نیست'; end if;
  select count(*) into v_recent from public._rate_events
    where uid=v_uid and kind='group_reaction' and created_at>now()-interval '10 seconds';
  if v_recent>=40 then raise exception 'تعداد واکنش‌ها زیاد است'; end if;
  insert into public._rate_events(uid,kind) values(v_uid,'group_reaction');
  select reactions into v_reactions from public.group_messages where id=p_message_id and group_id=p_group_id for update;
  if v_reactions is null then raise exception 'پیام پیدا نشد'; end if;
  v_existing:=(v_reactions->>v_uid::text)=p_emoji;
  if v_existing then
    v_reactions:=v_reactions-v_uid::text;
  else
    select count(distinct value) into v_distinct from jsonb_each_text(v_reactions);
    if v_limit is not null and v_limit>0 and not exists(
      select 1 from jsonb_each_text(v_reactions) e where e.value=p_emoji
    ) and v_distinct>=v_limit then
      raise exception 'به حداکثر تعداد واکنش‌های مجاز این گروه رسیده‌اید';
    end if;
    v_reactions:=jsonb_set(v_reactions,array[v_uid::text],to_jsonb(p_emoji),true);
  end if;
  update public.group_messages set reactions=v_reactions where id=p_message_id returning * into v_msg;
  return v_msg;
end;
$$;

create or replace function public.submit_verification_request(
  p_target_type text,p_target_id uuid,p_message text
) returns public.verification_requests
language plpgsql
security definer
set search_path='public','extensions','pg_catalog'
as $$
declare
  v_uid uuid:=auth.uid();
  v_row public.verification_requests;
  v_open_count integer;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode='28000'; end if;
  if p_target_type not in ('account','channel') then raise exception 'نوع درخواست نامعتبر است'; end if;
  if p_message is null or length(trim(p_message))=0 or length(p_message)>4000 then
    raise exception 'توضیح درخواست نامعتبر است';
  end if;
  if p_target_type='account' then
    if p_target_id<>v_uid then raise exception 'فقط می‌توانید برای حساب خودتان درخواست بدهید'; end if;
    if exists(select 1 from public.profiles where id=v_uid and verified) then raise exception 'حساب شما از قبل تاییدشده است'; end if;
  else
    if not private.hoviyat_can_manage_chat('channel',p_target_id,v_uid,'change_info') then
      raise exception 'فقط مالک یا مدیر مجاز کانال می‌تواند درخواست تایید ثبت کند' using errcode='42501';
    end if;
    if exists(select 1 from public.channels where id=p_target_id and verified) then raise exception 'این کانال از قبل تاییدشده است'; end if;
  end if;
  select count(*) into v_open_count from public.verification_requests
    where target_type=p_target_type and target_id=p_target_id and status='pending';
  if v_open_count>0 then raise exception 'یک درخواست در انتظار بررسی برای همین مورد از قبل ثبت شده است'; end if;
  insert into public.verification_requests(requester_id,target_type,target_id,message)
  values(v_uid,p_target_type,p_target_id,trim(p_message)) returning * into v_row;
  return v_row;
end;
$$;
