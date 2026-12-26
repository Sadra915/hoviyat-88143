import fs from 'node:fs';
import assert from 'node:assert/strict';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const auth = read('../js/auth.js');
const app = read('../js/app.js');
const html = read('../index.html');
const webkAuth = read('../telegram-webk/adapter/authGate.ts');
const edge = read('../supabase/functions/hoviyat-auth/index.ts');

assert.match(auth, /function normalizePhone/);
assert.match(auth, /phoneLoginEmail/);
assert.match(auth, /HOVIYAT_PHONE_LOGIN_V1:/);
assert.match(auth, /supabase\.functions\.invoke\("hoviyat-auth"/);
assert.match(auth, /supabase\.auth\.setSession/);
assert.match(auth, /get_my_phone_login_identifier/);
assert.match(auth, /signInWithPassword\(\{ email: alias, password \}\)/);
assert.match(auth, /get_my_phone_login_identifier/);
assert.match(auth, /identity\.phone_verified === false/);
assert.match(auth, /phoneVerified: isLegacyVerifiedPhoneAccount/);
assert.doesNotMatch(auth, /signInWithPassword\(\{\s*phone\s*:/, 'disabled Supabase Phone Auth must never be called');

assert.match(webkAuth, /phoneLoginEmail/);
assert.match(webkAuth, /functions\.invoke\('hoviyat-auth'/);
assert.match(webkAuth, /get_my_phone_login_identifier/);
assert.match(webkAuth, /signInWithPassword\(\{email:alias,password\}\)/);
assert.doesNotMatch(webkAuth, /signInWithPassword\(\{\s*phone\s*:/, 'Web K must never call disabled Supabase Phone Auth');

assert.match(edge, /admin\.auth\.admin\.createUser/);
assert.match(edge, /email_confirm:\s*true/);
assert.match(edge, /service_bind_hoviyat_phone_login_identifier/);
assert.match(edge, /phone_verified:\s*false/);
assert.match(edge, /hoviyat_check_auth_signup_rate/);
assert.doesNotMatch(edge, /phone_confirm:\s*true|phone_confirmed_at\s*:/, 'Signup must not fake phone ownership verification');

assert.match(app, /loginIdentifier/);
assert.match(app, /signupPhone/);
assert.doesNotMatch(app, /verifyPhoneVerification|resendPhoneVerification|phoneVerificationForm|phoneVerificationCode|showPhoneVerification/);
assert.match(html, /کد یک‌بارمصرف وجود ندارد/);
assert.match(html, /شناسه ورود است/);
assert.match(html, /minlength="10"/);
assert.doesNotMatch(html, /phoneVerificationForm|phoneVerificationCode|resendPhoneVerification|one-time-code|کد ۶ رقمی ارسال‌شده/);
assert.doesNotMatch(auth, /signInWithPassword\\(\\{\\s*phone\\s*:/, 'disabled Supabase Phone Auth must never be called');
assert.doesNotMatch(webkAuth, /signInWithPassword\\(\\{\\s*phone\\s*:/, 'Web K must never call disabled Supabase Phone Auth');
console.log('HOVIYAT password-only no-OTP authentication audit PASS');
