#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const androidRoot = path.join(root, "android", "app", "src", "main");
const manifestPath = path.join(androidRoot, "AndroidManifest.xml");
const drawableDir = path.join(androidRoot, "res", "drawable");
const vectorPath = path.join(drawableDir, "hoviyat_launcher.xml");

if (!fs.existsSync(manifestPath)) {
  throw new Error(`AndroidManifest.xml not found: ${manifestPath}`);
}
fs.mkdirSync(drawableDir, { recursive: true });

const vector = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="512dp"
    android:height="512dp"
    android:viewportWidth="512"
    android:viewportHeight="512">
    <path
        android:fillColor="#F45A00"
        android:pathData="M112,0 H400 C462,0 512,50 512,112 V400 C512,462 462,512 400,512 H112 C50,512 0,462 0,400 V112 C0,50 50,0 112,0 Z" />
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M256,70 C157,70 77,146 77,240 C77,297 107,348 154,379 L137,428 C133,440 146,450 157,444 L221,406 C233,409 244,410 256,410 C355,410 435,334 435,240 C435,146 355,70 256,70 Z" />
    <path
        android:fillColor="#F45A00"
        android:pathData="M202,228 V198 C202,168 226,144 256,144 C286,144 310,168 310,198 V228 H282 V198 C282,183 271,172 256,172 C241,172 230,183 230,198 V228 Z" />
    <path
        android:fillColor="#F45A00"
        android:pathData="M202,215 H310 C326,215 338,227 338,243 V325 C338,341 326,353 310,353 H202 C186,353 174,341 174,325 V243 C174,227 186,215 202,215 Z" />
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M256,254 C244,254 234,264 234,276 C234,285 239,292 247,296 V316 H265 V296 C273,292 278,285 278,276 C278,264 268,254 256,254 Z" />
</vector>
`;
fs.writeFileSync(vectorPath, vector, "utf8");

let manifest = fs.readFileSync(manifestPath, "utf8");
const before = manifest;
manifest = manifest.replace(/android:icon="@mipmap\/ic_launcher"/, 'android:icon="@drawable/hoviyat_launcher"');
manifest = manifest.replace(/android:roundIcon="@mipmap\/ic_launcher_round"/, 'android:roundIcon="@drawable/hoviyat_launcher"');
if (!manifest.includes('android:icon="@drawable/hoviyat_launcher"')) {
  throw new Error("Could not set the Android application launcher icon.");
}
if (!manifest.includes('android:roundIcon="@drawable/hoviyat_launcher"')) {
  // Some Capacitor templates omit roundIcon. Add it to the application element.
  manifest = manifest.replace(/<application\b([^>]*)>/, (whole, attrs) =>
    `<application${attrs} android:roundIcon="@drawable/hoviyat_launcher">`
  );
}
if (manifest !== before) fs.writeFileSync(manifestPath, manifest, "utf8");
if (!manifest.includes('android:icon="@drawable/hoviyat_launcher"') ||
    !manifest.includes('android:roundIcon="@drawable/hoviyat_launcher"')) {
  throw new Error("Android launcher icon verification failed.");
}
console.log("✅ Android launcher and round icon use HOVIYAT official lock/chat vector.");
