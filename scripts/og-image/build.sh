#!/usr/bin/env bash
# Render the guide site's Open Graph images (1200×630) from template.html with headless Chrome.
#   docs/assets/og-image.png        zh-TW (root page)
#   docs/assets/og-image-zh-CN.png  zh-CN
#   docs/assets/og-image-en.png     en
#   docs/assets/og-image-ja.png     ja
set -euo pipefail

cd "$(dirname "$0")/../.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TEMPLATE="file://$PWD/scripts/og-image/template.html"
PROFILE="$(mktemp -d)"
trap 'rm -rf "$PROFILE"' EXIT

for lang in zh-TW zh-CN en ja; do
  if [ "$lang" = zh-TW ]; then out=docs/assets/og-image.png; else out="docs/assets/og-image-$lang.png"; fi
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --user-data-dir="$PROFILE" --window-size=1200,630 --virtual-time-budget=2000 \
    --screenshot="$PWD/$out" "$TEMPLATE?lang=$lang" >/dev/null 2>&1
  echo "$out"
done
