import fs from 'node:fs';
import path from 'node:path';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) {
  throw new Error('AndroidManifest.xml not found. Run npx cap add android first.');
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
const schemeMarker = 'android:scheme="hoviyatadmin"';
if (manifest.includes(schemeMarker)) {
  console.log('[HOVIYAT_ADMIN] Recovery deep link already configured.');
  process.exit(0);
}

const activityPattern = /<activity\\b(?=[^>]*android:name=["'][^"']*MainActivity[^"']*["'])[^>]*>[\\s\\S]*?<\\/activity>/m;
const match = manifest.match(activityPattern);
if (!match) throw new Error('Capacitor MainActivity declaration not found.');

const filter = [
  '            <intent-filter>',
  '                <action android:name="android.intent.action.VIEW" />',
  '                <category android:name="android.intent.category.DEFAULT" />',
  '                <category android:name="android.intent.category.BROWSABLE" />',
  '                <data android:scheme="hoviyatadmin" android:host="auth-callback" />',
  '            </intent-filter>'
].join('\\n');

const activity = match[0].replace('</activity>', filter + '\\n        </activity>');
manifest = manifest.replace(match[0], activity);
fs.writeFileSync(manifestPath, manifest, 'utf8');

if (!fs.readFileSync(manifestPath, 'utf8').includes(schemeMarker)) {
  throw new Error('Failed to install HOVIYAT Admin recovery deep link.');
}
console.log('[HOVIYAT_ADMIN] Native recovery deep link registered: hoviyatadmin://auth-callback');
