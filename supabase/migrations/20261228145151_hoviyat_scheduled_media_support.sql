-- Add scheduled image/video/document messages on top of the existing secured media buckets.
-- Media ownership is validated both when queued and again by the native send RPC at delivery.
-- Cancelled scheduled uploads are passed to the existing private Storage cleanup worker.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.hoviyat_scheduled_messages'::regclass
      AND conname='hoviyat_scheduled_messages_message_type_check'
  ) THEN
    ALTER TABLE public.hoviyat_scheduled_messages
      ADD CONSTRAINT hoviyat_scheduled_messages_message_type_check
      CHECK (message_type IN ('text','image','video','document')) NOT VALID;
  END IF;
END
$$;
ALTER TABLE public.hoviyat_scheduled_messages
  VALIDATE CONSTRAINT hoviyat_scheduled_messages_message_type_check;

CREATE OR REPLACE FUNCTION public.hoviyat_schedule_media_message(
  p_peer_id bigint,
  p_message_type text,
  p_media_url text,
  p_body text,
  p_schedule_at timestamptz,
  p_reply_to uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_scope text;
  v_scope_id text;
  v_entity uuid;
  v_bucket text;
  v_owner uuid;
  v_members uuid[];
  v_admins uuid[];
  v_permissions jsonb;
  v_is_admin boolean := false;
  v_count integer;
  v_id uuid;
  v_native_id bigint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING errcode='28000';
  END IF;
  IF p_peer_id IS NULL OR p_peer_id=0 THEN
    RAISE EXCEPTION 'INVALID_PEER_ID' USING errcode='22023';
  END IF;
  IF p_message_type NOT IN ('image','video','document') THEN
    RAISE EXCEPTION 'INVALID_SCHEDULED_MEDIA_TYPE' USING errcode='22023';
  END IF;
  IF p_media_url IS NULL OR length(p_media_url)>2048 THEN
    RAISE EXCEPTION 'INVALID_SCHEDULED_MEDIA_URL' USING errcode='22023';
  END IF;
  IF p_body IS NOT NULL AND char_length(p_body)>4000 THEN
    RAISE EXCEPTION 'SCHEDULED_MEDIA_CAPTION_TOO_LONG' USING errcode='22023';
  END IF;
  IF p_schedule_at IS NULL
     OR p_schedule_at<=clock_timestamp()+interval '5 seconds'
     OR p_schedule_at>clock_timestamp()+interval '365 days' THEN
    RAISE EXCEPTION 'SCHEDULE_TIME_OUT_OF_RANGE' USING errcode='22023';
  END IF;

  IF NOT private.user_action_allowed(v_uid,'send_messages')
     OR NOT private.user_action_allowed(v_uid,'send_media') THEN
    RAISE EXCEPTION 'ACCOUNT_MEDIA_SCHEDULING_RESTRICTED' USING errcode='42501';
  END IF;

  IF p_peer_id>0 THEN
    SELECT entity_uuid INTO v_entity
    FROM public.hoviyat_peer_identity_map
    WHERE entity_type='user' AND peer_id=p_peer_id;

    IF v_entity IS NULL OR v_entity=v_uid THEN
      RAISE EXCEPTION 'PRIVATE_CHAT_PEER_UNAVAILABLE' USING errcode='42501';
    END IF;

    SELECT c.id::text INTO v_scope_id
    FROM public.chats c
    WHERE c.members @> ARRAY[v_uid,v_entity]::uuid[]
      AND cardinality(c.members)=2
    LIMIT 1;

    IF v_scope_id IS NULL THEN
      RAISE EXCEPTION 'PRIVATE_CHAT_NOT_FOUND' USING errcode='42501';
    END IF;

    v_scope:='private';
    v_bucket:='chat-media';

    IF p_reply_to IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.chat_messages m
      WHERE m.id=p_reply_to AND m.chat_id=v_scope_id
    ) THEN
      RAISE EXCEPTION 'REPLY_TARGET_NOT_IN_CHAT' USING errcode='22023';
    END IF;
  ELSE
    SELECT entity_type,entity_uuid INTO v_scope,v_entity
    FROM public.hoviyat_peer_identity_map
    WHERE peer_id=abs(p_peer_id)
      AND entity_type IN ('group','channel')
    LIMIT 1;

    IF v_scope IS NULL THEN
      RAISE EXCEPTION 'CONVERSATION_PEER_UNAVAILABLE' USING errcode='42501';
    END IF;
    v_scope_id:=v_entity::text;

    IF v_scope='group' THEN
      SELECT owner_id,members,admins,permissions
      INTO v_owner,v_members,v_admins,v_permissions
      FROM public.groups
      WHERE id=v_entity AND NOT coalesce(is_blocked,false);

      IF v_owner IS NULL OR NOT (v_uid=ANY(coalesce(v_members,'{}'::uuid[]))) THEN
        RAISE EXCEPTION 'GROUP_ACCESS_DENIED' USING errcode='42501';
      END IF;

      v_is_admin:=v_uid=v_owner OR v_uid=ANY(coalesce(v_admins,'{}'::uuid[]));
      IF NOT v_is_admin AND NOT coalesce((v_permissions->>'media')::boolean,true) THEN
        RAISE EXCEPTION 'GROUP_MEDIA_PERMISSION_DENIED' USING errcode='42501';
      END IF;
      v_bucket:='group-media';

      IF p_reply_to IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.group_messages m
        WHERE m.id=p_reply_to AND m.group_id=v_entity
      ) THEN
        RAISE EXCEPTION 'REPLY_TARGET_NOT_IN_GROUP' USING errcode='22023';
      END IF;
    ELSE
      IF p_reply_to IS NOT NULL THEN
        RAISE EXCEPTION 'CHANNEL_SCHEDULED_REPLIES_NOT_SUPPORTED' USING errcode='22023';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.channels c
        WHERE c.id=v_entity AND c.scheduled_posts_enabled
      ) THEN
        RAISE EXCEPTION 'SCHEDULED_POSTS_DISABLED' USING errcode='42501';
      END IF;
      IF NOT private.hoviyat_can_manage_chat('channel',v_entity,v_uid,'post_messages') THEN
        RAISE EXCEPTION 'CHANNEL_POST_PERMISSION_DENIED' USING errcode='42501';
      END IF;
      v_bucket:='channel-media';
    END IF;
  END IF;

  IF NOT private.hoviyat_storage_media_owned(v_bucket,v_scope_id,p_media_url,v_uid) THEN
    RAISE EXCEPTION 'SCHEDULED_MEDIA_NOT_OWNED_OR_NOT_FOUND' USING errcode='42501';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.hoviyat_scheduled_messages
  WHERE user_id=v_uid AND status IN ('queued','processing');
  IF v_count>=100 THEN
    RAISE EXCEPTION 'SCHEDULED_MESSAGE_LIMIT_REACHED' USING errcode='22023';
  END IF;

  INSERT INTO public.hoviyat_scheduled_messages(
    user_id,scope_type,scope_id,message_type,body,media_url,scheduled_for,status,reply_to
  ) VALUES (
    v_uid,v_scope,v_scope_id,p_message_type,nullif(p_body,''),p_media_url,p_schedule_at,'queued',p_reply_to
  )
  RETURNING id,native_id INTO v_id,v_native_id;

  IF v_scope IN ('group','channel') THEN
    PERFORM private.hoviyat_write_chat_admin_log(
      v_scope,v_entity,'scheduled_media_message_created',NULL,
      jsonb_build_object(
        'scheduled_id',v_id,'scheduled_at',p_schedule_at,
        'native_id',v_native_id,'message_type',p_message_type
      ),
      v_uid
    );
  END IF;

  RETURN jsonb_build_object(
    'ok',true,'id',v_id,'native_id',v_native_id,
    'scheduled_at',p_schedule_at,'status','queued','message_type',p_message_type
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.hoviyat_list_scheduled_messages(
  p_peer_id bigint,
  p_limit integer DEFAULT 100
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_scope text;
  v_scope_id text;
  v_entity uuid;
  v_items jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING errcode='28000'; END IF;
  IF p_peer_id IS NULL OR p_peer_id=0 THEN RAISE EXCEPTION 'INVALID_PEER_ID' USING errcode='22023'; END IF;

  IF p_peer_id>0 THEN
    SELECT entity_uuid INTO v_entity
    FROM public.hoviyat_peer_identity_map
    WHERE entity_type='user' AND peer_id=p_peer_id;
    IF v_entity IS NULL OR v_entity=v_uid THEN
      RAISE EXCEPTION 'PRIVATE_CHAT_PEER_UNAVAILABLE' USING errcode='42501';
    END IF;
    SELECT c.id::text INTO v_scope_id
    FROM public.chats c
    WHERE c.members @> ARRAY[v_uid,v_entity]::uuid[]
      AND cardinality(c.members)=2
    LIMIT 1;
    v_scope:='private';
  ELSE
    SELECT entity_type,entity_uuid INTO v_scope,v_entity
    FROM public.hoviyat_peer_identity_map
    WHERE peer_id=abs(p_peer_id) AND entity_type IN ('group','channel')
    LIMIT 1;
    v_scope_id:=v_entity::text;
  END IF;

  IF v_scope_id IS NULL THEN RAISE EXCEPTION 'CHAT_NOT_FOUND' USING errcode='42501'; END IF;

  IF v_scope='group' AND NOT EXISTS (
    SELECT 1 FROM public.groups
    WHERE id=v_entity AND v_uid=ANY(coalesce(members,'{}'::uuid[]))
  ) THEN
    RAISE EXCEPTION 'GROUP_ACCESS_DENIED' USING errcode='42501';
  ELSIF v_scope='channel' AND NOT private.hoviyat_can_manage_chat('channel',v_entity,v_uid,'post_messages') THEN
    RAISE EXCEPTION 'CHANNEL_POST_PERMISSION_DENIED' USING errcode='42501';
  ELSIF v_scope='private' AND NOT EXISTS (
    SELECT 1 FROM public.chats WHERE id=v_scope_id::uuid AND v_uid=ANY(members)
  ) THEN
    RAISE EXCEPTION 'PRIVATE_CHAT_ACCESS_DENIED' USING errcode='42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'native_id',m.native_id,'scope_type',m.scope_type,'scope_id',m.scope_id,
    'message_type',m.message_type,'body',m.body,'media_url',m.media_url,
    'reply_to',m.reply_to,'scheduled_for',m.scheduled_for,
    'status',m.status,'error',m.error,'created_at',m.created_at
  ) ORDER BY m.scheduled_for),'[]'::jsonb)
  INTO v_items
  FROM (
    SELECT * FROM public.hoviyat_scheduled_messages
    WHERE user_id=v_uid AND scope_type=v_scope AND scope_id=v_scope_id
      AND status IN ('queued','failed')
    ORDER BY scheduled_for
    LIMIT greatest(1,least(100,coalesce(p_limit,100)))
  ) m;

  RETURN jsonb_build_object('items',v_items,'count',jsonb_array_length(v_items));
