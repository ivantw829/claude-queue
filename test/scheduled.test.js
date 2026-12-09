/*
 * 定時送出：用量沒滿時也能排到指定時間；時間到之前不會被提早放行；到時間後照一般流程確認用量。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const MIN = 60000;
const H = 60 * MIN;
const okSnap = () => ({ source: 'api', full: false, fetchedAt: Date.now(), session: { pct: 5, resetsAt: Date.now() + 4 * H } });

async function setup(opts = {}) {
  const env = createEnv({ autoSend: true, settings: { usageWarn: false }, ...opts });
  await env.settle();
  env.schedule = (at, over = {}) =>
    env.send({ type: env.MSG.QUEUE_ADD, item: { text: 'later', url: 'https://claude.ai/chat/aaa', scheduledAt: at, ...over } });
  env.alarm = async (name) => {
    for (const fn of env.listeners.alarm) fn({ name });
    await env.settle();
    await env.settle();
  };
  return env;
}

test('a scheduled message waits with its own time as the reset time', async () => {
  const env = await setup();
  const at = Date.now() + 3 * H;
  const res = await env.schedule(at, { resetAt: Date.now() + 99 * H, reasons: ['session'], resetEstimated: true });
  assert.equal(res.ok, true);
  const it = env.store.queue[0];
  assert.equal(it.scheduledAt, at);
  assert.equal(it.resetAt, at);
  assert.equal(it.resetEstimated, false);
  assert.deepEqual(it.reasons, ['scheduled']);
  assert.equal(it.status, 'waiting');
  assert.equal((await env.chrome.alarms.get('cq-reset-check')).scheduledTime, at + 30000);
});

test('times in the past or more than 30 days ahead are refused', async () => {
  const env = await setup();
  assert.equal((await env.schedule(Date.now() - MIN)).ok, false);
  assert.equal((await env.schedule(Date.now() + 31 * 24 * H)).ok, false);
  assert.equal((await env.schedule('soon')).ok, false);
  assert.equal((env.store.queue || []).length, 0);
});

test('usage being available does not release a scheduled message early', async () => {
  const env = await setup();
  await env.schedule(Date.now() + 3 * H);
  await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: okSnap() });
  await env.settle();
  assert.equal(env.store.queue[0].status, 'waiting');
  assert.equal(env.calls.created.length, 0);
});

test('a limit-queued message next to it is still released early as before', async () => {
  const env = await setup();
  await env.schedule(Date.now() + 3 * H);
  await env.send({ type: env.MSG.QUEUE_ADD, item: { text: 'limit', url: 'https://claude.ai/chat/bbb', resetAt: Date.now() + H, reasons: ['session'] } });
  await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: okSnap() });
  await env.settle();
  const byText = Object.fromEntries(env.store.queue.map((i) => [i.text, i.status]));
  assert.equal(byText.later, 'waiting');
  assert.equal(byText.limit, 'ready');
});

test('when the time comes and usage is available, it becomes ready and auto-send opens it', async () => {
  const env = await setup({ tabs: [{ id: 1, url: 'https://claude.ai/chat/zzz', windowId: 1, active: true }], contentReply: (id, msg) => (msg.type === 'usage:refresh' ? { snapshot: okSnap() } : { ok: true }) });
  await env.schedule(Date.now() + 3 * H);
  env.store.queue[0].resetAt = env.store.queue[0].scheduledAt = Date.now() - 1000;
  await env.alarm('cq-reset-check');
  assert.equal(env.store.queue[0].status, 'ready');
  assert.equal(env.calls.created[0].url, 'https://claude.ai/chat/aaa');
});

test('when the time comes but usage is full, it is moved to the limit reset instead of being sent', async () => {
  const resetAt = Date.now() + 2 * H;
  const full = { source: 'api', full: true, resetAt, estimated: false, fetchedAt: Date.now(), session: { pct: 100, resetsAt: resetAt } };
  const env = await setup({ tabs: [{ id: 1, url: 'https://claude.ai/chat/zzz', windowId: 1, active: true }], contentReply: (id, msg) => (msg.type === 'usage:refresh' ? { snapshot: full } : { ok: true }) });
  await env.schedule(Date.now() + 3 * H);
  env.store.queue[0].resetAt = env.store.queue[0].scheduledAt = Date.now() - 1000;
  await env.alarm('cq-reset-check');
  assert.equal(env.store.queue[0].status, 'waiting');
  assert.equal(env.store.queue[0].resetAt, resetAt);
  assert.equal(env.calls.created.length, 0);
});
