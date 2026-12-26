import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const src = fs.readFileSync(path.join(process.cwd(), "scripts/patch-android-branding.mjs"), "utf8");
for (const token of [
  "mipmap-anydpi-v26",
  "mipmap-anydpi-v21",
  "legacyV21Dir",
  "app_name",
  "هویت",
  "mipmap-anydpi",
  "ic_launcher_round.xml",
  "hoviyat_launcher_foreground.xml",
  "hoviyat_launcher_monochrome.xml",
  "hoviyat_launcher_background",
  "monochrome android:drawable",
  "Stale Capacitor launcher asset remains",
  "mipmap-(mdpi|hdpi|xhdpi|xxhdpi|xxxhdpi)",
  "@mipmap/ic_launcher",
  "@mipmap/ic_launcher_round",
  "#F45A00",
  "#FFFFFF"
]) assert.ok(src.includes(token), `Android branding is missing required resource: ${token}`);
console.log("✅ Android legacy/adaptive launcher branding source audit passed");
