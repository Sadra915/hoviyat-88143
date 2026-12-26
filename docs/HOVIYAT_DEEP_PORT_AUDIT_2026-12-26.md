# ممیزی عمیق پورت هویت — ۲۶ دسامبر ۲۰۲۶

## خلاصه اجرایی
این مخزن نسخه‌ای از رابط اصلی Telegram Web K را از commit ثابت‌شده دریافت و در حالت HOVIYAT روی Supabase اجرا می‌کند. مسیر ساخت اصلی در CI تأیید شده است؛ اما پروژه هنوز یک پورت کامل از همهٔ Managerها و قابلیت‌های Web K نیست.

- مخزن: `Sadra915/hoviyat-88143`
- شاخه: `hoviyat-economy-notifications`
- آخرین commit بررسی‌شده: `9411c736c5a02669a265e7648318af70d9fb7af9` (در زمان این ممیزی؛ تغییرات این ممیزی commitهای بعدی می‌سازند)
- upstream Web K: `9d427e76a688569596e495ab43873bf05513c45e`
- Web K CI: [run #75](https://github.com/Sadra915/hoviyat-88143/actions/runs/51867897123) موفق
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
3. پوشه‌ها و pinها: بعضی متدها فعلاً آرایهٔ خالی یا false برمی‌گردانند؛ باید با جدول‌های chat_folders و chat_folder_items و ترتیب پین واقعی متصل شوند.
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
