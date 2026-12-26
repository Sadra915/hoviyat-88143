#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const androidRoot = path.resolve("android/app/src/main");
const res = path.join(androidRoot, "res");
const manifestPath = path.join(androidRoot, "AndroidManifest.xml");
if (!fs.existsSync(manifestPath)) {
  throw new Error(`AndroidManifest.xml not found: ${manifestPath}`);
}

const legacyDir = path.join(res, "mipmap-anydpi");
const legacyV21Dir = path.join(res, "mipmap-anydpi-v21");
const adaptiveDir = path.join(res, "mipmap-anydpi-v26");
const drawableDir = path.join(res, "drawable");
const valuesDir = path.join(res, "values");
for (const dir of [legacyDir, legacyV21Dir, adaptiveDir, drawableDir, valuesDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

// Legacy VectorDrawable used on Android versions before adaptive icons.
const legacyVector = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="512dp"
    android:height="512dp"
    android:viewportWidth="512"
    android:viewportHeight="512">
    <path android:fillColor="#F45A00"
        android:pathData="M112,0 H400 C462,0 512,50 512,112 V400 C512,462 462,512 400,512 H112 C50,512 0,462 0,400 V112 C0,50 50,0 112,0 Z" />
    <path android:fillColor="#FFFFFF"
        android:pathData="M256,70 C157,70 77,146 77,240 C77,297 107,348 154,379 L137,428 C133,440 146,450 157,444 L221,406 C233,409 244,410 256,410 C355,410 435,334 435,240 C435,146 355,70 256,70 Z" />
    <path android:fillColor="#F45A00"
        android:pathData="M202,228 V198 C202,168 226,144 256,144 C286,144 310,168 310,198 V228 H282 V198 C282,183 271,172 256,172 C241,172 230,183 230,198 V228 Z" />
    <path android:fillColor="#F45A00"
        android:pathData="M202,215 H310 C326,215 338,227 338,243 V325 C338,341 326,353 310,353 H202 C186,353 174,341 174,325 V243 C174,227 186,215 202,215 Z" />
    <path android:fillColor="#FFFFFF"
        android:pathData="M256,254 C244,254 234,264 234,276 C234,285 239,292 247,296 V316 H265 V296 C273,292 278,285 278,276 C278,264 268,254 256,254 Z" />
</vector>
`;

// Adaptive foreground contains only the white chat mark and orange lock;
// the launcher paints the orange background as a separate adaptive layer.
const foregroundVector = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="512"
    android:viewportHeight="512">
    <group android:pivotX="256" android:pivotY="256" android:scaleX="0.88" android:scaleY="0.88">
        <path android:fillColor="#FFFFFF"
            android:pathData="M256,70 C157,70 77,146 77,240 C77,297 107,348 154,379 L137,428 C133,440 146,450 157,444 L221,406 C233,409 244,410 256,410 C355,410 435,334 435,240 C435,146 355,70 256,70 Z" />
        <path android:fillColor="#F45A00"
            android:pathData="M202,228 V198 C202,168 226,144 256,144 C286,144 310,168 310,198 V228 H282 V198 C282,183 271,172 256,172 C241,172 230,183 230,198 V228 Z" />
        <path android:fillColor="#F45A00"
            android:pathData="M202,215 H310 C326,215 338,227 338,243 V325 C338,341 326,353 310,353 H202 C186,353 174,341 174,325 V243 C174,227 186,215 202,215 Z" />
        <path android:fillColor="#FFFFFF"
            android:pathData="M256,254 C244,254 234,264 234,276 C234,285 239,292 247,296 V316 H265 V296 C273,292 278,285 278,276 C278,264 268,254 256,254 Z" />
    </group>
</vector>
`;

const monochromeVector = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="512"
    android:viewportHeight="512">
    <path android:fillColor="#FFFFFF"
        android:pathData="M256,70 C157,70 77,146 77,240 C77,297 107,348 154,379 L137,428 C133,440 146,450 157,444 L221,406 C233,409 244,410 256,410 C355,410 435,334 435,240 C435,146 355,70 256,70 Z" />
    <path android:fillColor="#FFFFFF"
        android:pathData="M202,228 V198 C202,168 226,144 256,144 C286,144 310,168 310,198 V228 H282 V198 C282,183 271,172 256,172 C241,172 230,183 230,198 V228 Z" />
    <path android:fillColor="#FFFFFF"
        android:pathData="M202,215 H310 C326,215 338,227 338,243 V325 C338,341 326,353 310,353 H202 C186,353 174,341 174,325 V243 C174,227 186,215 202,215 Z" />
</vector>
`;

const adaptiveIcon = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/hoviyat_launcher_background" />
    <foreground android:drawable="@drawable/hoviyat_launcher_foreground" />
    <monochrome android:drawable="@drawable/hoviyat_launcher_monochrome" />
</adaptive-icon>
`;
const colors = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="hoviyat_launcher_background">#F45A00</color>
</resources>
`;

for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
  fs.writeFileSync(path.join(legacyDir, name), legacyVector, "utf8");
  // Override the more-specific Capacitor API 21 vector resources too.
  fs.writeFileSync(path.join(legacyV21Dir, name), legacyVector, "utf8");
  fs.writeFileSync(path.join(adaptiveDir, name), adaptiveIcon, "utf8");
}
fs.writeFileSync(path.join(drawableDir, "hoviyat_launcher_foreground.xml"), foregroundVector, "utf8");
fs.writeFileSync(path.join(drawableDir, "hoviyat_launcher_monochrome.xml"), monochromeVector, "utf8");
fs.writeFileSync(path.join(valuesDir, "hoviyat_launcher_colors.xml"), colors, "utf8");

// Capacitor's stock density PNGs contain its default mark. Prefer the HOVIYAT
// vector resources for every supported Android API instead of shipping stale PNG fallbacks.
for (const entry of fs.readdirSync(res, { withFileTypes: true })) {
  if (!entry.isDirectory() || !/^mipmap-(mdpi|hdpi|xhdpi|xxhdpi|xxxhdpi)(-v\\d+)?$/.test(entry.name)) continue;
  const densityDir = path.join(res, entry.name);
  for (const file of ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png", "ic_launcher_background.png"]) {
    const target = path.join(densityDir, file);
    if (fs.existsSync(target)) fs.rmSync(target);
  }
}

// The Android launcher label is independent of the web document title.
const stringsPath = path.join(valuesDir, "strings.xml");
let stringsXml = fs.existsSync(stringsPath)
  ? fs.readFileSync(stringsPath, "utf8")
  : '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n';
if (/<string\s+name="app_name">[\s\S]*?<\/string>/.test(stringsXml)) {
  stringsXml = stringsXml.replace(/<string\s+name="app_name">[\s\S]*?<\/string>/, '<string name="app_name">هویت</string>');
} else {
  stringsXml = stringsXml.replace('</resources>', '    <string name="app_name">هویت</string>\n</resources>');
}
fs.writeFileSync(stringsPath, stringsXml, "utf8");

let manifest = fs.readFileSync(manifestPath, "utf8");
manifest = manifest.replace(/android:icon="[^"]+"/, 'android:icon="@mipmap/ic_launcher"');
manifest = manifest.replace(/android:label="[^"]+"/, 'android:label="@string/app_name"');
if (!manifest.includes('android:label="@string/app_name"')) {
  manifest = manifest.replace(/<application\b([^>]*)>/, (whole, attrs) =>
    `<application${attrs} android:label="@string/app_name">`
  );
}
manifest = manifest.replace(/android:roundIcon="[^"]+"/, 'android:roundIcon="@mipmap/ic_launcher_round"');
if (!manifest.includes('android:icon="@mipmap/ic_launcher"')) {
  throw new Error("Could not configure the Android launcher icon resource.");
}
if (!manifest.includes('android:roundIcon="@mipmap/ic_launcher_round"')) {
  manifest = manifest.replace(/<application\b([^>]*)>/, (whole, attrs) =>
    `<application${attrs} android:roundIcon="@mipmap/ic_launcher_round">`
  );
}
fs.writeFileSync(manifestPath, manifest, "utf8");

for (const resource of [
  path.join(legacyDir, "ic_launcher.xml"),
  path.join(legacyDir, "ic_launcher_round.xml"),
  path.join(legacyV21Dir, "ic_launcher.xml"),
  path.join(legacyV21Dir, "ic_launcher_round.xml"),
  path.join(adaptiveDir, "ic_launcher.xml"),
  path.join(adaptiveDir, "ic_launcher_round.xml"),
  path.join(drawableDir, "hoviyat_launcher_foreground.xml"),
  path.join(drawableDir, "hoviyat_launcher_monochrome.xml"),
  path.join(valuesDir, "hoviyat_launcher_colors.xml"),
  path.join(valuesDir, "strings.xml")
]) {
  if (!fs.existsSync(resource)) throw new Error(`Missing generated launcher resource: ${resource}`);
}
for (const entry of fs.readdirSync(res, { withFileTypes: true })) {
  if (!entry.isDirectory() || !/^mipmap-(mdpi|hdpi|xhdpi|xxhdpi|xxxhdpi)(-v\\d+)?$/.test(entry.name)) continue;
  for (const file of ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png", "ic_launcher_background.png"]) {
    if (fs.existsSync(path.join(res, entry.name, file))) {
      throw new Error(`Stale Capacitor launcher asset remains: ${entry.name}/${file}`);
    }
  }
}

console.log("✅ HOVIYAT vector, adaptive and monochrome Android launcher icons generated.");
