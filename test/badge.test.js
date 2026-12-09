/*
 * 工具列徽章：佇列有項目時顯示則數；空的時候依設定顯示工作階段用量或離重置的時間。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const MIN = 60000;
const snap = (pct, endInMin) => ({
  source: 'api',
  full: pct >= 100,
  fetchedAt: Date.now(),
  session: { pct, resetsAt: endInMin == null ? null : Date.now() + endInMin * MIN },
  weekly: { pct: 10, resetsAt: Date.now() + 5 * 24 * 60 * MIN }
});

async function setup(badgeMode) {
  const env = createEnv({ autoSend: false, settings: { badgeMode } });
  await env.settle();
  return env;
}

test('badgeInfo: percent, countdown and empty cases', () => {
  const { ctx } = createEnv();
  const info = ctx.CQ.session.badgeInfo;
  const now = 1_000_000_000_000;
  const s = (pct, resetsAt) => ({ session: { pct, resetsAt } });
  assert.equal(info(s(82.4, now + 125 * MIN), 'percent', now).text, '82%');
  assert.equal(info(s(82, now + 125 * MIN), 'countdown', now).text, '2:05');
  assert.equal(info(s(82, now + 44.2 * MIN), 'countdown', now).text, '45m');
  assert.equal(info(s(82, now + 60 * MIN), 'countdown', now).text, '1:00');
  assert.equal(info(s(100, now + 10 * MIN), 'percent', now).full, true);
  // 工作階段已結束、快照還沒更新 → 用量當作 0%，倒數不顯示
  assert.equal(info(s(100, now - MIN), 'percent', now).text, '0%');
  assert.equal(info(s(100, now - MIN), 'percent', now).full, false);
  assert.equal(info(s(40, now - MIN), 'countdown', now).text, '');
  assert.equal(info(s(0, null), 'countdown', now).text, '');
  assert.equal(info(s(82, now + MIN), 'off', now).text, '');
  assert.equal(info(null, 'percent', now).text, '');
  assert.equal(info({ session: null }, 'percent', now).text, '');
});

test('badge is empty by default when the queue is empty', async () => {
  const env = await setup(undefined);
  await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: snap(55, 120) });
  await env.settle();
  assert.equal(env.calls.badge.text, '');
  assert.equal(await env.chrome.alarms.get('cq-badge'), undefined);
});

test('percent mode shows session usage; a queued item takes over with the count', async () => {
  const env = await setup('percent');
  await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: snap(55, 120) });
  await env.settle();
  assert.equal(env.calls.badge.text, '55%');
  assert.equal(await env.chrome.alarms.get('cq-badge'), undefined, 'percent mode needs no per-minute alarm');

  const res = await env.send({
    type: env.MSG.QUEUE_ADD,
    item: { text: 'hi', url: 'https://claude.ai/chat/aaa', resetAt: Date.now() + 60 * MIN }
  });
  await env.settle();
  assert.equal(env.calls.badge.text, '1');

  await env.send({ type: env.MSG.QUEUE_DELETE, id: res.item.id });
  await env.settle();
  assert.equal(env.calls.badge.text, '55%');
});

test('countdown mode shows time left and keeps a per-minute alarm only while it has something to show', async () => {
  const env = await setup('countdown');
  await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: snap(55, 125) });
  await env.settle();
  assert.equal(env.calls.badge.text, '2:05');
  assert.ok(await env.chrome.alarms.get('cq-badge'));

  await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: snap(0, null) });
  await env.settle();
  assert.equal(env.calls.badge.text, '');
  assert.equal(await env.chrome.alarms.get('cq-badge'), undefined);
});

test('switching the setting updates the badge right away', async () => {
  const env = await setup('off');
  await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: snap(55, 125) });
  await env.settle();
  assert.equal(env.calls.badge.text, '');
  const oldValue = { ...env.store.settings };
  env.store.settings = { ...oldValue, badgeMode: 'percent' };
  for (const fn of env.listeners.storageChanged) fn({ settings: { oldValue, newValue: env.store.settings } }, 'local');
  await env.settle();
  assert.equal(env.calls.badge.text, '55%');
});
