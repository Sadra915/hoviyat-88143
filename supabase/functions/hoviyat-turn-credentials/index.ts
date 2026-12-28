import { createClient } from "npm:@supabase/supabase-js@2";

const STUN_SERVERS = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" }
];

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "vary": "origin"
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    ...corsHeaders,
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store, private"
  }
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }
  if (req.method !== "GET" && req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authorization = req.headers.get("authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token || token === authorization) {
    return json({ error: "AUTH_REQUIRED" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    return json({ error: "SUPABASE_AUTH_NOT_CONFIGURED" }, 503);
  }

  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) {
    return json({ error: "AUTH_REQUIRED" }, 401);
  }

  const endpoint = Deno.env.get("HOVIYAT_TURN_CREDENTIALS_URL");
  const providerKey = Deno.env.get("HOVIYAT_TURN_API_KEY");
  if (!endpoint || !providerKey) {
    return json({
      iceServers: STUN_SERVERS,
      turnConfigured: false,
      expiresAt: null,
      warning: "TURN credentials are not configured. Direct STUN connectivity only."
    });
  }

  let upstream: Response;
  try {
    upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "authorization": `Bearer ${providerKey}`,
        "content-type": "application/json",
        "accept": "application/json"
      },
      body: JSON.stringify({
        userId: userData.user.id,
        ttlSeconds: 300
      }),
      signal: AbortSignal.timeout(8000)
    });
  } catch {
    return json({
      iceServers: STUN_SERVERS,
      turnConfigured: false,
      expiresAt: null,
      warning: "TURN credential provider is temporarily unavailable."
    });
  }

  if (!upstream.ok) {
    await upstream.text().catch(() => "");
    return json({
      iceServers: STUN_SERVERS,
      turnConfigured: false,
      expiresAt: null,
      warning: "TURN credential provider rejected the request."
    });
  }

  let body: any;
  try {
    body = await upstream.json();
  } catch {
    return json({ error: "TURN_PROVIDER_INVALID_RESPONSE" }, 502);
  }

  const expiresAt = Date.parse(String(body?.expiresAt || ""));
  const remainingMs = expiresAt - Date.now();
  if (!Number.isFinite(expiresAt) || remainingMs < 30_000 || remainingMs > 360_000 ||
      !Array.isArray(body?.iceServers) || body.iceServers.length < 1 || body.iceServers.length > 8) {
    return json({ error: "TURN_PROVIDER_INVALID_OR_NON_EPHEMERAL_CREDENTIALS" }, 502);
  }

  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [];
  for (const candidate of body.iceServers) {
    const urls = Array.isArray(candidate?.urls) ? candidate.urls : [candidate?.urls];
    if (!urls.length || urls.length > 4 || urls.some((url: unknown) =>
      typeof url !== "string" || !/^turns?:[a-z0-9.-]+(?::\d+)?(?:\?[a-z0-9=&_-]+)?$/i.test(url)
    )) {
      return json({ error: "TURN_PROVIDER_INVALID_ICE_URL" }, 502);
    }
    const username = String(candidate?.username || "");
    const credential = String(candidate?.credential || "");
    if (!username || !credential || username.length > 256 || credential.length > 512) {
      return json({ error: "TURN_PROVIDER_INVALID_CREDENTIALS" }, 502);
    }
    iceServers.push({ urls: Array.isArray(candidate.urls) ? urls : urls[0], username, credential });
  }

  return json({
    iceServers: [...STUN_SERVERS, ...iceServers],
    turnConfigured: true,
    expiresAt: new Date(expiresAt).toISOString()
  });
});
