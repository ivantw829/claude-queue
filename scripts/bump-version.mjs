#!/usr/bin/env node
// 一次更新 manifest.json 與說明網站各頁的版本號。
//   node scripts/bump-version.mjs 0.9.0
// 更新紀錄的內容要自己寫：test/i18n.test.js 會檢查四頁都有 #v<版本> 的條目。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const next = process.argv[2] || '';
if (!/^\d+\.\d+\.\d+$/.test(next)) {
  console.error('Usage: node scripts/bump-version.mjs <major.minor.patch>');
  process.exit(1);
}
const manifestPath = path.join(root, 'manifest.json');
const current = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).version;
const num = (v) => v.split('.').map(Number);
const [a, b] = [num(next), num(current)];
const newer = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
if (newer < 0) {
  console.error(`${next} is lower than the current version ${current}`);
  process.exit(1);
}

const today = new Date();
const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
function update(rel, rules) {
  const file = path.join(root, rel);
  let text = fs.readFileSync(file, 'utf8');
  const counts = rules.map(([re, to]) => {
    let n = 0;
    text = text.replace(re, (...m) => (n++, m[1] + to + m[2]));
    return n;
  });
  if (counts[0] === 0) throw new Error(`${rel}: version not found`);
  fs.writeFileSync(file, text);
  console.log(`${rel}: ${counts.join(' + ')}`);
}

update('manifest.json', [[/("version": ")[^"]+(")/g, next]]);
const page = [
  [/(class="version-tag">v)[\d.]+(<)/g, next],
  [/("softwareVersion": ")[^"]+(")/g, next],
  [/("dateModified": ")[^"]+(")/g, date],
];
for (const lang of ['', 'en/', 'ja/', 'zh-CN/']) {
  update(`docs/${lang}index.html`, page);
  update(`docs/${lang}changelog/index.html`, page);
}
update('docs/sitemap.xml', [[/(<lastmod>)[^<]+(<\/lastmod>)/g, date]]);
console.log(`${current} → ${next}. Next: changelog entries, then scripts/build-store.sh.`);
