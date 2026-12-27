import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const publicKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const publicAuth = createClient(supabaseUrl, publicKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const headers = (origin: string) => ({
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": origin || "*",
  "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Vary": "Origin",
});

function respond(status: number, body: Record<string, unknown>, origin = "") {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}

function randomSecret(bytes = 48): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: headers(origin) });
  }
  if (req.method !== "POST") return respond(405, { error: "METHOD_NOT_ALLOWED" }, origin);
  if (!supabaseUrl || !serviceRoleKey || !publicKey) {
    return respond(503, { error: "DEVICE_AUTH_NOT_CONFIGURED" }, origin);
  }

  let body: Record<string, unknown>;
  try {
    const length = Number(req.headers.get("content-length") || 0);
    if (length > 4096) return respond(413, { error: "REQUEST_TOO_LARGE" }, origin);
    body = await req.json();
  } catch {
    return respond(400, { error: "INVALID_JSON" }, origin);
  }
  if (body.client !== "hoviyat-webk" && body.client !== "hoviyat-mobile") {
    return respond(400, { error: "INVALID_HOVIYAT_CLIENT" }, origin);
  }

  // Supabase's edge proxy supplies the forwarding headers. Only a SHA-256
  // fingerprint is stored; no raw IP address is written to the database.
  const ip = (
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-real-ip") ||
    req.headers.get("x-forwarded-for") ||
    "unknown"
  ).split(",")[0].trim().slice(0, 100);
  const userAgent = (req.headers.get("user-agent") || "unknown").slice(0, 200);
  const fingerprint = await sha256(ip + "|" + userAgent);
  const { data: allowed, error: rateError } = await admin.rpc("hoviyat_device_bootstrap_allow", {
    p_fingerprint_hash: fingerprint,
    p_limit: 10,
  });
  if (rateError || allowed !== true) {
    return respond(429, { error: "DEVICE_BOOTSTRAP_RATE_LIMITED" }, origin);
  }

  const accountId = crypto.randomUUID();
  const email = "device-" + accountId + "@device.hoviyat.invalid";
  const password = randomSecret(48);
  const client = body.client === "hoviyat-mobile" ? "mobile" : "webk";

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      hoviyat_identity_mode: "device",
      hoviyat_client: client,
    },
    user_metadata: {
      display_name: "کاربر هویت",
      client: "hoviyat-" + client,
    },
  });
  if (createError || !created.user) {
    return respond(503, { error: "DEVICE_ACCOUNT_CREATE_FAILED" }, origin);
  }

  const { data: sessionData, error: signInError } = await publicAuth.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError || !sessionData.session) {
    await admin.auth.admin.deleteUser(created.user.id).catch(() => undefined);
    return respond(503, { error: "DEVICE_SESSION_CREATE_FAILED" }, origin);
  }

  if (body.probe === true) {
    const { error: deleteError } = await admin.auth.admin.deleteUser(created.user.id);
    if (deleteError) return respond(503, { error: "DEVICE_PROBE_CLEANUP_FAILED" }, origin);
    return respond(200, {
      ok: true,
      probe: true,
      identity_mode: "device",
      session_issued: true,
      account_deleted: true,
    }, origin);
  }

  return respond(200, {
    ok: true,
    identity_mode: "device",
    recoverable: false,
    session: {
      access_token: sessionData.session.access_token,
      refresh_token: sessionData.session.refresh_token,
      expires_at: sessionData.session.expires_at,
      expires_in: sessionData.session.expires_in,
      token_type: sessionData.session.token_type,
    },
    user: { id: created.user.id },
  }, origin);
});
