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

const imports=[
  'import android.graphics.Color;',
  'import android.os.Build;',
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
if(!source.includes(onCreateMarker)) throw new Error('MainActivity onCreate anchor missing.');
if(!source.includes('applyHoviyatImmersiveMode();')){
  source=source.replace(onCreateMarker,onCreateMarker+'\n        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);\n        applyHoviyatImmersiveMode();');
}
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
for(const token of [
  'WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE',
  'WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars()',
  'View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY',
  'getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)',
  'public void onWindowFocusChanged(boolean hasFocus)'
]){
  if(!source.includes(token)) throw new Error('Immersive Android shell missing '+token);
}
fs.writeFileSync(mainActivityPath,source,'utf8');
console.log('HOVIYAT Android Activity now hides system bars with swipe-to-reveal and restores immersive mode on focus.');
