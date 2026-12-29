#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const javaRoot=path.resolve('android/app/src/main/java');
if(!fs.existsSync(javaRoot)) throw new Error('Generated Android Java source was not found.');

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
if(!mainActivityPath) throw new Error('Capacitor MainActivity.java was not found.');
let source=fs.readFileSync(mainActivityPath,'utf8');
const packageLine=source.match(/^package\s+([A-Za-z0-9_.]+);/m)?.[0];
if(!packageLine) throw new Error('MainActivity package declaration missing.');

const packageName=source.match(/^package\s+([A-Za-z0-9_.]+);/m)?.[1];
if(!packageName) throw new Error('MainActivity package name is invalid.');
const securityPluginPath=path.join(path.dirname(mainActivityPath),'HoviyatSecurityPlugin.java');
const securityPluginSource=[
  'package '+packageName+';',
  '',
  'import android.app.Activity;',
  'import android.view.Window;',
  'import android.view.WindowManager;',
  'import com.getcapacitor.JSObject;',
  'import com.getcapacitor.Plugin;',
  'import com.getcapacitor.PluginCall;',
  'import com.getcapacitor.PluginMethod;',
  'import com.getcapacitor.annotation.CapacitorPlugin;',
  '',
  '@CapacitorPlugin(name = "HoviyatSecurity")',
  'public class HoviyatSecurityPlugin extends Plugin {',
  '    @PluginMethod',
  '    public void setScreenshotProtection(PluginCall call) {',
  '        Boolean enabled = call.getBoolean("enabled");',
  '        if (enabled == null) {',
  '            call.reject("enabled must be a boolean.");',
  '            return;',
  '        }',
  '        Activity activity = getActivity();',
  '        if (activity == null) {',
  '            call.reject("HOVIYAT_ACTIVITY_UNAVAILABLE");',
  '            return;',
  '        }',
  '        activity.runOnUiThread(() -> {',
  '            Window window = activity.getWindow();',
  '            int secureFlag = WindowManager.LayoutParams.FLAG_SECURE;',
  '            if (enabled) window.addFlags(secureFlag);',
  '            else window.clearFlags(secureFlag);',
  '            boolean active = (window.getAttributes().flags & secureFlag) != 0;',
  '            JSObject result = new JSObject();',
  '            result.put("enabled", active);',
  '            result.put("nativeProtected", true);',
  '            call.resolve(result);',
  '        });',
  '    }',
  '',
  '    @PluginMethod',
  '    public void getScreenshotProtection(PluginCall call) {',
  '        Activity activity = getActivity();',
  '        if (activity == null) {',
  '            call.reject("HOVIYAT_ACTIVITY_UNAVAILABLE");',
  '            return;',
  '        }',
  '        activity.runOnUiThread(() -> {',
  '            int secureFlag = WindowManager.LayoutParams.FLAG_SECURE;',
  '            boolean active = (activity.getWindow().getAttributes().flags & secureFlag) != 0;',
  '            JSObject result = new JSObject();',
  '            result.put("enabled", active);',
  '            result.put("nativeProtected", true);',
  '            call.resolve(result);',
  '        });',
  '    }',
  '}',
  ''
].join('\n');
fs.writeFileSync(securityPluginPath,securityPluginSource,'utf8');

const manifestPath=path.resolve('android/app/src/main/AndroidManifest.xml');
if(!fs.existsSync(manifestPath)) throw new Error('AndroidManifest.xml was not found for overlay protection.');
let manifest=fs.readFileSync(manifestPath,'utf8');
const overlayPermission='<uses-permission android:name="android.permission.HIDE_OVERLAY_WINDOWS" />';
if(!manifest.includes(overlayPermission)){
  const manifestRoot=manifest.match(/<manifest\\b[^>]*>/)?.[0];
  if(!manifestRoot) throw new Error('Android manifest root element is missing.');
  manifest=manifest.replace(manifestRoot,manifestRoot+'\\n    '+overlayPermission);
  fs.writeFileSync(manifestPath,manifest,'utf8');
}
if(!manifest.includes(overlayPermission)) throw new Error('Android overlay protection permission was not installed.');

const imports=[
  'import android.graphics.Color;',
  'import android.os.Build;',
  'import android.os.Bundle;',
  'import android.view.View;',
  'import android.view.WindowInsets;',
  'import android.view.WindowInsetsController;',
  'import android.view.WindowManager;'
];
for(const line of imports){
  if(!source.includes(line)){
    source=source.replace(packageLine,packageLine+'\n\n'+imports.filter(x=>!source.includes(x)).join('\n'));
    break;
  }
}

