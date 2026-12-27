# وضعیت پورت Telegram Web K به هویت — ۲۶ دسامبر ۲۰۲۶

## سورس و بیلد
- سورس upstream: `TelegramOrg/Telegram-web-k`
- commit ثابت‌شده: `9d427e76a688569596e495ab43873bf05513c45e`
- اسکریپت دریافت: `scripts/fetch-telegram-web-k.sh`
- اسکریپت پورت: `scripts/patch-telegram-web-k.mjs`
- Adapterها: `telegram-webk/adapter/`
- بیلد وب + TypeScript + تست: [GitHub Actions #75](https://github.com/Sadra915/hoviyat-88143/actions/runs/51867897123)
- بیلد APK رابط اصلی Web K: [GitHub Actions #4](https://github.com/Sadra915/hoviyat-88143/actions/runs/51867084683)
- بیلد APK پنل مدیریت: [GitHub Actions #22](https://github.com/Sadra915/hoviyat-88143/actions/runs/51865088131)

## قابلیت‌های پورت‌شده به Supabase
- ورود/ثبت‌نام و نشست با Supabase Auth؛ بدون Telegram account restore یا MTProto.
- نگاشت UUIDهای Supabase به شناسه‌های پایدار عددی UI با جدول اختصاصی peer identity؛ هیچ UUID کوتاه/هش/تبدیل به عدد نمی‌شود.
- دریافت مدل کاربران، پروفایل، مخاطبان، وضعیت آنلاین و حریم خصوصی.
- State و تنظیمات مجاز رابط با RLS مالکیت کاربر.
- فهرست گفتگوی خصوصی، گروه و کانال از جدول‌های هویت.
- تاریخچه و ارسال متن، ویرایش، حذف و خواندن پیام‌های چت خصوصی و گروه.
- تاریخچه و انتشار/ویرایش/حذف پست متنی کانال؛ کنترل دسترسی سمت Supabase.
- واکنش‌های emoji برای چت، گروه و کانال از RPCهای محدودشده و rate-limited.
- گفتگوی سیستمی اختصاصی «هویت»؛ رویداد ورود به‌صورت idempotent در Supabase ثبت می‌شود، از فهرست چت قابل مشاهده است و از همان مسیر read/unread استفاده می‌کند.
- پیام‌های سیستمی Telegram در HOVIYAT mode غیرفعال‌اند؛ فرستندهٔ ورود هویت Telegram نیست.
- Sponsored chat plate و واکنش‌های Sponsored Telegram حذف/مسدود شده‌اند.
- عنوان، رنگ، لوگوی صفحهٔ ورود، favicon و Avatar حساب سیستمی با هویت جایگزین شده‌اند. برچسب‌های فعال locale انگلیسی نیز در مرحلهٔ build با هویت جایگزین می‌شوند؛ localeهای خارجی و مسیرهای کمتر دیده‌شدهٔ UI هنوز ممیزی کامل می‌خواهند.
- فرم‌های گزارش پیام، کاربر، استوری و عکس پروفایل حفظ شده‌اند؛ فقط نقطهٔ ورود گزارش تبلیغ غیرفعال است.

## پنل مدیریت
- جستجو و مدیریت کاربران و گزارش‌ها.
- اعطای Stars، Premium و Gift، کنترل Boostها، گزارش درآمد و تاریخچه اقتصاد.
- بررسی و تأیید/رد درخواست تأیید هویت.
- تنظیم محدودیت‌های جزئی حساب با انقضا و دلیل؛ یادداشت داخلی مدیر.
- جستجو و مسدود/رفع‌مسدودی گروه.
- جستجو و مخفی/بازگردانی نرم پست کانال با ثبت اقدام در audit log.
- مشاهده نشست‌ها و رویدادهای امنیتی و تاریخچه اقدامات مدیران.
- صفحه امنیت نشست‌ها در این نسخه مشاهده‌محور است؛ ابطال نشست دستگاه دیگر از این پنل ادعا نمی‌شود.

## موارد باقی‌مانده — پورت کامل نیست
- رسانه: بارگذاری/دانلود کامل عکس، ویدیو، فایل و پیام صوتی، thumbnail و تبدیل فایل.
- Story و Story Manager، استوری‌های تعاملی و archive.
- Topics/Forum، threadها، bot forum و مهاجرت گروه/کانال.
- تماس صوتی/تصویری، WebRTC، signaling و TURN.
- جستجوی سراسری و فیلترهای گفتگو و جستجوی پیشرفته پیام.
- منوها و عملیات مدیریت پیشرفته کانال/گروه: تغییر عنوان/عکس/لینک، مدیران، دعوت، مجوزها، slow mode، join request و moderation سطح عضو.
- Notification manager کامل، Push و Realtime در تمام مدل‌های Web K.
- گفتگوی محرمانه و رمزنگاری سرتاسری مستقل هویت هنوز پورت نشده است.
- سایر خانواده‌های Manager و متدهای UI که فعلاً در dispatcher allowlist نشده‌اند، عمداً خطا می‌دهند و به Telegram fallback ندارند.
- تست فیزیکی نصب/ورود/ارسال روی دستگاه Android کاربر هنوز اجرا نشده است.
- Native Android FCM نیازمند تنظیمات Firebase و credential سرور است؛ Push وب/PWA جایگزین آن نیست.

## اندازه سورس — فقط موجودی، نه درصد تکمیل
اسکریپت inventory روی commit ثابت‌شده حدود ۴٬۳۵۸ فایل TypeScript/JavaScript، ۶۲ Manager factory object و ۹۶۲ جفت‌متد ارجاع‌شده در UI تشخیص داده است. این اعداد شمارنده سورس هستند؛ چون روش ارجاع UI regex-based است و برخی APIها پویا هستند، از آن‌ها درصد تکمیل پورت محاسبه نمی‌شود.

## امنیت و جداسازی
- در HOVIYAT mode، Telegram worker/service worker/crypto worker bootstrap و مستقیم‌فراخوانی worker بسته است.
- unknown manager method در HOVIYAT mode fail-closed است.
- Supabase Auth، RLS و RPCهای سرور مرز مجوز هستند؛ service-role key داخل APK قرار نمی‌گیرد.
- کد upstream تحت GPL-3.0-only است؛ فایل‌های LICENSE و noticeهای نویسندگان و اجزای ثالث باید در انتشار مشتق‌شده حفظ شوند.

## انتشار
- APK رابط اصلی Web K و APK پنل مدیریت در این تاریخ Debug-signed هستند؛ Release keystore و امضای انتشار/Play Store هنوز انجام نشده است.
- در بازبینی زندهٔ ۲۶ دسامبر ۲۰۲۶، مخزن Public تشخیص داده شد (این وضعیت باید آگاهانه تأیید شود). PR شمارهٔ ۱ همچنان Draft و ادغام‌نشده است؛ هیچ تغییری در visibility یا merge انجام نشده است.

## اصلاحات ممیزی ۲۶ دسامبر ۲۰۲۶
- CI شمارهٔ ۷۵ برای Web K build، adapter tests، TypeScript و Vite موفق است.
- خروج پنل مدیریت به‌صورت local scope تنظیم شده تا نشست‌های دستگاه‌های دیگر ناخواسته revoke نشوند.
- کلاینت Web K و workflowها به Supabase publishable key مهاجرت کرده‌اند؛ کلید publishable برای کد کلاینت است و نباید با secret/service-role اشتباه شود.
- وضعیت Storage زنده در `SECURITY.md` اصلاح شده است.
- `managerBridge` هنوز شامل بعضی مسیرهای placeholder است؛ allowlist به معنی پیاده‌سازی کامل متد نیست.

- The dedicated `src/langSign.ts` login/recovery dictionary is now patched too; its HOVIYAT labels are covered by source patch audit. English text and technical upstream identifiers are treated separately.

## Build #104 / APK #34 — ۲۶ دسامبر ۲۰۲۶
- Branch head: `7d38009a94b37a46c84aac8a29ec4bb810479701`.
- Web K test + TypeScript + Vite + strict dist validation: PASS ([run #104](https://github.com/Sadra915/hoviyat-88143/actions/runs/51939308281)).
- Android APK Gradle + package verifier + artifact upload: PASS ([run #34](https://github.com/Sadra915/hoviyat-88143/actions/runs/51939308226)).
- Custom folders and pinned ordering now use `filtersArr` and `pinnedOrders` in the user's RLS-protected Web K state. CRUD, category filtering, pin order and unread count have unit tests. Archive/muted/suggested filters remain partial.
- Login and recovery copy in `langSign.ts`, plus runtime downloaded language formatter in `langPack.ts`, rebrand display values. Technical Telegram-prefixed identifiers and GPL notices remain by design.
- Verified APK size 38,114,380 bytes; SHA-256 `1c069a1506e7e658a0cfe1decfe623943e683a2fe0051d67242522a24407d476`. Debug signature; no device E2E.

## آداپتور اعلان — Build #108
- mute/sound preferences per peer and global peer type are now persisted via account-scoped `notifySettings`.
- Tests and TypeScript pass in [Web K Build #108](https://github.com/Sadra915/hoviyat-88143/actions/runs/51940134691).
- Topic notification key conversion and actual background push are still incomplete.
