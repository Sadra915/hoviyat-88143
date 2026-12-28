import fs from 'node:fs';
import path from 'node:path';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) {
  throw new Error('AndroidManifest.xml not found. Run npx cap add android first.');
}

const manifest = fs.readFileSync(manifestPath, 'utf8');
if (manifest.includes('android:scheme="hoviyatadmin"')) {
  console.log('[HOVIYAT_ADMIN] Recovery deep link already configured.');
  process.exit(0);
}

const activityStart = manifest.search(/<activity\\b[^>]*android:name="[^"]*MainActivity"[^>]*>/);
if (activityStart < 0) throw new Error('Capacitor MainActivity declaration not found.');
const activityEnd = manifest.indexOf('</activity>', activityStart);
if (activityEnd < 0) throw new Error('Capacitor MainActivity closing tag not found.');

const activityBlock = manifest.slice(activityStart, activityEnd);
if (!/android:exported="true"/.test(activityBlock)) {
  throw new Error('MainActivity must be exported for an Android recovery deep link.');
}

const filter = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="hoviyatadmin" android:host="auth-callback" />
            </intent-filter>`.trimEnd();

const updated = manifest.slice(0, activityEnd) + filter + '\\n        ' + manifest.slice(activityEnd);
fs.writeFileSync(manifestPath, updated, 'utf8');

if (!fs.readFileSync(manifestPath, 'utf8').includes('android:scheme="hoviyatadmin"')) {
  throw new Error('Failed to install HOVIYAT Admin recovery deep link.');
}
console.log('[HOVIYAT_ADMIN] Native recovery deep link registered: hoviyatadmin://auth-callback');
