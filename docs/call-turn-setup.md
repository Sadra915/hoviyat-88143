# راه‌اندازی امن TURN برای تماس‌های هویت

## وضعیت فعلی

کلاینت دیگر نام کاربری/گذرواژهٔ ثابت TURN ندارد. تماس‌ها از Edge Function احراز هویت‌شدهٔ `hoviyat-turn-credentials` فهرست ICE server دریافت می‌کنند. این تابع در حال حاضر، تا زمان تنظیم سرویس‌دهنده، فقط STUN عمومی می‌دهد؛ در شبکه‌های دارای NAT متقارن، CGNAT یا بعضی VPNها ممکن است تماس برقرار نشود.

## Secrets موردنیاز

در Supabase Dashboard → Edge Functions → Secrets این دو Secret را ثبت کنید:

- `HOVIYAT_TURN_CREDENTIALS_URL`: نشانی HTTPS endpoint سرویس TURN که برای هر کاربر اعتبار کوتاه‌عمر صادر می‌کند.
- `HOVIYAT_TURN_API_KEY`: کلید سمت سرور سرویس‌دهنده؛ هرگز در Frontend، Git یا تنظیمات عمومی اپ قرار نگیرد.

می‌توانید از Supabase CLI نیز استفاده کنید:

```bash
supabase secrets set HOVIYAT_TURN_CREDENTIALS_URL="https://YOUR-TURN-PROVIDER/ephemeral-credentials" HOVIYAT_TURN_API_KEY="YOUR_SERVER_ONLY_KEY" --project-ref ejftgzrrjttntbsapjgz
```

این دو مقدار را با مقادیر واقعی حساب ارائه‌دهنده جایگزین کنید. هیچ API یا کلید ارائه‌دهنده‌ای در این مخزن فرض یا تعبیه نشده است.

## قرارداد Endpoint ارائه‌دهنده

Edge Function یک درخواست POST با Bearer API key و بدنهٔ JSON زیر می‌فرستد:

```json
{
  "userId": "authenticated-user-uuid",
  "ttlSeconds": 300
}
```

پاسخ باید JSON و دارای اعتبار واقعاً کوتاه‌عمر باشد:

```json
{
  "expiresAt": "2026-12-28T18:10:00.000Z",
  "iceServers": [
    {
      "urls": ["turn:turn.example.net:3478", "turns:turn.example.net:5349"],
      "username": "short-lived-username",
      "credential": "short-lived-password"
    }
  ]
}
```

اعتبار باید حداقل ۳۰ ثانیه و حداکثر ۶ دقیقه تا انقضا داشته باشد. فقط URLهای `turn:` و `turns:` پذیرفته می‌شوند؛ پاسخ نامعتبر یا منقضی رد می‌شود. کلاینت اعتبار را در حافظه و فقط تا پیش از انقضا cache می‌کند؛ پاسخ Edge Function با `Cache-Control: no-store` ارسال می‌شود.

## نکتهٔ امنیتی مهم

مقادیر TURN قبلی در نسخه‌ای از JavaScript داخل مخزن عمومی قرار گرفته بودند. حذف آن‌ها از سورس، اعتبار قبلی را باطل نمی‌کند. باید آن credential را در داشبورد سرویس‌دهنده فوراً revoke/rotate کنید و endpoint جدید را به Secretهای Supabase منتقل کنید.

تا پیش از ثبت هر دو Secret و آزمون تماس از دو شبکهٔ مستقل، تماس را «قابل انتشار و تضمین‌شده» تلقی نکنید؛ در این فاصله کلاینت STUN-only می‌ماند و هشدار محدودیت شبکه نشان می‌دهد.
