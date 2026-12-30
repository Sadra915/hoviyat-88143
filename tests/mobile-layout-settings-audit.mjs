import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root=process.cwd();
const html=fs.readFileSync(path.join(root,"index.html"),"utf8");
const app=fs.readFileSync(path.join(root,"js/app.js"),"utf8");
const layout=fs.readFileSync(path.join(root,"css/hoviyat-edge-to-edge-fix.css"),"utf8");
const migration=fs.readFileSync(path.join(root,"supabase/migrations/20261226141644_hoviyat_app_preferences_theme.sql"),"utf8");

assert.ok(html.includes('href="./css/hoviyat-edge-to-edge-fix.css"'),"final mobile layout CSS must load after legacy overrides");
assert.ok(html.indexOf('href="./css/hoviyat-edge-to-edge-fix.css"')>html.indexOf('href="./css/hoviyat-v9-bugfix.css"'),"final layout correction must be last in CSS cascade");
assert.match(layout,/#appShell > \.bottom-nav\s*\{[^}]*position:\s*relative\s*!important/s,"bottom navigation must remain in document flow");
assert.match(layout,/#appShell > \.bottom-nav\s*\{[^}]*env\(safe-area-inset-bottom/s,"bottom navigation must respect the OS bottom safe area");
assert.match(layout,/#appShell > \.topbar\s*\{[^}]*env\(safe-area-inset-top/s,"top bar must respect the OS top safe area");
assert.match(layout,/\.settings-list\s*\{[^}]*padding-bottom:\s*24px/s,"settings list must not reserve the old 120px blank space");
assert.ok(app.includes("async function loadAndApplyAppPreferences"),"preferences must load after authentication");
assert.ok(app.includes("applyAppPreferences(await getAppPrefs())"),"saved chat/network settings must apply immediately after save");
assert.ok(app.includes('root.dataset.enterToSend'),"Enter-to-send must have a runtime preference");
assert.ok(app.includes('root.dataset.bubbleStyle'),"bubble style must have a runtime preference");
assert.ok(app.includes('root.dataset.chatWallpaper'),"chat wallpaper must have a runtime preference");
assert.ok(app.includes('root.dataset.motion'),"motion selection must have a runtime preference");
assert.match(migration,/add column if not exists theme text not null default 'system'/i,"theme preference must exist in the database");
assert.match(migration,/theme in \('system','light','dark'\)/i,"theme preference must be constrained to allowed values");
assert.ok(app.includes('dataset.themePreference||localStorage.getItem("hoviyat_theme")'),"appearance selector must display the saved system/light/dark preference rather than the resolved current color");
assert.ok(app.includes('systemThemeMedia.addEventListener?.("change",syncSystemTheme)')&&app.includes('dataset.themePreference==="system"'),"system theme must follow OS appearance changes only while system mode is selected");
console.log("MOBILE-LAYOUT-SETTINGS AUDIT PASS");
