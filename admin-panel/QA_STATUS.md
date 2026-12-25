# پنل مدیریت هویت — وضعیت QA

- GitHub Actions run 51817842939: موفق.
- نصب وابستگی‌های پنل: موفق.
- ساخت وب Vite: موفق.
- افزودن و همگام‌سازی Capacitor Android: موفق.
- ساخت Android Debug APK: موفق.
- Artifact: `hoviyat-admin-debug-apk` (ID: `17860068978`).
- فایل APK استخراج شد و `file` آن را Android package تشخیص داد؛ `unzip -t` نیز بدون خطا بود.
- Android application ID: `ir.hoviyat.admin`.
- خروجی: `HOVIYAT_Admin_Economy.apk`.
- SHA-256: `f022059b0ac53a70a21204b03bddfd7fda1f9d6ac80f7f00412f4c4a5782e548`.
- تب اقتصاد: جستجوی کاربر، اعطای استارز، فعال‌سازی/لغو پرمیوم و تاریخچه از RPCهای سمت سرور استفاده می‌کند.
- نقش UI مجاز: فقط `admin` و `superadmin`; دیتابیس نیز مجوز را مستقل بررسی می‌کند.
- اجرای عملی با حساب واقعی مدیر مجاز و کاربر دوم هنوز انجام نشده؛ هیچ موجودی واقعی در QA اعطا نشد.
- این فایل APK نسخه Debug برای آزمایش است، نه نسخه امضاشده Production.