const onCreateMarker='super.onCreate(savedInstanceState);';
const securityRegistration='registerPlugin(HoviyatSecurityPlugin.class);';
const nativeMethods=[
  '    private void applyHoviyatImmersiveMode() {',
  '        if (isFinishing() || isDestroyed()) return;',
  '        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {',
  '            getWindow().setDecorFitsSystemWindows(false);',
  '            getWindow().setStatusBarColor(Color.TRANSPARENT);',
  '            getWindow().setNavigationBarColor(Color.TRANSPARENT);',
  '            getWindow().getDecorView().setSystemUiVisibility(',
  '                View.SYSTEM_UI_FLAG_LAYOUT_STABLE',
  '                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN',
  '                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION',
  '            );',
  '            WindowInsetsController controller = getWindow().getInsetsController();',
  '            if (controller != null) {',
  '                controller.setSystemBarsBehavior(',
  '                    WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE',
  '                );',
  '                controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());',
  '            }',
  '        } else {',
  '            int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE',
  '                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN',
  '                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION',
  '                | View.SYSTEM_UI_FLAG_FULLSCREEN',
  '                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION',
  '                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;',
  '            getWindow().getDecorView().setSystemUiVisibility(flags);',
  '        }',
  '    }',
  '',
  '    @Override',
  '    public void onResume() {',
  '        super.onResume();',
  '        applyHoviyatImmersiveMode();',
  '    }',
  '',
  '    @Override',
  '    public void onWindowFocusChanged(boolean hasFocus) {',
  '        super.onWindowFocusChanged(hasFocus);',
  '        if (hasFocus) applyHoviyatImmersiveMode();',
  '    }'
].join('\n');
const classClose=source.lastIndexOf('}');
if(classClose<0) throw new Error('MainActivity class closing brace missing.');
if(!source.includes('private void applyHoviyatImmersiveMode()')){
  source=source.slice(0,classClose)+nativeMethods+'\n'+source.slice(classClose);
}
if(source.includes(onCreateMarker)){
  // Existing custom MainActivity: register before BridgeActivity creates the bridge.
  if(!source.includes(securityRegistration)){
    source=source.replace(onCreateMarker,securityRegistration+'\n        '+onCreateMarker);
  }
  if(!source.includes('getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)')){
    source=source.replace(onCreateMarker,onCreateMarker+'\n        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);');
  }
  if(!source.includes('applyHoviyatImmersiveMode();')){
    source=source.replace(onCreateMarker,onCreateMarker+'\n        applyHoviyatImmersiveMode();');
  }
} else {
  // Capacitor's default MainActivity is often an empty subclass; create its bootstrap.
  const activityClose=source.lastIndexOf('}');
  if(activityClose<0) throw new Error('MainActivity class closing brace missing.');
  const bootstrap=[
    '    @Override',
    '    public void onCreate(Bundle savedInstanceState) {',
    '        '+securityRegistration,
    '        super.onCreate(savedInstanceState);',
    '        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);',
    '        applyHoviyatImmersiveMode();',
    '    }'
  ].join('\n');
  source=source.slice(0,activityClose)+bootstrap+'\n'+source.slice(activityClose);
}

if(!source.includes(securityRegistration)||!source.includes('super.onCreate(savedInstanceState);')){
  throw new Error('HOVIYAT security plugin bootstrap was not added to MainActivity.');
}

for(const token of [
  'WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE',
  'WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars()',
  'View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY',
  'getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)',
  'public void onWindowFocusChanged(boolean hasFocus)'
]){
  if(!source.includes(token)) throw new Error('Immersive Android shell missing '+token);
}
for(const token of [
  '@CapacitorPlugin(name = "HoviyatSecurity")',
  'WindowManager.LayoutParams.FLAG_SECURE',
  'setScreenshotProtection(PluginCall call)',
  'getScreenshotProtection(PluginCall call)'
]){
  if(!securityPluginSource.includes(token)) throw new Error('HOVIYAT native screenshot protection plugin missing '+token);
}
if(!source.includes(securityRegistration)||!fs.existsSync(securityPluginPath)){
  throw new Error('HOVIYAT native screenshot protection plugin was not registered.');
}

fs.writeFileSync(mainActivityPath,source,'utf8');
console.log('HOVIYAT Android Activity now enforces FLAG_SECURE through HoviyatSecurityPlugin and restores immersive mode on focus.');
