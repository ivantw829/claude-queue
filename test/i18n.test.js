/*
 * 多語系測試：每個語系的 key 與 {佔位符} 都要和預設語系（en）一致；
 * usage.js 的頁面提示備援要能讀懂 claude.ai 各介面語言的上限提示與重置時間。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const LOCALES = fs.readdirSync(path.join(ROOT, '_locales'));
const load = (loc) => JSON.parse(fs.readFileSync(path.join(ROOT, '_locales', loc, 'messages.json'), 'utf8'));
const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort();

test('locales: en, ja, zh_CN, zh_TW exist and the default locale is one of them', () => {
  for (const loc of ['en', 'ja', 'zh_CN', 'zh_TW']) assert.ok(LOCALES.includes(loc), loc);
  assert.ok(LOCALES.includes(manifest.default_locale));
});

test('locales: zh_HK is a copy of zh_TW (Chrome would otherwise fall back to English)', () => {
  assert.deepEqual(load('zh_HK'), load('zh_TW'));
});

test('locales: every locale has the same keys and placeholders as the default', () => {
  const base = load(manifest.default_locale);
  for (const loc of LOCALES) {
    const msgs = load(loc);
    assert.deepEqual(Object.keys(msgs).sort(), Object.keys(base).sort(), `${loc} keys`);
    for (const [key, { message }] of Object.entries(msgs)) {
      assert.ok(message, `${loc}.${key} is empty`);
      assert.deepEqual(placeholders(message), placeholders(base[key].message), `${loc}.${key} placeholders`);
      assert.ok(!/\$\d|\$\w+\$/.test(message), `${loc}.${key} uses chrome $ placeholders`);
    }
  }
});

test('extension pages: every data-i18n key exists and no aria-label is hard-coded', () => {
  const keys = load(manifest.default_locale);
  for (const page of ['src/popup/popup.html', 'src/options/options.html']) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    for (const [, key] of html.matchAll(/data-i18n(?:-title|-label|-placeholder)?="(\w+)"/g)) assert.ok(keys[key], `${page}: ${key}`);
    assert.ok(!/\saria-label="/.test(html), `${page}: use data-i18n-label`);
  }
});

function loadUsage() {
  const ctx = { console, Date, document: { cookie: '' } };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['src/shared/constants.js', 'src/shared/logger.js', 'src/content/usage.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  }
  return ctx.CQ.usage;
}

test('limit banner text is recognized in English, Traditional/Simplified Chinese and Japanese', () => {
  const usage = loadUsage();
  for (const text of [
    "You've reached your usage limit",
    '你已達到用量上限',
    '你已达到用量上限',
    '消息额度已用完',
    '利用上限に達しました',
    'メッセージの上限に達しました'
  ]) {
    assert.ok(usage.isLimitText(text), text);
  }
  assert.ok(!usage.isLimitText('こんにちは'));
});

test('reset time parsing: Simplified Chinese and Japanese', () => {
  const usage = loadUsage();
  const now = new Date(2026, 11, 9, 10, 0, 0).getTime(); // 2026-12-09（週三）10:00 本地時間
  const at = (text) => {
    const r = usage.parseResetTimeFromText(text, now);
    assert.equal(r.estimated, false, text);
    return new Date(r.resetAt);
  };
  assert.equal(at('2 小时后重置').getTime(), now + 2 * 3600e3);
  assert.equal(at('30 分钟后').getTime(), now + 30 * 60e3);
  assert.equal(at('2時間30分後にリセット').getTime(), now + 150 * 60e3);
  assert.equal(at('15分後').getTime(), now + 15 * 60e3);

  let d = at('午後3:00にリセットされます');
  assert.deepEqual([d.getDate(), d.getHours(), d.getMinutes()], [9, 15, 0]);
  d = at('下午3:30重置');
  assert.deepEqual([d.getDate(), d.getHours(), d.getMinutes()], [9, 15, 30]);
  d = at('月曜日 9:00 にリセット');
  assert.deepEqual([d.getDay(), d.getHours()], [1, 9]);
  d = at('周一 午前9時');
  assert.deepEqual([d.getDay(), d.getHours()], [1, 9]);
});

test('guide: every locale links to its own guide page, and each page has the #install anchor', () => {
  const BASE = 'https://ivantw829.github.io/claude-queue/';
  for (const loc of LOCALES) {
    const url = load(loc).guideUrl.message;
    assert.ok(url.startsWith(BASE), `${loc} guideUrl`);
    const file = path.join(ROOT, 'docs', url.slice(BASE.length), 'index.html');
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, /id="install"/, `${file} #install`);
    assert.match(html, new RegExp(`<link rel="canonical" href="${url}">`), `${file} canonical`);
  }
});

test('guide: CQ.version.GUIDE_URL follows the UI language', () => {
  for (const [loc, suffix] of [['en', 'en/'], ['ja', 'ja/'], ['zh_CN', 'zh-CN/'], ['zh_TW', '']]) {
    const msgs = load(loc);
    const ctx = { chrome: { i18n: { getMessage: (k) => (msgs[k] ? msgs[k].message : '') } } };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/shared/version.js'), 'utf8'), ctx);
    assert.equal(ctx.CQ.version.GUIDE_URL, 'https://ivantw829.github.io/claude-queue/' + suffix);
    assert.equal(ctx.CQ.version.UPDATE_GUIDE_URL, ctx.CQ.version.GUIDE_URL + '#install');
    assert.equal(ctx.CQ.version.CHANGES_URL, ctx.CQ.version.GUIDE_URL + 'changelog/');
    assert.equal(ctx.CQ.version.changesUrl('0.8.2'), ctx.CQ.version.GUIDE_URL + 'changelog/#v0.8.2');
    assert.equal(ctx.CQ.version.changesUrl('bad'), ctx.CQ.version.GUIDE_URL + 'changelog/');
  }
});

test('guide: every locale has a changelog page with an anchor for the current version', () => {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version;
  for (const dir of ['', 'en/', 'ja/', 'zh-CN/']) {
    const file = path.join(ROOT, 'docs', dir, 'changelog', 'index.html');
    assert.ok(fs.existsSync(file), `${file} exists`);
    assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`<article class="release" id="v${version.replace(/\./g, '\\.')}">`), `${file} has #v${version}`);
  }
});
