import assert from 'node:assert/strict';
import fs from 'node:fs';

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
console.log('ANDROID NATIVE IMMERSIVE SHELL AUDIT PASS');
