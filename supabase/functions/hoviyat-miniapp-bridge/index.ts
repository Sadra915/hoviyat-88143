// The first-party HOVIYAT Mini App product was retired.
// Telegram Web K's native Web App UI remains available independently.
const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
  "Vary": "Origin",
};

function retiredResponse(origin: string | null, method = "POST") {
  return new Response(method === "OPTIONS" ? null : JSON.stringify({
    error: "HOVIYAT_MINIAPP_DISABLED",
    message: "مینی‌اپ اختصاصی هویت غیرفعال شده است. از رابط اصلی برنامه استفاده کنید.",
  }), {
    status: method === "OPTIONS" ? 204 : 410,
    headers: {
      ...corsHeaders,
      ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
    },
  });
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin");
  if (request.method === "OPTIONS") return retiredResponse(origin, "OPTIONS");
  return retiredResponse(origin, request.method);
});
