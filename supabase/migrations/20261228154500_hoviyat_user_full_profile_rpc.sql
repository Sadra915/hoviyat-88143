-- Return a Telegram-Web-K compatible user full profile without bypassing HOVIYAT privacy rules.
-- Only fields already approved by get_hoviyat_peer_users are exposed; no phone/email/secret keys.

CREATE OR REPLACE FUNCTION public.get_hoviyat_user_profile_full(p_peer_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_target uuid;
  v_profile public.profiles%ROWTYPE;
  v_privacy public.hoviyat_privacy_preferences%ROWTYPE;
  v_is_contact boolean := false;
  v_can_see_profile boolean := false;
  v_can_see_photo boolean := false;
  v_can_see_last_seen boolean := false;
  v_common_count integer := 0;
  v_online boolean := false;
  v_last_seen timestamptz;
  v_bio text;
  v_photo_url text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING errcode='28000';
  END IF;
  IF p_peer_id IS NULL OR p_peer_id<=0 THEN
    RAISE EXCEPTION 'INVALID_USER_PEER_ID' USING errcode='22023';
  END IF;

  SELECT count(*) INTO v_common_count
  FROM public._rate_events r
  WHERE r.uid=v_uid AND r.kind='peer_user_read'
    AND r.created_at>now()-interval '1 minute';
  IF v_common_count>=120 THEN
    RAISE EXCEPTION 'PEER_USER_RATE_LIMITED' USING errcode='54000';
  END IF;

  SELECT m.entity_uuid INTO v_target
  FROM public.hoviyat_peer_identity_map m
  WHERE m.entity_type='user' AND m.peer_id=p_peer_id;

  IF v_target IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT p.* INTO v_profile
  FROM public.profiles p
  WHERE p.id=v_target;

  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT pp.* INTO v_privacy
  FROM public.hoviyat_privacy_preferences pp
  WHERE pp.uid=v_target;

  v_is_contact := EXISTS(
    SELECT 1 FROM public.hoviyat_contacts hc
    WHERE hc.owner_id=v_uid AND hc.contact_id=v_target
  );

  v_can_see_profile := (
    v_uid=v_target
    OR coalesce(v_privacy.profile_visibility,'contacts')='everyone'
    OR (
      coalesce(v_privacy.profile_visibility,'contacts')='contacts'
      AND (
        v_is_contact
        OR EXISTS(SELECT 1 FROM public.chats c WHERE c.members @> ARRAY[v_uid,v_target]::uuid[])
        OR EXISTS(SELECT 1 FROM public.groups g WHERE NOT coalesce(g.is_blocked,false) AND g.members @> ARRAY[v_uid,v_target]::uuid[])
      )
    )
  );

  IF NOT (v_uid=v_target OR v_is_contact
      OR EXISTS(SELECT 1 FROM public.chats c WHERE c.members @> ARRAY[v_uid,v_target]::uuid[])
      OR EXISTS(SELECT 1 FROM public.groups g WHERE NOT coalesce(g.is_blocked,false) AND g.members @> ARRAY[v_uid,v_target]::uuid[])
      OR v_profile.username IS NOT NULL) THEN
    RETURN NULL;
  END IF;

  v_can_see_photo := (
    coalesce(v_privacy.profile_photo_visibility,'everyone')='everyone'
    OR (
      coalesce(v_privacy.profile_photo_visibility,'everyone')='contacts'
      AND (
        v_uid=v_target OR v_is_contact
        OR EXISTS(SELECT 1 FROM public.chats c WHERE c.members @> ARRAY[v_uid,v_target]::uuid[])
        OR EXISTS(SELECT 1 FROM public.groups g WHERE NOT coalesce(g.is_blocked,false) AND g.members @> ARRAY[v_uid,v_target]::uuid[])
      )
    )
  );

  v_can_see_last_seen := (
    v_uid=v_target
    OR coalesce(v_privacy.last_seen_visibility,'contacts')='everyone'
    OR (
      coalesce(v_privacy.last_seen_visibility,'contacts')='contacts'
      AND (
        v_is_contact
        OR EXISTS(SELECT 1 FROM public.chats c WHERE c.members @> ARRAY[v_uid,v_target]::uuid[])
        OR EXISTS(SELECT 1 FROM public.groups g WHERE NOT coalesce(g.is_blocked,false) AND g.members @> ARRAY[v_uid,v_target]::uuid[])
      )
    )
  );

  IF v_can_see_profile THEN v_bio:=v_profile.bio; ELSE v_bio:=NULL; END IF;
  IF v_can_see_photo THEN v_photo_url:=v_profile.photo_url; ELSE v_photo_url:=NULL; END IF;

  IF coalesce(v_privacy.online_status,true) AND v_can_see_last_seen THEN
    v_online:=v_profile.online;
  END IF;
  IF v_can_see_last_seen THEN v_last_seen:=v_profile.last_seen_at; END IF;

  IF v_uid<>v_target THEN
    SELECT
      (SELECT count(*) FROM public.groups g
       WHERE NOT coalesce(g.is_blocked,false)
         AND g.members @> ARRAY[v_uid,v_target]::uuid[])
      +
      (SELECT count(*) FROM public.channels c
       WHERE c.subscribers @> ARRAY[v_uid,v_target]::uuid[])
    INTO v_common_count;
  ELSE
    v_common_count:=0;
  END IF;

  INSERT INTO public._rate_events(uid,kind) VALUES(v_uid,'peer_user_read');

  RETURN jsonb_build_object(
    'peer_id',p_peer_id,
    'entity_uuid',v_target,
    'username',v_profile.username,
    'display_name',v_profile.display_name,
    'photo_url',v_photo_url,
    'bio',v_bio,
    'verified',coalesce(v_profile.verified,false),
    'online',coalesce(v_online,false),
    'last_seen_at',v_last_seen,
    'is_contact',v_is_contact,
    'is_self',v_uid=v_target,
    'created_at',v_profile.created_at,
    'common_chats_count',coalesce(v_common_count,0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_hoviyat_user_profile_full(bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_hoviyat_user_profile_full(bigint) TO authenticated;
