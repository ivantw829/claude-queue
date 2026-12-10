#!/usr/bin/env bash
# Render the Chrome Web Store screenshots (1280×800, no alpha) with headless Chrome.
#   store/screenshots/<locale>/2-popup.png    slogan + the real popup with demo data
#   store/screenshots/<locale>/4-options.png  the real options page
# The numbers follow the list in store/STORE_LISTING.md section 8. Screenshots 1, 3 and 5
# need a real claude.ai session and are taken by hand.
set -euo pipefail

cd "$(dirname "$0")/../.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PORT="${PORT:-8793}"
PROFILE="$(mktemp -d)"

python3 -m http.server "$PORT" >/dev/null 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true; rm -rf "$PROFILE"' EXIT
for _ in $(seq 1 50); do
  curl -s -o /dev/null "http://localhost:$PORT/manifest.json" && break
  python3 -c 'import time; time.sleep(0.1)'
done

shot() { # url, output
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --user-data-dir="$PROFILE" --window-size=1280,800 --virtual-time-budget=6000 \
    --screenshot="$PWD/$2" "$1" >/dev/null 2>&1
  # The store rejects PNGs with an alpha channel: go through BMP to drop it.
  if [ "$(sips -g hasAlpha "$2" | awk '/hasAlpha/ {print $2}')" = yes ]; then
    sips -s format bmp "$2" --out "$2.bmp" >/dev/null && sips -s format png "$2.bmp" --out "$2" >/dev/null && rm "$2.bmp"
  fi
  echo "$2  $(sips -g pixelWidth -g pixelHeight -g hasAlpha "$2" | awk 'NR>1 {printf "%s ", $2}')"
}

for lang in zh_TW zh_CN en ja; do
  mkdir -p "store/screenshots/$lang"
  shot "http://localhost:$PORT/scripts/store-screenshots/popup.html?lang=$lang" "store/screenshots/$lang/2-popup.png"
  shot "http://localhost:$PORT/test/harness/preview.html?page=options&demo=1&lang=$lang" "store/screenshots/$lang/4-options.png"
done
