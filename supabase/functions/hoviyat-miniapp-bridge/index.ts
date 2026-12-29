import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const baseHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};

function response(status:number,body:Record<string,unknown>,origin?:string) {
  return new Response(JSON.stringify(body),{
    status,
    headers:{
      ...baseHeaders,
      ...(origin?{
        "Access-Control-Allow-Origin":origin,
        "Access-Control-Allow-Headers":"authorization,content-type",
        "Access-Control-Allow-Methods":"POST,OPTIONS",
      }:{}),
    },
  });
}

async function sha256(value:string):Promise<string> {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
}

const sdkSource = String.raw`(() => {
  const INIT = 'HOVIYAT_MINIAPP_INIT';
  let apiBase = '';
  let appOrigin = '';
  let parentOrigin = '';
  let token = '';
  let session = null;
  let readyResolve;
  let readyReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });

  function onMessage(event) {
    if (event.source !== window.parent || !event.data || event.data.type !== INIT) return;
    let referrerOrigin = '';
    try { referrerOrigin = new URL(document.referrer).origin; } catch {}
    if (!referrerOrigin || event.origin !== referrerOrigin) {
      readyReject(new Error('HOVIYAT_PARENT_ORIGIN_INVALID'));
      return;
    }
    const value = event.data;
    if (typeof value.apiBase !== 'string' || typeof value.token !== 'string'
      || typeof value.sessionId !== 'string' || typeof value.origin !== 'string') {
      readyReject(new Error('HOVIYAT_INIT_INVALID'));
      return;
    }
    if (location.origin !== value.origin) {
      readyReject(new Error('HOVIYAT_MINI_APP_ORIGIN_MISMATCH'));
      return;
    }
    apiBase = value.apiBase;
    appOrigin = value.origin;
    parentOrigin = event.origin;
    token = value.token;
    session = { id: value.sessionId, expiresAt: value.expiresAt, app: value.app };
    readyResolve(Object.freeze({
      app: value.app,
      sessionId: value.sessionId,
      expiresAt: value.expiresAt
    }));
  }

  window.addEventListener('message', onMessage);

  async function call(action, payload = {}) {
    await ready;
    const response = await fetch(apiBase, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token
      },
      body: JSON.stringify({ action, ...payload })
    });
    let result = {};
    try { result = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(result.message || result.error || 'HOVIYAT_MINI_APP_REQUEST_FAILED');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function postToHost(message) {
    if (!parentOrigin) throw new Error('HOVIYAT_PARENT_ORIGIN_UNAVAILABLE');
    window.parent.postMessage(message, parentOrigin);
  }

  let mainButtonHandler = null;
  let backButtonHandler = null;
  let mainButtonText = 'ادامه';
  let mainButtonVisible = false;
  let mainButtonEnabled = true;
  let backButtonVisible = false;

  const MainButton = Object.freeze({
    show() { mainButtonVisible = true; postToHost({ type: 'HOVIYAT_MINIAPP_MAIN_BUTTON', action: 'show', text: mainButtonText, enabled: mainButtonEnabled }); },
    hide() { mainButtonVisible = false; postToHost({ type: 'HOVIYAT_MINIAPP_MAIN_BUTTON', action: 'hide' }); },
    setText(text) { mainButtonText = String(text || '').slice(0, 40); if (mainButtonVisible) postToHost({ type: 'HOVIYAT_MINIAPP_MAIN_BUTTON', action: 'show', text: mainButtonText, enabled: mainButtonEnabled }); },
    enable() { mainButtonEnabled = true; if (mainButtonVisible) postToHost({ type: 'HOVIYAT_MINIAPP_MAIN_BUTTON', action: 'enable' }); },
    disable() { mainButtonEnabled = false; if (mainButtonVisible) postToHost({ type: 'HOVIYAT_MINIAPP_MAIN_BUTTON', action: 'disable' }); },
    onClick(handler) { mainButtonHandler = typeof handler === 'function' ? handler : null; },
    offClick(handler) { if (!handler || handler === mainButtonHandler) mainButtonHandler = null; }
  });

  const BackButton = Object.freeze({
    show() { backButtonVisible = true; postToHost({ type: 'HOVIYAT_MINIAPP_BACK_BUTTON', action: 'show' }); },
    hide() { backButtonVisible = false; postToHost({ type: 'HOVIYAT_MINIAPP_BACK_BUTTON', action: 'hide' }); },
    onClick(handler) { backButtonHandler = typeof handler === 'function' ? handler : null; },
    offClick(handler) { if (!handler || handler === backButtonHandler) backButtonHandler = null; }
  });

  window.addEventListener('message', event => {
    if (event.source !== window.parent || !parentOrigin || event.origin !== parentOrigin) return;
    if (event.data?.type === 'HOVIYAT_MINIAPP_MAIN_BUTTON_CLICK' && mainButtonEnabled) mainButtonHandler?.();
    if (event.data?.type === 'HOVIYAT_MINIAPP_BACK_BUTTON_CLICK') backButtonHandler?.();
  });

  const themeParams = Object.freeze({
    bg_color: '#ffffff', text_color: '#202124', hint_color: '#707579',
    link_color: '#f47721', button_color: '#f47721', button_text_color: '#ffffff',
    secondary_bg_color: '#f3f4f6'
  });

  const eventHandlers = new Map();
  function onEvent(eventType, handler) {
    if (typeof handler !== 'function') return;
    let handlers = eventHandlers.get(String(eventType));
    if (!handlers) eventHandlers.set(String(eventType), handlers = new Set());
    handlers.add(handler);
  }
  function offEvent(eventType, handler) {
    const handlers = eventHandlers.get(String(eventType));
    if (!handlers) return;
    if (handler) handlers.delete(handler);
    else handlers.clear();
    if (!handlers.size) eventHandlers.delete(String(eventType));
  }
  window.addEventListener('message', event => {
    if (event.source !== window.parent || !parentOrigin || event.origin !== parentOrigin) return;
    if (event.data?.type !== 'HOVIYAT_MINIAPP_EVENT') return;
    const handlers = eventHandlers.get(String(event.data.eventType || ''));
    if (handlers) for (const handler of [...handlers]) {
      try { handler(event.data.eventData); } catch (error) { console.error('[HOVIYAT Mini App]', error); }
    }
  });

  const webApp = Object.freeze({
    version: '1.0',
    platform: 'web',
    colorScheme: 'light',
    themeParams,
    initData: '',
    initDataUnsafe: Object.freeze({}),
    MainButton,
    BackButton,
    ready: () => ready.then(() => undefined),
    onEvent,
    offEvent,
    sendData: data => call('data.send', { data: String(data ?? '').slice(0, 4096) }),
    expand: () => postToHost({ type: 'HOVIYAT_MINIAPP_EXPAND' }),
    close: () => postToHost({ type: 'HOVIYAT_MINIAPP_CLOSE' }),
    openLink: url => {
      const parsed = new URL(String(url), location.href);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('HOVIYAT_LINK_SCHEME_NOT_ALLOWED');
      window.open(parsed.href, '_blank', 'noopener,noreferrer');
    },
    showAlert: message => window.alert(String(message)),
    showConfirm: message => Promise.resolve(window.confirm(String(message)))
  });

  const sdk = Object.freeze({
    version: '1.1.0',
    ready,
    getContext: () => call('context'),
    get: key => call('storage.get', { key: String(key) }),
    set: (key, value) => call('storage.set', { key: String(key), value }),
    requestPremium: planKey => call('premium.request', { planKey: String(planKey) }),
    sendData: data => call('data.send', { data: String(data ?? '').slice(0, 4096) }),
    requestStarsTopup: (packageKey, note = '') => call('stars.topup.request', { packageKey: String(packageKey), note: String(note).slice(0, 500) }),
    sendGift: (recipientId, giftKey, note = '') => call('gift.send', {
      recipientId: String(recipientId), giftKey: String(giftKey), note: String(note).slice(0, 240)
    }),
    sendNotification: (title, body) => call('notifications.send', { title: String(title).slice(0, 64), body: String(body).slice(0, 240) }),
    applyTheme: theme => call('theme.apply', { theme: String(theme) }),
    share: async data => {
      if (typeof navigator.share !== 'function') throw new Error('HOVIYAT_SHARE_NOT_SUPPORTED');
      return navigator.share(data);
    },
    close: () => postToHost({ type: 'HOVIYAT_MINIAPP_CLOSE' })
  });

  Object.defineProperty(window, 'HoviyatMiniApp', { value: sdk, writable: false, configurable: false });
  Object.defineProperty(window, 'Hoviyat', { value: Object.freeze({ WebApp: webApp, MiniApp: sdk }), writable: false, configurable: false });
})();`;

