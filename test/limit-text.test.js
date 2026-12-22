/*
 * 頁面上限提示的分類：「快到上限」只是提醒，還能送；「已達上限」才擋。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function loadUsage(banners = []) {
  const el = (text) => ({ textContent: text, contains: () => false, closest: () => null });
  const ctx = {
    console, Date,
    document: { cookie: '', querySelector: () => null, querySelectorAll: (sel) => (sel === '.banner' ? banners.map(el) : []) }
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['src/shared/constants.js', 'src/shared/logger.js', 'src/content/usage.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  }
  ctx.CQ.selectors = { find: () => null, SELECTORS: { userMessage: ['.msg'], limitBanner: ['.banner'] } };
  return ctx.CQ.usage;
}

const WARNING = [
  'Approaching 5-hour limit',
  'Approaching usage limit · resets at 5 PM',
  'Approaching weekly limit\nLimit resets Monday 9:00 AM',
  "You've used 90% of your session limit",
  "You've used 75.5% of your weekly limit. Resets Monday 9:00 AM",
  "You've reached 90% of your weekly limit",
  "You're close to your usage limit",
  'You have almost reached your message limit',
  '已使用每週用量上限的 90%',
  '即將達到用量上限',
  '已使用 90%，每週用量上限於週一重置',
  '接近 5 小時用量上限',
  '即将达到用量上限',
  '已使用 80% 的消息额度上限',
  'まもなく利用上限に達します',
  '利用上限の90%を使用しました',
  '利用上限に近づいています'
];
const FULL = [
  "You've reached your usage limit",
  'You have reached your usage limit. Your limit resets at 3:00 PM',
  '5-hour limit reached ∙ resets 3pm',
  "You've hit your weekly limit",
  "You've used 100% of your weekly limit",
  "You've reached your Opus limit. You've used 80% of your weekly limit",
  'Approaching weekly limit. 5-hour limit reached',
  "You're out of free messages until 5 PM",
  '0% of your usage limit remaining',
  '你已達到用量上限',
  '訊息額度已用完',
  '已达到用量上限',
  '利用上限に達しました',
  // 分不清楚的維持原本的行為（當成已滿）
  'Weekly limit resets Monday 9:00 AM',
  'Usage limit'
];

test('warnings about getting close to a limit are not treated as a reached limit', () => {
  const usage = loadUsage();
  for (const text of WARNING) assert.equal(usage.classifyLimitText(text), 'warning', text);
});

test('reached limits, and texts that cannot be told apart, still count as full', () => {
  const usage = loadUsage();
  for (const text of FULL) assert.equal(usage.classifyLimitText(text), 'full', text);
});

test('unrelated text is neither', () => {
  const usage = loadUsage();
  for (const text of ['こんにちは', 'Reply to Claude…', '90% cotton', '接近中午了']) assert.equal(usage.classifyLimitText(text), null, text);
});

test('a warning banner does not make the snapshot full when the API says 90%', () => {
  const usage = loadUsage([WARNING[0], WARNING[3]]);
  const api = { session: { pct: 90, resetsAt: Date.now() + 3e6 }, weekly: { pct: 20, resetsAt: Date.now() + 9e8 }, extras: [] };
  const snap = usage.buildSnapshot(api, usage.detectLimitFromDom(), null);
  assert.equal(snap.full, false);
  assert.equal(snap.source, 'api');
});

test('a reached banner next to a warning is still found', () => {
  const usage = loadUsage(['Approaching weekly limit', "You've reached your Opus limit until 5 PM"]);
  assert.equal(usage.detectLimitFromDom().limited, true);
});
