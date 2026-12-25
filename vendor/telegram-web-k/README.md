# HOVIYAT — Telegram Web K source

This folder is the integration boundary for the upstream Telegram Web K source.
The full upstream source is fetched reproducibly by `scripts/fetch-telegram-web-k.sh`
from `TelegramOrg/Telegram-web-k` at a pinned commit. It is intentionally not copied
into every HOVIYAT release archive; the upstream source remains separately licensed
under GPL-3.0-only.

Do not use the visual-preview workflow as the product build. The preview workflow
copies upstream prebuilt `public/` assets and does **not** connect them to HOVIYAT
Supabase. A real port must build from source and route manager calls through the
HOVIYAT adapter with fail-closed behavior.

Required integration boundary:
- Supabase Auth is the only HOVIYAT identity/session authority.
- Supabase Postgres/RLS/RPC/Realtime/Storage are the only HOVIYAT application backend.
- Telegram MTProto, Telegram account/session storage, Telegram API transports, and
  Telegram payments must not run in HOVIYAT mode.
- Unknown manager methods must reject; they must never fall back to Telegram.
- GPLv3 and third-party notices must be retained for all distributed derivatives.
