-- A media URL is not sufficient proof that bytes exist in HOVIYAT Storage.
-- Validate the actual uploaded object and its owner inside the privileged send RPCs.
create or replace function private.hoviyat_storage_media_owned(
  p_bucket text,
  p_conversation_id text,
  p_media_url text,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = 'storage', 'pg_catalog'
as $function$
  select coalesce(
    p_user_id is not null
    and p_media_url is not null
    and left(p_media_url, length('storage://'||p_bucket||'/')) = 'storage://'||p_bucket||'/'
    and exists (
      select 1
      from storage.objects o
      where o.bucket_id = p_bucket
        and o.name = substring(p_media_url from length('storage://'||p_bucket||'/') + 1)
        and split_part(o.name,'/',1) = p_conversation_id
        and split_part(o.name,'/',2) = p_user_id::text
        and split_part(o.name,'/',3) <> ''
        and (o.owner = p_user_id or o.owner_id = p_user_id::text)
    ),
    false
  );
$function$;

revoke all on function private.hoviyat_storage_media_owned(text,text,text,uuid)
  from public, anon, authenticated;

do $migration$
declare
  v_definition text;
  v_old text;
  v_new text;
begin
  -- Private chats: only permit a media message after the exact object was uploaded by this user.
  v_definition := pg_get_functiondef(
    'public.send_chat_message(text,text,text,text,numeric,jsonb,uuid)'::regprocedure
  );
  v_old := $old$
  IF p_type IN ('image','video','voice','document') AND left(coalesce(p_media_url,''),length('storage://chat-media/'||p_chat_id||'/')) <> 'storage://chat-media/'||p_chat_id||'/' THEN
    RAISE EXCEPTION 'رسانه نامعتبر است';
  END IF;
$old$;
  v_new := $new$
  IF p_type IN ('image','video','voice','document') OR (p_type='sticker' AND p_media_url IS NOT NULL) THEN
    IF NOT private.hoviyat_storage_media_owned('chat-media',p_chat_id,p_media_url,v_uid) THEN
      RAISE EXCEPTION 'فایل رسانه در Storage وجود ندارد یا متعلق به فرستنده نیست' USING errcode='42501';
    END IF;
  END IF;
$new$;
  if position(v_old in v_definition)=0 then
    raise exception 'Could not locate private chat media validation block';
  end if;
  execute replace(v_definition,v_old,v_new);

  -- Groups: retain the existing permission checks and add Storage ownership validation.
  v_definition := pg_get_functiondef(
    'public.send_group_message(uuid,text,text,text,numeric,jsonb,uuid)'::regprocedure
  );
  v_old := $old$
    IF left(coalesce(p_media_url,''),length('storage://group-media/'||p_group_id||'/')) <> 'storage://group-media/'||p_group_id||'/' THEN RAISE EXCEPTION 'رسانه نامعتبر است'; END IF;
$old$;
  v_new := $new$
    IF NOT private.hoviyat_storage_media_owned('group-media',p_group_id::text,p_media_url,v_uid) THEN
      RAISE EXCEPTION 'فایل رسانه در Storage وجود ندارد یا متعلق به فرستنده نیست' USING errcode='42501';
    END IF;
$new$;
  if position(v_old in v_definition)=0 then
    raise exception 'Could not locate group media validation block';
  end if;
  v_definition := replace(v_definition,v_old,v_new);

  v_old := $old$
  IF p_type='voice' AND NOT private.user_action_allowed(v_uid,'send_voice') THEN RAISE EXCEPTION 'ارسال پیام صوتی برای این حساب محدود شده است'; END IF;
$old$;
  v_new := $new$
  IF p_type='sticker' AND p_media_url IS NOT NULL
     AND NOT private.hoviyat_storage_media_owned('group-media',p_group_id::text,p_media_url,v_uid) THEN
    RAISE EXCEPTION 'فایل استیکر در Storage وجود ندارد یا متعلق به فرستنده نیست' USING errcode='42501';
  END IF;
  IF p_type='voice' AND NOT private.user_action_allowed(v_uid,'send_voice') THEN RAISE EXCEPTION 'ارسال پیام صوتی برای این حساب محدود شده است'; END IF;
$new$;
  if position(v_old in v_definition)=0 then
    raise exception 'Could not locate group voice permission block';
  end if;
  execute replace(v_definition,v_old,v_new);

  -- Channels: preserve the channel admin and media-type restrictions.
  v_definition := pg_get_functiondef(
    'public.post_channel_message(uuid,text,text,text)'::regprocedure
  );
  v_old := $old$
  IF p_type IN ('image','video','document')
     AND left(coalesce(p_media_url,''),length('storage://channel-media/'||p_channel_id||'/')) <> 'storage://channel-media/'||p_channel_id||'/' THEN
    RAISE EXCEPTION 'رسانه نامعتبر است';
  END IF;
$old$;
  v_new := $new$
  IF p_type IN ('image','video','document')
     AND NOT private.hoviyat_storage_media_owned('channel-media',p_channel_id::text,p_media_url,v_uid) THEN
    RAISE EXCEPTION 'فایل رسانه در Storage وجود ندارد یا متعلق به فرستنده نیست' USING errcode='42501';
  END IF;
$new$;
  if position(v_old in v_definition)=0 then
    raise exception 'Could not locate channel media validation block';
  end if;
  execute replace(v_definition,v_old,v_new);
end;
$migration$;
