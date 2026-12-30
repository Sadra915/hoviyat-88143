import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration=fs.readFileSync(
  new URL('../supabase/migrations/20261230171500_hoviyat_story_table_privacy_rls.sql',import.meta.url),
  'utf8'
);
const snapshot=fs.readFileSync(
  new URL('../docs/BACKUP_2026-12-30_STORIES_SECURITY_BEFORE.md',import.meta.url),
  'utf8'
);
const correctiveMigration=fs.readFileSync(
  new URL('../supabase/migrations/20261230173000_hoviyat_story_legacy_policy_lockdown.sql',import.meta.url),
  'utf8'
);

assert.match(snapshot,/stories_total|stories total 5/i,'pre-change Stories metadata snapshot must be retained');
assert.match(migration,/create or replace function private\.hoviyat_story_visible/i);
assert.match(migration,/auth\.uid\(\) is distinct from p_viewer_id/i,'viewer identity must be bound to the JWT user');
assert.match(migration,/b\.is_blocked or b\.block_my_stories_from/i,'blocked story visibility must be enforced');
assert.match(migration,/v_visibility='everyone'/i);
assert.match(migration,/v_visibility='contacts'/i);
assert.match(migration,/return false;/i,'unsupported/nobody visibility must fail closed');
assert.match(migration,/stories_select_visible[\s\S]*?for select[\s\S]*?private\.hoviyat_story_visible/i);
assert.match(migration,/stories_insert_own[\s\S]*?user_id=\(select auth\.uid\(\)\)[\s\S]*?private\.user_action_allowed/i);
assert.match(migration,/stories_delete_own[\s\S]*?for delete[\s\S]*?user_id=\(select auth\.uid\(\)\)/i);
assert.match(migration,/revoke update on public\.stories from authenticated/i,'direct client story edits must stay disabled');
for(const table of ['story_views','story_likes','story_reactions','story_replies']){
  assert.ok(migration.includes(table+'_visibility_gate'),table+' must have a visibility gate');
  assert.match(migration,new RegExp('private\\.hoviyat_story_visible\\(story_id,\\(select auth\\.uid\\(\\)\\)\\)', 'i'),table+' writes must check the viewer against story privacy');
}

assert.match(migration,/drop policy if exists stories_select_active_or_owner_admin/i,'legacy permissive SELECT policy must be removed so it cannot OR-bypass privacy');
assert.match(correctiveMigration,/drop policy if exists stories_select_active_or_owner_admin/i,'corrective Production migration must remove the legacy permissive SELECT policy');
assert.match(correctiveMigration,/drop policy if exists stories_update_own/i,'corrective Production migration must remove stale client UPDATE policy');
assert.match(migration,/if public\.is_admin\(\) then[\s\S]*?return true/i,'admin story moderation access must be preserved through the visibility helper');
assert.match(migration,/drop policy if exists stories_update_own/i,'stale story update policy must be removed along with revoked UPDATE privilege');

const deletePolicyMigration=fs.readFileSync(
  new URL('../supabase/migrations/20261230174500_hoviyat_story_delete_policy_deduplicate.sql',import.meta.url),
  'utf8'
);
assert.match(deletePolicyMigration,/drop policy if exists stories_delete_own on public\.stories/i,'duplicate owner DELETE policy must be removed while the existing owner/admin rule remains');

const mediaMigration=fs.readFileSync(
  new URL('../supabase/migrations/20261230141000_hoviyat_story_media_storage_privacy_rls.sql',import.meta.url),
  'utf8'
);
assert.match(mediaMigration,/create or replace function private\.hoviyat_story_media_read_allowed/i);
assert.match(mediaMigration,/auth\.uid\(\) is distinct from p_viewer_id/i,'Storage visibility helper must bind authorization to the actual JWT viewer');
assert.match(mediaMigration,/private\.hoviyat_story_visible\(v_story_id,p_viewer_id\)/i,'Storage reads by non-owners must use the Story table visibility predicate');
assert.match(mediaMigration,/drop policy if exists story_media_select on storage\.objects[\s\S]*?private\.hoviyat_story_media_read_allowed\(name,\(select auth\.uid\(\)\)\)/i,'private story media Storage reads must use the visibility helper');
assert.match(mediaMigration,/revoke all on function private\.hoviyat_story_media_read_allowed\(text,uuid\) from public,anon/i);
assert.match(mediaMigration,/grant execute on function private\.hoviyat_story_media_read_allowed\(text,uuid\) to authenticated/i);
console.log('HOVIYAT STORY RLS AUDIT PASS');
