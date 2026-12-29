import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const script=fs.readFileSync(new URL('../scripts/patch-android-native-shell.mjs',import.meta.url),'utf8');
for(const token of [
  'WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE',
  'WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars()',
  'View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY',
  'public void onResume()',
  'public void onWindowFocusChanged(boolean hasFocus)',
  'SOFT_INPUT_ADJUST_RESIZE',
  'setDecorFitsSystemWindows(false)',
  'setStatusBarColor(Color.TRANSPARENT)',
  'setNavigationBarColor(Color.TRANSPARENT)',
  'SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN',
  'SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION'
]) assert.ok(script.includes(token),'Native immersive shell missing '+token);
const javaRoot=path.resolve('android/app/src/main/java');
function walk(dir){
  const files=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    const full=path.join(dir,entry.name);
    if(entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}
const mainActivityPath=walk(javaRoot).find(file=>path.basename(file)==='MainActivity.java');
assert.ok(mainActivityPath,'Generated Capacitor MainActivity must exist before native shell audit.');
const pluginPath=path.join(path.dirname(mainActivityPath),'HoviyatSecurityPlugin.java');
assert.ok(fs.existsSync(pluginPath),'HOVIYAT native screenshot protection plugin source must be generated.');
const mainActivity=fs.readFileSync(mainActivityPath,'utf8');
const plugin=fs.readFileSync(pluginPath,'utf8');
const manifestPath=path.resolve('android/app/src/main/AndroidManifest.xml');
assert.ok(fs.existsSync(manifestPath),'AndroidManifest.xml must exist for overlay protections.');
const manifest=fs.readFileSync(manifestPath,'utf8');
assert.ok(manifest.includes('android.permission.HIDE_OVERLAY_WINDOWS'),'Android must request HIDE_OVERLAY_WINDOWS to mitigate obscuring overlays and tapjacking.');
assert.ok(mainActivity.includes('registerPlugin(HoviyatSecurityPlugin.class)'),'MainActivity must register HoviyatSecurityPlugin before the Capacitor bridge starts.');
assert.ok(plugin.includes('@CapacitorPlugin(name = "HoviyatSecurity")'),'native security plugin must be discoverable by Capacitor.');
assert.ok(plugin.includes('WindowManager.LayoutParams.FLAG_SECURE')&&plugin.includes('window.addFlags(secureFlag)')&&plugin.includes('window.clearFlags(secureFlag)'),'native screenshot setting must actually toggle Android FLAG_SECURE.');
assert.ok(plugin.includes('result.put("nativeProtected", true)')&&plugin.includes('result.put("enabled", active)'),'native bridge must confirm the system flag rather than trusting a UI toggle.');

console.log('ANDROID NATIVE IMMERSIVE SHELL AUDIT PASS');
