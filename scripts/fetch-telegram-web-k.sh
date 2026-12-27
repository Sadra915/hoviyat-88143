#!/usr/bin/env bash
set -euo pipefail

REPO_URL="https://github.com/TelegramOrg/Telegram-web-k.git"
PINNED_REF="9d427e76a688569596e495ab43873bf05513c45e"
REF="${TELEGRAM_WEB_K_REF:-$PINNED_REF}"
DEST="${1:-vendor/telegram-web-k/source}"

if ! command -v git >/dev/null 2>&1; then
  echo "git is required to fetch Telegram Web K." >&2
  exit 1
fi

mkdir -p "$(dirname "$DEST")"
if [ -e "$DEST" ]; then
  echo "Destination already exists: $DEST" >&2
  echo "Remove it first or choose another destination. No existing files were overwritten." >&2
  exit 2
fi

echo "[HOVIYAT] Fetching Telegram Web K at $REF"
git clone --filter=blob:none --no-checkout "$REPO_URL" "$DEST"
git -C "$DEST" sparse-checkout init --cone
git -C "$DEST" sparse-checkout set src public assets scripts patches e2e
git -C "$DEST" fetch --depth 1 origin "$REF"
git -C "$DEST" checkout --detach FETCH_HEAD

ACTUAL="$(git -C "$DEST" rev-parse HEAD)"
if [ "$ACTUAL" != "$REF" ]; then
  echo "Requested $REF but checked out $ACTUAL" >&2
  exit 3
fi

if [ ! -s "$DEST/LICENSE" ] || [ ! -s "$DEST/src/lib/getProxiedManagers.ts" ] || [ ! -s "$DEST/src/lib/appManagers/appManagersManager.ts" ]; then
  echo "Fetched tree is incomplete: required source/license files are missing." >&2
  exit 4
fi

echo "[HOVIYAT] Source checkout ready: $DEST"
echo "[HOVIYAT] Commit: $ACTUAL"
