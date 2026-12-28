import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root=process.cwd();
const read=relative=>fs.readFileSync(path.join(root,relative),'utf8');

const callSource=read('js/call.js');
const turnFunction=read('supabase/functions/hoviyat-turn-credentials/index.ts');
const uiSource=read('js/app.js');
const callPolicy=read('supabase/migrations/20261228153500_hoviyat_private_call_realtime_topics.sql');

assert.ok(callSource.includes('function callInboxTopic(uid)') &&
  callSource.includes('`call-inbox:${uid}`'),
  'call invites must use the exact user-scoped Realtime inbox topic');
assert.ok(callSource.includes('function callSessionTopic(callerUid, recipientUid, callId)') &&
  callSource.includes('`call-session:${callerUid}:${recipientUid}:${callId}`'),
  'SDP/ICE session topics must bind both participant UIDs and the unique call ID');
assert.ok(callSource.includes('return { private: true, broadcast: { self: false, ack: true } }'),
  'all call Realtime topics must be private and require the participant RLS policies');
assert.ok(callSource.includes('callSessionTopic(payload.callerUid, uid, payload.callId)') &&
  callSource.includes('callSessionTopic(callerUid, myUid, callId)'),
  'caller and recipient must derive the same participant-bound session topic');
assert.ok(callSource.includes('callInboxTopic(otherUid)') &&
  callSource.includes('callInboxTopic(uid)'),
  'the invitation sender and recipient must use the same private inbox topic');
assert.ok(!/turns?:[^\n]*metered\.ca/i.test(callSource) &&
  !callSource.includes('credential:') && !callSource.includes('username: "'),
  'static TURN usernames, passwords and provider hosts must never be embedded in the public client');
assert.ok(callSource.includes('functions.invoke("hoviyat-turn-credentials"') &&
  callSource.includes('turnConfigured !== true'),
  'TURN credentials must be fetched through the authenticated HOVIYAT Edge Function and limited-network mode must be surfaced');
assert.ok(uiSource.includes('onNetworkLimited: message =>') &&
  uiSource.includes('toast(message, "warning")'),
  'the client must warn when it can only use STUN');

assert.ok(callPolicy.includes('realtime.messages') &&
  callPolicy.includes('call-inbox:') &&
  callPolicy.includes('call-session:') &&
  callPolicy.includes('public.can_call_user') &&
  callPolicy.includes('TO authenticated'),
  'private call topics must be backed by authenticated participant and caller-permission RLS policies');

assert.ok(turnFunction.includes('supabase.auth.getUser(token)') &&
  turnFunction.includes('HOVIYAT_TURN_CREDENTIALS_URL') &&
  turnFunction.includes('HOVIYAT_TURN_API_KEY'),
  'TURN broker must authenticate the user and obtain provider credentials only from server environment');
assert.ok(turnFunction.includes('remainingMs < 30_000') &&
  turnFunction.includes('remainingMs > 360_000') &&
  turnFunction.includes('TURN_PROVIDER_INVALID_OR_NON_EPHEMERAL_CREDENTIALS'),
  'TURN credentials must be ephemeral and expiry-bounded');
assert.ok(turnFunction.includes('cache-control') && turnFunction.includes('no-store'),
  'TURN credentials must not be cached by browsers or shared proxies');

console.log('HOVIYAT private call signaling and TURN credential audit PASS');
