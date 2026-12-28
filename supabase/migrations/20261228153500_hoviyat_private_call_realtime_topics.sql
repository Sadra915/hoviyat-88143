-- Recreate the existing Realtime broadcast ACL with exact private call topic
-- formats used by js/call.js. Typing topics retain their member-only rules.

DROP POLICY IF EXISTS "hoviyat realtime receive allowed topics" ON realtime.messages;
CREATE POLICY "hoviyat realtime receive allowed topics"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  extension='broadcast'
  AND (
    (
      realtime.topic() ~ '^call-inbox:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      AND split_part(realtime.topic(),':',2)=(SELECT auth.uid())::text
    )
    OR (
      realtime.topic() ~ '^call-session:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      AND (
        split_part(realtime.topic(),':',2)=(SELECT auth.uid())::text
        OR split_part(realtime.topic(),':',3)=(SELECT auth.uid())::text
      )
    )
    OR (
      realtime.topic() LIKE 'typing:private:%'
      AND EXISTS (
        SELECT 1 FROM public.chats c
        WHERE c.id=split_part(realtime.topic(),':',3)
          AND (SELECT auth.uid())=ANY(c.members)
      )
    )
    OR (
      realtime.topic() LIKE 'typing:group:%'
      AND EXISTS (
        SELECT 1 FROM public.groups g
        WHERE g.id=split_part(realtime.topic(),':',3)::uuid
          AND (SELECT auth.uid())=ANY(g.members)
      )
    )
  )
);

DROP POLICY IF EXISTS "hoviyat realtime send allowed topics" ON realtime.messages;
CREATE POLICY "hoviyat realtime send allowed topics"
ON realtime.messages
FOR INSERT
TO authenticated
WITH CHECK (
  extension='broadcast'
  AND (
    (
      realtime.topic() ~ '^call-inbox:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      AND split_part(realtime.topic(),':',2)<>(SELECT auth.uid())::text
      AND public.can_call_user(split_part(realtime.topic(),':',2)::uuid)
    )
    OR (
      realtime.topic() ~ '^call-session:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      AND (
        split_part(realtime.topic(),':',2)=(SELECT auth.uid())::text
        OR split_part(realtime.topic(),':',3)=(SELECT auth.uid())::text
      )
    )
    OR (
      realtime.topic() LIKE 'typing:private:%'
      AND EXISTS (
        SELECT 1 FROM public.chats c
        WHERE c.id=split_part(realtime.topic(),':',3)
          AND (SELECT auth.uid())=ANY(c.members)
      )
    )
    OR (
      realtime.topic() LIKE 'typing:group:%'
      AND EXISTS (
        SELECT 1 FROM public.groups g
        WHERE g.id=split_part(realtime.topic(),':',3)::uuid
          AND (SELECT auth.uid())=ANY(g.members)
      )
    )
  )
);