END;
$$;

CREATE OR REPLACE FUNCTION public.hoviyat_cancel_scheduled_messages(p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_count integer:=0;
  v_cleanup_count integer:=0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING errcode='28000'; END IF;
  IF coalesce(cardinality(p_ids),0)=0 OR cardinality(p_ids)>100 THEN
    RAISE EXCEPTION 'INVALID_SCHEDULED_IDS' USING errcode='22023';
  END IF;

  WITH cancelled AS (
    UPDATE public.hoviyat_scheduled_messages
      SET status='cancelled',updated_at=clock_timestamp(),error=NULL
    WHERE id=ANY(p_ids) AND user_id=v_uid AND status IN ('queued','failed')
    RETURNING media_url
  ), parsed AS (
    SELECT media_url,
      regexp_match(media_url,'^storage://(chat-media|group-media|channel-media)/(.+)$') AS matched
    FROM cancelled
    WHERE media_url IS NOT NULL AND media_url LIKE 'storage://%'
  ), queued AS (
    INSERT INTO private.hoviyat_expired_media_queue(bucket_id,object_path)
    SELECT p.matched[1],p.matched[2]
    FROM parsed p
    WHERE p.matched[1] IS NOT NULL AND p.matched[2]<>''
      AND NOT EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.media_url=p.media_url)
      AND NOT EXISTS (SELECT 1 FROM public.group_messages m WHERE m.media_url=p.media_url)
      AND NOT EXISTS (SELECT 1 FROM public.channel_posts m WHERE m.media_url=p.media_url)
      AND NOT EXISTS (
        SELECT 1 FROM public.hoviyat_scheduled_messages other
        WHERE other.media_url=p.media_url
          AND other.status IN ('queued','processing','failed')
      )
    ON CONFLICT (bucket_id,object_path) DO NOTHING
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM cancelled),(SELECT count(*) FROM queued)
  INTO v_count,v_cleanup_count;

  RETURN jsonb_build_object(
    'ok',true,
    'cancelled_count',v_count,
    'cleanup_queued_count',v_cleanup_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.process_hoviyat_scheduled_messages(p_ids uuid[] DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_job public.hoviyat_scheduled_messages;
  v_uid uuid;
  v_sent_id uuid;
  v_processed integer:=0;
  v_original_uid text:=current_setting('request.jwt.claim.sub',true);
  v_original_role text:=current_setting('request.jwt.claim.role',true);
  v_original_claims text:=current_setting('request.jwt.claims',true);
  v_message_type text;
BEGIN
  FOR v_job IN
    SELECT * FROM public.hoviyat_scheduled_messages
    WHERE status='queued' AND scheduled_for<=clock_timestamp()
      AND (p_ids IS NULL OR id=ANY(p_ids))
    ORDER BY scheduled_for,id
    FOR UPDATE SKIP LOCKED
    LIMIT 100
  LOOP
    BEGIN
      UPDATE public.hoviyat_scheduled_messages
        SET status='processing',attempts=attempts+1,updated_at=clock_timestamp()
      WHERE id=v_job.id;

      v_uid:=v_job.user_id;
      v_sent_id:=NULL;
      v_message_type:=coalesce(v_job.message_type,'text');

      PERFORM set_config('request.jwt.claim.sub',v_uid::text,true);
      PERFORM set_config('request.jwt.claim.role','authenticated',true);
      PERFORM set_config('request.jwt.claims',jsonb_build_object(
        'sub',v_uid,'role','authenticated','aud','authenticated'
      )::text,true);

      IF v_job.scope_type='private' THEN
        SELECT (public.send_chat_message(
          v_job.scope_id,v_message_type,v_job.body,v_job.media_url,NULL,'[]'::jsonb,v_job.reply_to
        )).id INTO v_sent_id;
      ELSIF v_job.scope_type='group' THEN
        SELECT (public.send_group_message(
          v_job.scope_id::uuid,v_message_type,v_job.body,v_job.media_url,NULL,'[]'::jsonb,v_job.reply_to
        )).id INTO v_sent_id;
      ELSIF v_job.scope_type='channel' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.channels c
          WHERE c.id=v_job.scope_id::uuid AND c.scheduled_posts_enabled
        ) THEN RAISE EXCEPTION 'SCHEDULED_POSTS_DISABLED'; END IF;
        SELECT (public.post_channel_message(
          v_job.scope_id::uuid,v_message_type,v_job.body,v_job.media_url
        )).id INTO v_sent_id;
      ELSE
        RAISE EXCEPTION 'SCHEDULED_SCOPE_INVALID';
      END IF;

      IF v_sent_id IS NULL THEN RAISE EXCEPTION 'SCHEDULED_SEND_RETURNED_NO_ID'; END IF;
      UPDATE public.hoviyat_scheduled_messages
        SET status='sent',sent_message_id=v_sent_id,error=NULL,updated_at=clock_timestamp()
      WHERE id=v_job.id;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.hoviyat_scheduled_messages
        SET status='failed',error=left(SQLERRM,500),updated_at=clock_timestamp()
      WHERE id=v_job.id;
    END;
    v_processed:=v_processed+1;
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub',coalesce(v_original_uid,''),true);
  PERFORM set_config('request.jwt.claim.role',coalesce(v_original_role,''),true);
  PERFORM set_config('request.jwt.claims',coalesce(v_original_claims,''),true);
  RETURN v_processed;
END;
$$;

REVOKE ALL ON FUNCTION public.hoviyat_schedule_media_message(bigint,text,text,text,timestamptz,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hoviyat_schedule_media_message(bigint,text,text,text,timestamptz,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.process_hoviyat_scheduled_messages(uuid[]) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.hoviyat_cancel_scheduled_messages(uuid[]) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.hoviyat_list_scheduled_messages(bigint,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hoviyat_cancel_scheduled_messages(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoviyat_list_scheduled_messages(bigint,integer) TO authenticated;
