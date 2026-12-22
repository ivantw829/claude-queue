#!/usr/bin/env bash
# Render the guide's screenshots (docs/assets/shots/<locale>-{popup,options}.webp, 2x) with
# headless Chrome from the real popup and options pages and the demo data in
# test/harness/chrome-stub.js. Re-run after a visible change to either page or a version bump.
# Needs cwebp (brew install webp).
set -euo pipefail

cd "$(dirname "$0")/../.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PORT="${PORT:-8794}"
OUT=docs/assets/shots
command -v cwebp >/dev/null || { echo "cwebp not found (brew install webp)" >&2; exit 1; }
TMP="$(mktemp -d)"

python3 -m http.server "$PORT" >/dev/null 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true; rm -rf "$TMP"' EXIT
for _ in $(seq 1 50); do
  curl -s -o /dev/null "http://localhost:$PORT/manifest.json" && break
  sleep 0.1
done

mkdir -p "$OUT"
shot() { # page, locale, css width, css height
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 \
    --blink-settings=preferredColorScheme=1 --user-data-dir="$TMP/profile" --window-size=1200,1000 \
    --virtual-time-budget=6000 --screenshot="$TMP/shot.png" \
    "http://localhost:$PORT/scripts/guide-screenshots/frame.html?page=$1&lang=$2&w=$3&h=$4" >/dev/null 2>&1
  cwebp -quiet -q 88 -crop 0 0 $(($3 * 2)) $(($4 * 2)) "$TMP/shot.png" -o "$OUT/$2-$1.webp"
  echo "$OUT/$2-$1.webp  $(($(wc -c <"$OUT/$2-$1.webp") / 1024)) KB"
}

for lang in zh_TW zh_CN en ja; do
  shot popup "$lang" 380 700
  shot options "$lang" 960 700
done
