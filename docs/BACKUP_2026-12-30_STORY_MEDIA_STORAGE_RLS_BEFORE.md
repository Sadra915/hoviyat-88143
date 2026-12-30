# HOVIYAT Story media Storage RLS — pre-change snapshot
Date: 2026-12-30
Supabase project: `ejftgzrrjttntbsapjgz`

## Live state before the correction

- Bucket `story-media` was private.
- Allowed MIME types: JPEG, PNG, WebP, GIF, MP4, WebM, QuickTime.
- Maximum file size: 104,857,600 bytes.
- Upload policy limited the first storage path segment to `auth.uid()` and checked `private.user_action_allowed(...,'story')`.
- Delete policy allowed the storage owner or an administrator.
- The previous `story_media_select` policy allowed access when an associated story was unexpired, or when the requester owned the story, or was an administrator. It did not call `private.hoviyat_story_visible` and therefore did not honor story-owner visibility/contact/block restrictions for active media.

## Planned correction

- Keep the bucket private and preserve upload/delete policy behavior.
- Gate Storage reads through a SECURITY DEFINER helper that checks the actual story owner, active/archive state, admin status, and the same visibility predicate used by `public.stories` RLS.
- Bind the helper's viewer argument to `auth.uid()`; callers cannot ask it to authorize another identity.
