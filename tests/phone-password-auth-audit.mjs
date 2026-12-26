import fs from 'node:fs';
import assert from 'node:assert/strict';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const auth = read('../js/auth.js');
const app = read('../js/app.js');
const html = read('../index.html');

assert.match(auth, /supabase\.auth\.signUp\(\{\s*phone:/);
assert.match(auth, /signInWithPassword\(credentials\)/);
assert.match(auth, /function normalizePhone/);
assert.match(auth, /const phone = normalizePhone\(String\(identifier/);
assert.match(auth, /const credentials = \{ phone, password \}/);
assert.doesNotMatch(auth, /email:\s*value\.toLowerCase\(\)/, 'Phone-only account login must not accept email as an alternative');
assert.match(auth, /verifyOtp\(\{/);
assert.match(auth, /resend\(\{\s*type:\s*"sms"/);
assert.match(auth, /phone_confirmed_at/, 'Every authenticated session must have a Supabase-confirmed phone');
assert.match(auth, /signOut\(\{\s*scope:\s*"local"/, 'Unverified sessions must be rejected');
assert.doesNotMatch(auth, /signInAnonymously/);
assert.doesNotMatch(auth, /signInWithOAuth\(/, 'Google OAuth must not bypass mandatory phone verification');
assert.match(app, /loginIdentifier/);
assert.match(app, /signupPhone/);
assert.match(html, /کد یک‌بارمصرف پیامکی/);
assert.match(html, /شماره تلفن با کد کشور/);
assert.doesNotMatch(html, /id="loginEmail"|id="signupEmail"/);
assert.match(html, /id="phoneVerificationForm"/);
assert.match(app, /verifyPhoneVerification/);
assert.match(app, /resendPhoneVerification/);
console.log('HOVIYAT phone/password account audit PASS');
