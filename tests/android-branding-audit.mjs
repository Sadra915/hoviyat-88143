import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const src = fs.readFileSync(path.join(process.cwd(), "scripts/patch-android-branding.mjs"), "utf8");
assert.ok(src.includes("hoviyat_launcher.xml"), "Android vector launcher drawable must be generated");
assert.ok(src.includes('android:icon="@drawable/hoviyat_launcher"'), "Android app icon must be patched");
assert.ok(src.includes('android:roundIcon="@drawable/hoviyat_launcher"'), "Android round icon must be patched");
assert.ok(src.includes("#F45A00"), "Android icon must use the HOVIYAT orange palette");
assert.ok(src.includes("#FFFFFF"), "Android icon must include the white chat bubble");
console.log("✅ Android launcher branding source audit passed");
