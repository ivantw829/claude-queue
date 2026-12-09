#!/usr/bin/env bash
# 打包上傳到 Chrome 線上應用程式商店的 .zip。
#
#   scripts/build-store.sh            → dist/claude-queue-<version>.zip
#   scripts/build-store.sh --skip-tests
#
# 只放執行時需要的檔案（manifest.json、_locales、icons、src、LICENSE），
# 不含測試、教學網站、商店文件與 git 資料。打包前會先跑語法檢查與單元測試，
# 並確認 manifest 引用的每個檔案都在 zip 裡。
#
# 商店版和 GitHub 版是同一份程式碼：新版本檢查只在 installType === 'development'
# （從原始碼載入）時執行，商店安裝的版本不會發出任何對外請求。
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

SKIP_TESTS=0
[[ "${1:-}" == "--skip-tests" ]] && SKIP_TESTS=1

VERSION="$(node -p "require('./manifest.json').version")"
OUT_DIR="$ROOT/dist"
ZIP="$OUT_DIR/claude-queue-$VERSION.zip"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

INCLUDE=(manifest.json _locales icons src LICENSE)

echo "▶ Claude Queue v$VERSION"

echo "▶ 語法檢查"
while IFS= read -r f; do node --check "$f"; done < <(find src -name '*.js')
for f in _locales/*/messages.json; do node -e "JSON.parse(require('fs').readFileSync('$f','utf8'))"; done

if [[ $SKIP_TESTS -eq 0 ]]; then
  echo "▶ 單元測試"
  node --test test/ > "$STAGE/test.log" 2>&1 || { tail -40 "$STAGE/test.log"; echo "✗ 測試失敗，未打包"; exit 1; }
  grep -E '^(ℹ|#) (tests|pass|fail) ' "$STAGE/test.log" || true
fi

echo "▶ 複製檔案"
mkdir -p "$STAGE/pkg"
for p in "${INCLUDE[@]}"; do cp -R "$p" "$STAGE/pkg/"; done
find "$STAGE/pkg" \( -name '.DS_Store' -o -name 'Thumbs.db' -o -name '*.map' \) -delete

echo "▶ 檢查 manifest 引用的檔案"
node - "$STAGE/pkg" <<'EOF'
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const refs = new Set();
const add = (p) => p && refs.add(p);
Object.values(m.icons || {}).forEach(add);
Object.values((m.action && m.action.default_icon) || {}).forEach(add);
add(m.action && m.action.default_popup);
add(m.options_ui && m.options_ui.page);
add(m.background && m.background.service_worker);
(m.content_scripts || []).forEach((cs) => [...(cs.js || []), ...(cs.css || [])].forEach(add));
// service worker 的 importScripts 與 html 裡的 <script src>/<link href>
const sw = m.background && m.background.service_worker;
if (sw) {
  const src = fs.readFileSync(path.join(dir, sw), 'utf8');
  const block = (src.match(/importScripts\(([\s\S]*?)\)/) || [])[1] || '';
  for (const [, p] of block.matchAll(/['"]([^'"]+)['"]/g)) add(p.startsWith('/') ? p.slice(1) : path.posix.join(path.posix.dirname(sw), p));
}
for (const page of [m.action && m.action.default_popup, m.options_ui && m.options_ui.page].filter(Boolean)) {
  const html = fs.readFileSync(path.join(dir, page), 'utf8');
  for (const [, p] of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) add(path.posix.normalize(path.posix.join(path.posix.dirname(page), p)));
}
const missing = [...refs].filter((p) => !fs.existsSync(path.join(dir, p)));
if (missing.length) { console.error('✗ 缺少檔案：\n  ' + missing.join('\n  ')); process.exit(1); }
if (!fs.existsSync(path.join(dir, '_locales', m.default_locale, 'messages.json'))) { console.error('✗ 缺少 default_locale'); process.exit(1); }
if (m.key || m.update_url) { console.error('✗ 商店版 manifest 不可含 key 或 update_url'); process.exit(1); }
console.log(`  ${refs.size} 個引用的檔案都存在`);
EOF

echo "▶ 打包"
mkdir -p "$OUT_DIR"
rm -f "$ZIP"
(cd "$STAGE/pkg" && zip -qr -X "$ZIP" .)

echo "✓ $ZIP"
echo "  $(unzip -l "$ZIP" | tail -1 | awk '{print $2}') 個檔案，$(du -h "$ZIP" | cut -f1 | tr -d ' ')"
