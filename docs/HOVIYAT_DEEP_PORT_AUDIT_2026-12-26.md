# ممیزی عمیق پورت هویت — ۲۶ دسامبر ۲۰۲۶

## خلاصه اجرایی
این مخزن نسخه‌ای از رابط اصلی Telegram Web K را از commit ثابت‌شده دریافت و در حالت HOVIYAT روی Supabase اجرا می‌کند. مسیر ساخت اصلی در CI تأیید شده است؛ اما پروژه هنوز یک پورت کامل از همهٔ Managerها و قابلیت‌های Web K نیست.

- مخزن: `Sadra915/hoviyat-88143`
- شاخه: `hoviyat-economy-notifications`
- آخرین commit Web K بررسی‌شده: `447a8de95b03d0b5c367ef577dba3d489de1240e`
- upstream Web K: `9d427e76a688569596e495ab43873bf05513c45e`
- Web K CI: [run #108](https://github.com/Sadra915/hoviyat-88143/actions/runs/51940134691) موفق؛ APK [run #38](https://github.com/Sadra915/hoviyat-88143/actions/runs/51940134711) در حال نهایی‌سازی در زمان ثبت این سند
- PR #1: Draft، باز و ادغام‌نشده
- وضعیت visibility از GitHub API: Public؛ هیچ تغییری در visibility انجام نشده است.

## نکتهٔ روش‌شناسی دربارهٔ درصد پورت
ZIP قدیمی بارگذاری‌شده ۵۸ Manager و ۹۷۳ قرارداد را گزارش می‌کرد. موجودی‌سنجی سورس فعلی ۶۲ factory و ۹۶۲ جفت‌متد ارجاع‌شده را گزارش کرده است. این دو عدد snapshot و روش‌شناسی متفاوت دارند و نباید با هم ادغام شوند.
در dispatcher فعلی حدود ۱۱۰ مسیر به‌صورت allowlist دیده می‌شود؛ ولی بخشی از آن‌ها fallback ساده یا placeholder است. بنابراین ۱۱۰/۹۶۲ را درصد پورت‌شدن نمی‌دانیم. درصد معتبر فقط پس از تطبیق هر قرارداد UI با پیاده‌سازی واقعی، تست backend و تست رفت‌وبرگشت روی دستگاه قابل محاسبه است.

## کارهای انجام‌شده
- Supabase Auth برای ورود مستقل هویت و غیرفعال‌کردن بازیابی نشست MTProto.
- نگاشت شناسهٔ UUID به Peer ID پایدار؛ UUID مرجع اصلی backend باقی می‌ماند.
- پروفایل، مخاطب، وضعیت، بخشی از حریم خصوصی و تنظیمات کاربر.
- فهرست چت خصوصی، گروه و کانال؛ تاریخچه و ارسال متن، ویرایش، حذف، خواندن و واکنش برای مسیرهای مشخص.
- کانال متنی و پیام‌های سیستمی هویت؛ ورود جدید از RPC به گفتگوی رسمی «هویت» تبدیل می‌شود.
- حذف sponsored topbar، خروجی sponsored messages، popupهای تبلیغ و گزارش اختصاصی تبلیغ؛ گزارش‌های عادی پیام/کاربر/استوری/عکس حفظ می‌شوند.
- نام، رنگ، لوگو، favicon و Avatar فرستندهٔ سیستمی HOVIYAT.
- پنل ادمین شامل گزارش‌ها، کاربران، اقتصاد، تأیید هویت، محدودیت‌های حساب، مدیریت گروه و پست کانال، نمایش نشست‌ها و audit log.
- اصلاح متن locale انگلیسی برای حذف نام/لینک‌های کاربرنمای Telegram در مسیرهای patch‌شده.
- مهاجرت Web K client/CI به Supabase publishable key.
- خروج پنل ادمین به‌صورت local session scope.

## موارد باقیمانده — اولویت‌بندی

### P0 — مالکیت و امنیت انتشار
1. تأیید آگاهانهٔ Public بودن مخزن؛ اگر عمومی‌بودن عمدی نیست، visibility باید در GitHub به Private تغییر کند. این ممیزی آن را تغییر نداده است.
2. بازبینی Secrets و Actions logs قبل از انتشار عمومی؛ جستجوی کد در این ممیزی secret/service-role/VAPID private key واقعی پیدا نکرد. publishable key در کلاینت عمومی است و راز محسوب نمی‌شود.
3. تنظیم Release keystore، امضای release، حفاظت کلید و build provenance؛ APKهای موجود Debug هستند.
4. تست واقعی login، logout، foreground/background و بازیابی نشست روی دستگاه Android؛ این محیط تست فیزیکی انجام نداده است.

### P1 — پورت واقعی قابلیت‌های اصلی
1. رسانه: upload/download عکس، ویدیو، فایل، صوت، waveform، thumbnail، progress، retry و فایل چندبخشی. باکت‌های chat/group/channel/story در Supabase فعلاً Private و RLS-protected هستند؛ avatar عمومی است.
2. Realtime: انتشار رویداد جدید پیام، ویرایش، حذف، read receipt، حضور، typing و تغییرات گروه/کانال. مسیرهای فعلی RPC/خواندن تاریخچه به‌تنهایی معادل همگام‌سازی realtime نیستند.
3. پوشه‌ها و pinها: ساخت/ویرایش/حذف پوشه‌های سفارشی، فیلتر مخاطب/گروه/کانال/بات، include/exclude، ترتیب پوشه‌ها و ترتیب pinها اکنون به state حساب در `hoviyat_webk_state` متصل و در CI تست شده‌اند. هنوز Archive داخلی، `exclude_muted`، Suggested filters و semantics دقیق unread/mute کامل نیستند.
4. اعلان‌ها: تنظیمات mute/sound، notification routing، foreground/background و push برای تمام entityها.
5. جستجو: جستجوی جهانی، گفتگوها، پیام‌ها، فایل‌ها و فیلترهای تاریخ/فرستنده.
6. Story، Forum/Topics، مدیریت پیشرفتهٔ کانال/گروه، bot platform و WebRTC/voice/video call.
7. سازگاری چندزبانه: locale انگلیسی در build patch می‌شود؛ packهای دانلودی، ترجمه‌های localeهای دیگر، و متن‌های خارج از lang.ts باید ممیزی شوند.
8. تمام managerها و متدهای UI که فعلاً fail-closed هستند باید یا واقعاً به Supabase متصل شوند یا دکمه/منوی مربوطه تا زمان پورت از UI پنهان/غیرفعال شود.

### P1 — حریم خصوصی فایل
- وضعیت زندهٔ bucketها: avatars=Public، channel-media/chat-media/group-media/story-media=Private.
- سیاست‌های storage.objects دسترسی محتوای رسانه را با عضویت یا مالکیت محدود می‌کنند.
- هنوز smoke-test کامل از درخواست فایل خصوصی در همهٔ صفحه‌های Web K انجام نشده است. Signed URL باید کوتاه‌عمر باشد و هرگز به‌عنوان راه‌حل دائمی/عمومی ذخیره نشود.
- برای فایل‌های بالای ۶MB یا شبکهٔ ناپایدار، Resumable Upload (TUS) همراه progress و retry بررسی شود.

### P2 — پنل ادمین
- فعلی: گزارش‌های عمومی، جستجوی کاربران، تعلیق/رفع تعلیق، محدودیت‌های جزئی، یادداشت مدیر، درخواست‌های تأیید، مسدودسازی گروه، مخفی/بازگردانی پست کانال، نشست‌ها و رویدادهای audit، اقتصاد Stars/Premium/Gifts/Boost/paid posts.
- باقیمانده: revoke واقعی نشست دیگران از مسیر server-only امن؛ نقش‌ها و دسترسی مدیران و گردش تأیید دومرحله‌ای؛ جستجو/فیلتر/pagination گزارش‌ها؛ مشاهدهٔ امن evidence رسانه‌ای؛ moderation پیام/گروه/استوری/پروفایل/کامنت/نظرسنجی؛ appeals و دلیل/تاریخچهٔ تصمیم؛ export audit و هشدار فعالیت مشکوک؛ مدیریت catalog و reconciliation پرداخت.
- جدول `user_sessions` نشان‌دهندهٔ نشست‌های ثبت‌شدهٔ برنامه است، نه به‌تنهایی معادل لغو فوری JWT در Supabase Auth. لغو دسترسی سروری باید از Edge Function با secret server-side و کنترل اعتبار session در backend انجام شود.

### P2 — اقتصاد و انتشار
- ledger و عملیات ادمین اقتصاد موجودند؛ درگاه واقعی کارت/بانک، webhookهای تأیید پرداخت، reconciliation و refund با PSP هنوز به‌عنوان زیرساخت پرداخت مستقل باید تکمیل شوند.
- Native Android FCM از Browser/PWA Web Push جدا است و نیاز به Firebase project config و server credentials دارد.
- امنیت E2E برای Secret Chats مستقل هویت هنوز پورت/اثبات نشده است. رمزنگاری at-rest پیام خصوصی معادل E2E نیست.

## بررسی امنیت Supabase
- پروژه در زمان ممیزی ACTIVE_HEALTHY بود و مهاجرت‌های Web K تا `20261225234005` ثبت شده بودند.
- Supabase security/performance advisors در زمان بررسی issue فعالی برنگرداندند.
- RPCهای مورد بررسی SECURITY DEFINER و دارای search_path محدود بودند؛ anon execute برای RPCهای اصلی گزارش/محتوای سیستمی غیرفعال بود.
- جدول `hoviyat_system_events` برای anon/authenticated دسترسی مستقیم SELECT ندارد و فقط از RPCهای مجاز خوانده می‌شود.
- این بررسی جایگزین penetration test، تست RLS با چند حساب مستقل یا audit مستقل نیست.

## منابع رسمی برای تصمیم‌های زیرساختی
- Supabase API key migration: deprecate legacy anon/service_role در اوایل ۲۰۲۷؛ کلاینت باید publishable key داشته باشد و secret key فقط در backend بماند.
- Supabase Auth signOut: JavaScript به‌طور پیش‌فرض global است؛ پنل ادمین اکنون local scope می‌زند.
- Realtime: برای مقیاس‌پذیری، Broadcast و private channels در بسیاری از سناریوها مناسب‌تر از اشتراک مستقیم Postgres Changes هستند؛ باید بر اساس تعداد مشترک و مدل event طراحی شود.
- Storage: برای شبکهٔ ناپایدار و فایل‌های بزرگ، Resumable Upload قابل ارزیابی است.

این سند گزارش وضعیت مشاهده‌شده است؛ وجود یک مورد در فهرست «انجام‌شده» به معنی تست E2E همهٔ مسیرهای UI آن نیست.

## به‌روزرسانی اجرایی ۲۶ دسامبر ۲۰۲۶ — Web K Build #104

- head: `7d38009a94b37a46c84aac8a29ec4bb810479701`
- [Web K Build #104](https://github.com/Sadra915/hoviyat-88143/actions/runs/51939308281): tests، TypeScript، Vite build و strict dist verification موفق.
- [Web K Android APK #34](https://github.com/Sadra915/hoviyat-88143/actions/runs/51939308226): Gradle assembleDebug، package verification و artifact upload موفق.
- Build #104 artifact size: 29,008,275 bytes؛ SHA-256 `b3e9fe087b9a1f104c86216852f2141363d74fca94a62579d992c7bb9a605e70`.
- APK #34 artifact size: 37,546,138 bytes؛ APK extracted size 38,114,380 bytes; SHA-256 `1c069a1506e7e658a0cfe1decfe623943e683a2fe0051d67242522a24407d476`.
- APK contents independently inspected: ZIP integrity valid; Supabase login-event RPC, system message RPC, service peer 777000, HOVIYAT login/QR copy, runtime translation transformer and custom folder/pin adapter strings are present. Active English login chunk contains no Telegram literal. The English language dictionary contains upstream *keys* whose identifiers retain Telegram naming; display values are rewritten. Technical API names, schema identifiers, source attribution and GPL notices remain.
- Ads are removed from active HOVIYAT UI paths (sponsored surface/popup/toggle/report no-op), while ordinary report flows remain. Sponsored schema/worker identifiers may still exist in the upstream bundle; their presence alone does not mean ads are rendered.
- The APK is Debug-signed. No physical Android device E2E was performed in this build.

## سنجش traceability از ZIP کاربر (snapshot مورخ ۲۵ دسامبر ۲۰۲۶)

فایل `docs/HOVIYAT_REQUIREMENTS_1200_TRACEABILITY.csv` در ZIP شامل ۱۲۰۰ نیازمندی اتمی در ۳۰ حوزه (۴۰ مورد در هر حوزه) است:
- ۱۱۲۰ مورد با وضعیت `UNVERIFIED_OR_PARTIAL` و `NOT_FULLY_TRACED`.
- ۸۰ مورد با وضعیت `ROLLOUT_DISABLED_NOTICE_ONLY` (در snapshot قدیمی، مسیرهایی که فقط notice غیرفعال‌بودن داشتند).
- وضعیت test per requirement در همان snapshot: `NOT_RUN_PER_REQUIREMENT`.
این آمار baseline تاریخی فایل کاربر است؛ پس از آن UI اصلی و آداپتورهای جدید اضافه شده‌اند، اما هنوز ارزیابی مجدد تک‌تک ۱۲۰۰ مورد انجام نشده. ۱۱۰ مسیر allowlist نیز درصد پورت نیستند؛ چون بعضی مسیرها fallback/placeholder هستند.
در همان ZIP snapshot، ۵۸ Manager و ۹۷۳ method-pair ثبت شده و rollout اصلی Web K برابر ۰/۹۷۳ بوده؛ سورس شاخهٔ جاری در موجودی‌سنجی جداگانه ۶۲ factory و ۹۶۲ method-pair UI-referenced دارد. این دو baseline به‌علت تفاوت زمان و روش‌شناسی مستقیماً قابل تقسیم یا مقایسه نیستند.

## شواهد بستهٔ APK
- فایل نهایی build #34 شامل ۲٬۰۵۶ entry معتبر و ۷۱۲ JavaScript chunk بود.
- `authGate` شامل `record_hoviyat_login_event`؛ `managerBridge` شامل `get_hoviyat_system_messages` و مسیرهای پوشه است.
- `langSign` شامل Sign in to HOVIYAT و متن QR HOVIYAT است.
- `langPack` در formatter ترجمهٔ دریافت‌شده، Telegram و مقصدهای Telegram را در متن نمایشی به HOVIYAT/no-link تبدیل می‌کند.
- با این وجود، presence strings و identifiers فنی upstream در باندل باقی می‌مانند؛ حفظ آن‌ها برای سازگاری و انتساب کد لازم است.

## به‌روزرسانی آداپتور اعلان‌ها — ۲۶ دسامبر ۲۰۲۶

- `telegram-webk/adapter/notificationsManager.ts` اضافه شد و از `managerBridge` فراخوانی می‌شود.
- ترجیحات mute، sound off، تنظیمات عمومی کاربران/گروه‌ها/کانال‌ها، تنظیم per-peer و thread/topic در `notifySettings` حساب کاربر ذخیره می‌شوند؛ کلید state از قبل در allowlist و RLS محافظت می‌شد.
- تست‌های Unit و TypeScript در Web K Build #108 موفق شدند؛ Vite و verification خروجی نیز موفق بود.
- این feature ترجیح اعلان را ذخیره می‌کند؛ Web Push/Native FCM و تحویل اعلان در background موضوع جداگانه است.
- topic id mapping هنوز نیازمند تست E2E با topicهای واقعی است؛ در تست فعلی، کلید topic با شناسهٔ ورودی ذخیره می‌شود.
- APK مبتنی بر همین head: [run #38](https://github.com/Sadra915/hoviyat-88143/actions/runs/51940134711) در زمان نوشتن این سند هنوز در مرحلهٔ Gradle بود؛ APK #34 قبلی Build #104 کامل و سالم بود.
