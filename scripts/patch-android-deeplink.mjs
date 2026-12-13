#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const manifestPath = path.resolve("android/app/src/main/AndroidManifest.xml");
if (!fs.existsSync(manifestPath)) {
  throw new Error(`AndroidManifest.xml not found: ${manifestPath}`);
}

let xml = fs.readFileSync(manifestPath, "utf8");
const scheme = "ir.hoviyat.app";
const marker = `android:scheme="${scheme}"`;

if (xml.includes(marker)) {
  console.log("Deep-link intent filter already exists; no change needed.");
  process.exit(0);
}

const activityPattern = /<activity\b(?=[^>]*android:name=["'][^"']*MainActivity[^"']*["'])[^>]*>[\s\S]*?<\/activity>/m;
const match = xml.match(activityPattern);
if (!match) {
  throw new Error("Could not find the Capacitor MainActivity in AndroidManifest.xml");
}

let activity = match[0];
const filter = [
  "            <intent-filter>",
  '                <action android:name="android.intent.action.VIEW" />',
  '                <category android:name="android.intent.category.DEFAULT" />',
  '                <category android:name="android.intent.category.BROWSABLE" />',
  '                <data android:scheme="ir.hoviyat.app" android:host="auth" android:path="/oauth" />',
  "            </intent-filter>",
].join("\n");

activity = activity.replace("</activity>", `${filter}\n        </activity>`);
xml = xml.replace(match[0], activity);
fs.writeFileSync(manifestPath, xml, "utf8");
console.log("Added Hoviyat OAuth deep-link filter: ir.hoviyat.app://auth/oauth");
