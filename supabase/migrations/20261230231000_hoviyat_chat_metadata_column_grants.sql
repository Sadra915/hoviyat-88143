-- Harden group/channel metadata reads while preserving the HOVIYAT dialog bootstrap.
-- Do not expose membership/admin arrays, invite tokens or per-user unread maps
-- through direct PostgREST table reads.

CREATE OR REPLACE FUNCTION private.hoviyat_can_view_chat_participants(
  p_chat_type text,
  p_chat_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_participants_hidden boolean;
  v_member_ids uuid[];
BEGIN
  IF v_uid IS NULL OR p_chat_id IS NULL OR p_chat_type NOT IN ('group','channel') THEN
    RETURN false;
  END IF;

  IF p_chat_type = 'group' THEN
    SELECT g.participants_hidden, g.members
      INTO v_participants_hidden, v_member_ids
      FROM public.groups AS g
     WHERE g.id = p_chat_id;
  ELSE
    SELECT c.participants_hidden, c.subscribers
      INTO v_participants_hidden, v_member_ids
      FROM public.channels AS c
     WHERE c.id = p_chat_id;
  END IF;

  RETURN FOUND
     AND NOT COALESCE(v_participants_hidden, false)
     AND v_uid = ANY(COALESCE(v_member_ids, ARRAY[]::uuid[]));
END;
$function$;

REVOKE ALL ON FUNCTION private.hoviyat_can_view_chat_participants(text,uuid) FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.hoviyat_can_view_chat_participants(text,uuid) TO authenticated;

DROP POLICY IF EXISTS hoviyat_chat_memberships_select_self_or_admin
  ON public.hoviyat_chat_memberships;

CREATE POLICY hoviyat_chat_memberships_select_self_or_admin
  ON public.hoviyat_chat_memberships
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (
      left_at IS NULL
      AND private.hoviyat_can_manage_chat(
        chat_type, chat_id, (SELECT auth.uid()), 'view_participants'
      )
    )
    OR (
      left_at IS NULL
      AND private.hoviyat_can_view_chat_participants(chat_type, chat_id)
    )
  );

-- Return only the requesting user's own unread count for active memberships.
CREATE OR REPLACE FUNCTION public.hoviyat_get_my_group_unread_counts(p_chat_ids uuid[])
RETURNS TABLE(chat_id uuid, unread_count integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '28000';
  END IF;
  IF COALESCE(cardinality(p_chat_ids), 0) > 300 THEN
    RAISE EXCEPTION 'TOO_MANY_GROUPS' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    g.id,
    CASE
      WHEN jsonb_typeof(g.unread_counts -> v_uid::text) = 'number' THEN
        LEAST(GREATEST((g.unread_counts ->> v_uid::text)::numeric, 0), 2147483647)::integer
      ELSE 0
    END
  FROM public.groups AS g
  WHERE g.id = ANY(COALESCE(p_chat_ids, ARRAY[]::uuid[]))
    AND EXISTS (
      SELECT 1
      FROM public.hoviyat_chat_memberships AS m
      WHERE m.chat_type = 'group'
        AND m.chat_id = g.id
        AND m.user_id = v_uid
        AND m.left_at IS NULL
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.hoviyat_get_my_group_unread_counts(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hoviyat_get_my_group_unread_counts(uuid[]) TO authenticated;

-- Remove broad SELECT from groups and grant only the non-secret fields needed by clients.
REVOKE SELECT ON TABLE public.groups FROM authenticated;
GRANT SELECT (
  id, name, description, photo_url, owner_id,
  last_message, last_message_at, last_sender_id, created_at,
  permissions, rules, max_members, is_public, pinned_message_id,
  is_blocked, username, is_forum, slow_mode_seconds, join_approval,
  content_protection, welcome_message, member_tags_enabled, admin_log_enabled,
  participants_hidden, pre_history_hidden, join_to_send, anti_spam_enabled,
  view_forum_as_messages, autotranslation_enabled, allowed_reactions,
  reactions_limit, paid_reactions_enabled, sticker_set, emoji_set,
  linked_channel_id, boosts_to_unblock_restrictions
) ON TABLE public.groups TO authenticated;

-- Same boundary for channels: subscriber/admin arrays are never directly readable.
REVOKE SELECT ON TABLE public.channels FROM authenticated;
GRANT SELECT (
  id, name, description, photo_url, owner_id, is_public,
  last_message, last_message_at, created_at, verified, username,
  comments_enabled, signatures_enabled, content_protection, slow_mode_seconds,
  welcome_message, scheduled_posts_enabled, participants_hidden,
  pre_history_hidden, join_to_send, join_approval, anti_spam_enabled,
  view_forum_as_messages, autotranslation_enabled, signatures_profiles_enabled,
  allowed_reactions, reactions_limit, paid_reactions_enabled,
  paid_messages_stars, paid_messages_enabled, sticker_set, emoji_set,
  discussion_group_id, linked_channel_id, boosts_to_unblock_restrictions
) ON TABLE public.channels TO authenticated;
