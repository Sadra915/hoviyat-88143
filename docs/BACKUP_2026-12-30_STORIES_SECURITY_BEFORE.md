# HOVIYAT Stories security snapshot — 2026-12-30

This is a pre-migration metadata snapshot for the Production Supabase project.
No story content, captions, media paths, usernames, or user UUIDs are exported.

## Observed before the RLS correction

- `public.stories`: RLS enabled; no row in `pg_policies` for this table.
- Authenticated had table-level SELECT/INSERT/UPDATE/DELETE privileges, but without an applicable permissive policy normal client access is denied by RLS.
- `public.story_views`, `public.story_likes`, `public.story_reactions`, `public.story_replies`: RLS enabled and existing row policies were present.
- `story-media` Storage bucket: private; 100 MiB file limit; image/video MIME allowlist.
- Storage policies existed for owner upload/delete and story-backed media read.
- Story author snapshot and story restriction triggers existed on `public.stories`.
- Data counts at snapshot: stories total 5, active (unexpired and not archived) 0; story_views 0; story_likes 0; story_reactions 0; story_replies 0.

## Safety boundary

The migration paired with this snapshot:
- adds no user content and does not rewrite existing story rows;
- does not make the Storage bucket public;
- allows story reads only to the author or viewers accepted by the owner's `story_visibility` preference and contact relation;
- denies visibility if either direction has an active user block, or the author explicitly hides their stories from the viewer;
- treats unsupported `close_friends` visibility as private until a real close-friends membership model exists;
- revokes direct UPDATE on the Stories table because the current composer does not need it;
- retains owner deletion and authenticated own-story insertion subject to the existing server restriction trigger and action guard.

The Git branch history preserves the source state before this migration. This snapshot records schema/security metadata, not a restorable database dump.
