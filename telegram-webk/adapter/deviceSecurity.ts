import {Capacitor,registerPlugin} from '@capacitor/core';
import {hoviyatSupabase} from './supabaseClient';

type NativeProtectionResult={enabled:boolean;nativeProtected:boolean};
type ScreenshotState={enabled:boolean;nativeProtected:boolean;warning?:string};
type HoviyatSecurityPlugin={
  setScreenshotProtection(options:{enabled:boolean}):Promise<NativeProtectionResult>;
  getScreenshotProtection():Promise<NativeProtectionResult>;
};

const nativeSecurity=registerPlugin<HoviyatSecurityPlugin>('HoviyatSecurity');
let preferredEnabled=false;
const sensitiveSurfaces=new Set<string>();
let browserFallbackEnabled=false;
let fallbackNode:HTMLDivElement|null=null;
let fallbackListenersInstalled=false;

function updateBrowserFallback():void {
  if(typeof document==='undefined'||typeof window==='undefined') return;
  const shouldCover=browserFallbackEnabled&&(
    document.visibilityState==='hidden'||!document.hasFocus()
  );
  if(shouldCover) {
    if(!fallbackNode&&document.body) {
      fallbackNode=document.createElement('div');
      fallbackNode.setAttribute('aria-hidden','true');
      fallbackNode.dataset.hoviyatPrivacyShield='true';
      fallbackNode.style.cssText=[
        'position:fixed','inset:0','z-index:2147483647','pointer-events:none',
        'background:rgba(16,18,24,.94)','backdrop-filter:blur(32px)',
        '-webkit-backdrop-filter:blur(32px)'
      ].join(';');
      document.body.appendChild(fallbackNode);
    }
  } else if(fallbackNode) {
    fallbackNode.remove();
    fallbackNode=null;
  }
}

function ensureBrowserFallbackListeners():void {
  if(fallbackListenersInstalled||typeof window==='undefined'||typeof document==='undefined') return;
  fallbackListenersInstalled=true;
  window.addEventListener('blur',updateBrowserFallback);
  window.addEventListener('focus',updateBrowserFallback);
  document.addEventListener('visibilitychange',updateBrowserFallback);
  window.addEventListener('pagehide',updateBrowserFallback);
  window.addEventListener('pageshow',updateBrowserFallback);
}

let protectionApplyQueue=Promise.resolve();

function applyProtectionSerial(enabled:boolean):Promise<NativeProtectionResult> {
  const pending=protectionApplyQueue.then(():Promise<NativeProtectionResult>=>applyProtection(enabled));
  protectionApplyQueue=pending.then(():void=>undefined,(_error:unknown):void=>undefined);
  return pending;
}

async function applyProtection(enabled:boolean):Promise<NativeProtectionResult> {
  const platform=Capacitor.getPlatform();
  if(platform==='android') {
    const result=await nativeSecurity.setScreenshotProtection({enabled});
    if(result?.nativeProtected!==true||Boolean(result.enabled)!==enabled) {
      throw new Error('HOVIYAT_NATIVE_SCREEN_PROTECTION_NOT_CONFIRMED');
    }
    browserFallbackEnabled=false;
    updateBrowserFallback();
    return {enabled,nativeProtected:true};
  }

  // Browser fallback only obscures the app when it loses focus or is hidden.
  // Browsers cannot reliably block screenshots or screen recording.
  browserFallbackEnabled=enabled;
  ensureBrowserFallbackListeners();
  updateBrowserFallback();
  return {enabled,nativeProtected:false};
}

async function currentUserId():Promise<string> {
  const {data,error}=await hoviyatSupabase.auth.getUser();
  if(error) throw error;
  if(!data.user?.id) throw new Error('HOVIYAT_AUTH_REQUIRED');
  return data.user.id;
}

export async function getScreenshotShieldState():Promise<ScreenshotState> {
  const uid=await currentUserId();
  const {data,error}=await hoviyatSupabase.from('security_settings')
    .select('screenshot_shield').eq('uid',uid).maybeSingle();
  if(error) throw error;
  preferredEnabled=Boolean(data?.screenshot_shield);
  const applied=await applyProtectionSerial(preferredEnabled||sensitiveSurfaces.size>0);
  return {enabled:preferredEnabled,nativeProtected:applied.nativeProtected};
}

/**
 * Called before the messenger UI is mounted. If the preference cannot be loaded,
 * fail closed for this launch and keep the fallback shield active.
 */
export async function initializeDeviceSecurity():Promise<ScreenshotState> {
  try {
    return await getScreenshotShieldState();
  } catch(error) {
    preferredEnabled=true;
    const message=error instanceof Error?error.message:String(error);
    try {
      const applied=await applyProtectionSerial(true);
      return {enabled:true,nativeProtected:applied.nativeProtected,warning:message};
    } catch {
      browserFallbackEnabled=true;
      ensureBrowserFallbackListeners();
      updateBrowserFallback();
      return {enabled:true,nativeProtected:false,warning:message};
    }
  }
}

export async function setScreenshotShield(enabled:boolean):Promise<ScreenshotState> {
  if(typeof enabled!=='boolean') throw new Error('HOVIYAT_INVALID_SCREENSHOT_SETTING');
  const uid=await currentUserId();
  const {data:previousRow,error:readError}=await hoviyatSupabase.from('security_settings')
    .select('screenshot_shield').eq('uid',uid).maybeSingle();
  if(readError) throw readError;
  const previous=Boolean(previousRow?.screenshot_shield);
  const applied=await applyProtectionSerial(enabled||sensitiveSurfaces.size>0);
  const {error:saveError}=await hoviyatSupabase.from('security_settings')
    .upsert({uid,screenshot_shield:enabled},{onConflict:'uid'});
  if(saveError) {
    try { await applyProtectionSerial(previous||sensitiveSurfaces.size>0); } catch { /* retain the strictest available fallback */ }
    throw saveError;
  }
  preferredEnabled=enabled;
  return {enabled,nativeProtected:applied.nativeProtected};
}

/** Force secure-window protection while a designated sensitive surface is open. */
export async function setSensitiveSurfaceProtection(surfaceId:string,active:boolean):Promise<NativeProtectionResult> {
  if(typeof surfaceId!=='string'||!surfaceId.trim()||surfaceId.length>80||typeof active!=='boolean') {
    throw new Error('HOVIYAT_INVALID_SENSITIVE_SURFACE');
  }
  if(active) sensitiveSurfaces.add(surfaceId);
  else sensitiveSurfaces.delete(surfaceId);
  return applyProtectionSerial(preferredEnabled||sensitiveSurfaces.size>0);
}

hoviyatSupabase.auth.onAuthStateChange((_event:string,session:{user?:unknown}|null):void=>{
  if(!session?.user) {
    preferredEnabled=false;
    sensitiveSurfaces.clear();
    void applyProtectionSerial(false).catch((_error:unknown):void=>undefined);
  }
});
