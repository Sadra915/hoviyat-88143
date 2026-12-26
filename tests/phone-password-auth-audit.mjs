import fs from 'node:fs';
import assert from 'node:assert/strict';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const auth = read('../js/auth.js');
const app = read('../js/app.js');
const html = read('../index.html');

assert.match(auth, /supabase\.auth\.signUp\(\{\s*phone:/);
assert.match(auth, /signInWithPassword\(credentials\)/);
assert.match(auth, /function normalizePhone/);
assert.match(auth, /phone:\s*normalizePhone\(value\)/);
assert.match(auth, /value\.includes\("@"\)/, 'Legacy email login remains available for existing accounts');
assert.doesNotMatch(auth, /signInWithOtp|verifyOtp|signInAnonymously/);
assert.match(app, /loginIdentifier/);
assert.match(app, /signupPhone/);
assert.doesNotMatch(html, /بدون شماره تلفن/);
assert.match(html, /شماره تلفن با کد کشور/);
assert.doesNotMatch(html, /id="loginEmail"|id="signupEmail"/);
console.log('HOVIYAT phone/password account audit PASS');
