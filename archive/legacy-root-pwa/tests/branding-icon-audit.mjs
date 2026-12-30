import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const distMode = process.argv.includes("--dist");
const prefix = distMode ? "dist-app" : ".";
const read = (file) => fs.readFileSync(path.join(root, prefix, file), "utf8");

const html = read("index.html");
const manifest = JSON.parse(read("manifest.json"));
const sw = read("service-worker.js");
const icon = read("assets/icons/hoviyat-lock-logo.svg");
const iconPath = path.join(root, prefix, "assets/icons/hoviyat-lock-logo.svg");

assert.ok(fs.existsSync(iconPath), "official HOVIYAT SVG must be included in the app bundle");
assert.ok(html.includes('rel="icon" href="./assets/icons/hoviyat-lock-logo.svg"'), "browser favicon must use the official HOVIYAT logo");
assert.ok(html.includes('<img src="./assets/icons/hoviyat-lock-logo.svg" alt="لوگوی هویت">'), "welcome screen must use the official HOVIYAT logo");
assert.ok(html.includes('rel="apple-touch-icon" href="./assets/icons/icon-192.png"'), "Apple touch fallback must remain a supported raster image");
assert.equal(manifest.name, "هویت");
assert.equal(manifest.short_name, "هویت");
assert.ok(manifest.icons.some((entry) => entry.src.includes("hoviyat-lock-logo.svg") && entry.type === "image/svg+xml" && entry.sizes === "any"), "PWA manifest must expose the scalable HOVIYAT logo");
assert.ok(sw.includes("hoviyat-economy-push-v3"), "service worker cache must be bumped for the new branding");
assert.ok(sw.includes('icon: payload.icon || "./assets/icons/hoviyat-lock-logo.svg"'), "push notification icon must use the official logo");
assert.ok(icon.includes("#F45A00"), "official icon must use the HOVIYAT orange palette");
assert.ok(icon.includes("<title id=\"title\">HOVIYAT"), "official icon must be labelled HOVIYAT");

console.log(distMode ? "✅ Generated PWA branding audit passed" : "✅ Source branding audit passed");