Deno.serve(async(req:Request)=>{
  if(!supabaseUrl||!serviceRoleKey) return response(503,{error:"MINI_APP_BRIDGE_NOT_CONFIGURED"});
  if(req.method!=="GET"&&req.method!=="POST"&&req.method!=="OPTIONS") return response(405,{error:"METHOD_NOT_ALLOWED"});
  const origin=req.headers.get("origin")??"";
  if(!origin||origin==="null"||origin.length>300) return response(403,{error:"MINI_APP_ORIGIN_REQUIRED"});

  const {data:app,error:appError}=await admin.from("hoviyat_mini_apps")
    .select("id,slug,title,origin,status")
    .eq("origin",origin).eq("status","published").maybeSingle();
  if(appError||!app) return response(403,{error:"MINI_APP_ORIGIN_NOT_ALLOWED"});

  if(req.method==="OPTIONS") {
    return new Response(null,{status:204,headers:{
      ...baseHeaders,
      "Access-Control-Allow-Origin":origin,
      "Access-Control-Allow-Headers":"authorization,content-type",
      "Access-Control-Allow-Methods":"POST,OPTIONS",
      "Access-Control-Max-Age":"300",
    }});
  }

  const url=new URL(req.url);
  if(req.method==="GET"&&url.searchParams.get("sdk")==="1") {
    return new Response(sdkSource,{status:200,headers:{
      "Content-Type":"application/javascript; charset=utf-8",
      "Cache-Control":"public,max-age=300",
      "Access-Control-Allow-Origin":origin,
      "Vary":"Origin",
    }});
  }
  if(req.method!=="POST") return response(405,{error:"METHOD_NOT_ALLOWED"},origin);

  const authorization=req.headers.get("authorization")??"";
  const match=authorization.match(/^Bearer ([A-Za-z0-9_-]{40,160})$/);
  if(!match) return response(401,{error:"MINI_APP_SESSION_REQUIRED"},origin);
  const tokenHash=await sha256(match[1]);
  const {data:sessions,error:sessionError}=await admin.rpc("resolve_hoviyat_mini_app_session",{
    p_token_hash:tokenHash,p_origin:origin
  });
  const session=Array.isArray(sessions)?sessions[0]:sessions;
  if(sessionError||!session) return response(401,{error:"MINI_APP_SESSION_INVALID_OR_EXPIRED"},origin);

  const {data:rateAllowed,error:rateError}=await admin.rpc("hoviyat_mini_app_api_rate_allow",{
    p_session_id:session.session_id,p_limit:120
  });
  if(rateError||rateAllowed!==true) return response(429,{error:"MINI_APP_RATE_LIMITED"},origin);

  let body:Record<string,unknown>;
  try {
    if(Number(req.headers.get("content-length")||0)>32768) return response(413,{error:"REQUEST_TOO_LARGE"},origin);
    body=await req.json();
  } catch {
    return response(400,{error:"INVALID_JSON"},origin);
  }

  const action=String(body.action??"");
  let data:unknown;
  try {
    switch(action) {
      case "context": {
        const {data:context,error}=await admin.rpc("hoviyat_mini_app_context",{
          p_session_id:session.session_id,p_user_id:session.user_id
        });
        if(error) throw error;
        data=context;
        break;
      }
      case "storage.get": {
        const key=String(body.key??"");
        if(!/^[a-zA-Z0-9._:-]{1,100}$/.test(key)) return response(400,{error:"INVALID_STORAGE_KEY"},origin);
        const {data:value,error}=await admin.rpc("hoviyat_mini_app_storage_get",{
          p_session_id:session.session_id,p_app_id:session.app_id,p_user_id:session.user_id,p_key:key
        });
        if(error) throw error;
        data={value};
        break;
      }
      case "storage.set": {
        const key=String(body.key??"");
        if(!/^[a-zA-Z0-9._:-]{1,100}$/.test(key)) return response(400,{error:"INVALID_STORAGE_KEY"},origin);
        const {data:saved,error}=await admin.rpc("hoviyat_mini_app_storage_set",{
          p_session_id:session.session_id,p_app_id:session.app_id,p_user_id:session.user_id,
          p_key:key,p_value:body.value
        });
        if(error) throw error;
        data={saved};
        break;
      }
      case "premium.request": {
        const {data:requestId,error}=await admin.rpc("hoviyat_mini_app_create_premium_request",{
          p_session_id:session.session_id,p_plan_key:String(body.planKey??"")
        });
        if(error) throw error;
        data={requestId,status:"pending_admin_review",paymentMethod:"manual_admin_review",note:"درخواست پرمیوم ثبت شد و پس از بررسی مدیریت هویت نتیجه اعلام می‌شود."};
        break;
      }
      case "stars.topup.request": {
        const {data:requestId,error}=await admin.rpc("hoviyat_mini_app_create_stars_topup",{
          p_session_id:session.session_id,p_package_key:String(body.packageKey??""),p_note:String(body.note??"").slice(0,500)
        });
        if(error) throw error;
        data={requestId,status:"pending_admin_review",paymentMethod:"manual_admin_review"};
        break;
      }
      case "gift.send": {
        const {data:gift,error}=await admin.rpc("hoviyat_mini_app_send_gift",{
          p_session_id:session.session_id,
          p_recipient_id:String(body.recipientId??""),
          p_gift_key:String(body.giftKey??""),
          p_note:String(body.note??"").slice(0,240),
          p_operation_id:crypto.randomUUID()
        });
        if(error) throw error;
        data=gift;
        break;
      }
      case "notifications.send": {
        const {data:notification,error}=await admin.rpc("hoviyat_mini_app_send_notification",{
          p_session_id:session.session_id,
          p_title:String(body.title??"").slice(0,64),
          p_body:String(body.body??"").slice(0,240)
        });
        if(error) throw error;
        data=notification;
        break;
      }
      case "theme.apply": {
        const {data:theme,error}=await admin.rpc("hoviyat_mini_app_apply_theme",{
          p_session_id:session.session_id,
          p_theme:String(body.theme??"")
        });
        if(error) throw error;
        data=theme;
        break;
      }
      case "data.send": {
        const {data:accepted,error}=await admin.rpc("hoviyat_mini_app_send_data",{
          p_session_id:session.session_id,
          p_data:String(body.data??"").slice(0,4096)
        });
        if(error) throw error;
        data=accepted;
        break;
      }
      default:
        return response(400,{error:"UNSUPPORTED_MINI_APP_ACTION"},origin);
    }

    await admin.from("hoviyat_mini_app_events").insert({
      app_id:session.app_id,user_id:session.user_id,session_id:session.session_id,
      event_type:"api_call",event_data:{method:action}
    });
    return response(200,{ok:true,data},origin);
  } catch(error) {
    const message=error instanceof Error?error.message:"MINI_APP_API_FAILED";
    const status=/capability denied|permission denied/i.test(message)?403:400;
    await admin.from("hoviyat_mini_app_events").insert({
      app_id:session.app_id,user_id:session.user_id,session_id:session.session_id,
      event_type:"permission_denied",event_data:{method:action,error:message.slice(0,120)}
    });
    return response(status,{error:message},origin);
  }
});
