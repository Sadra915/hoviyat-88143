# پنل مدیریت هویت — وضعیت QA

- GitHub Actions run `51825028264`: موفق.
- نصب وابستگی‌ها و ساخت وب Vite: موفق.
- افزودن و همگام‌سازی Capacitor Android: موفق.
- ساخت Android Debug APK: موفق.
- Artifact: `hoviyat-admin-debug-apk` (ID: `17863408581`).
- فایل APK استخراج شد؛ `unzip -t` بدون خطا و `file` نوع Android package را تأیید کرد.
- Application ID در پیکربندی Capacitor: `ir.hoviyat.admin`.
- SHA-256: `bd95777500d54ccea1d0aad4eeb14dab954710cc9b9845e1e44dca1ce6b072f1`.
- قابلیت‌ها: ورود مدیر، گزارش‌ها، جستجوی کاربران، تعلیق/رفع تعلیق، اعطای Stars، Premium / Premium Plus، هدیهٔ مدیریتی، کاتالوگ هدایا و Boost، غیرفعال‌سازی محتوای ویژه همراه بازپرداخت، تاریخچهٔ فروش سازندگان و گزارش درآمد/بازپرداخت.
- RPCهای حساس در دیتابیس دوباره نقش `admin` / `superadmin` را بررسی می‌کنند؛ کلید service-role در APK وجود ندارد.
- اجرای عملی با حساب واقعی مدیر مجاز و دو کاربر هنوز انجام نشده؛ هیچ موجودی واقعی در QA اعطا نشد.
- این APK Debug-signed است، نه Production-signed. انتشار رسمی به keystore و secrets مالک پروژه نیاز دارد.
