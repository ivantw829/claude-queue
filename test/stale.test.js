/*
 * 放太久的訊息：額度重置後超過 staleDays 天還沒送出 → 不自動送出（手動仍可送）。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const DAY = 24 * 60 * 60 * 1000;

async function setup(items, settings = {}) {
  const env = createEnv({ autoSend: true, settings });
  await env.settle();
  let n = 0;
  env.store.queue = items.map((over) => ({
    id: over.id,
    text: over.id,
    url: 'https://claude.ai/chat/' + over.id,
    createdAt: Date.now() - 10 * DAY + n++,
    resetAt: Date.now() - 1000,
    status: 'ready',
    attempts: 0,
    claim: null,
    ...over
  }));
  env.done = async () => {
    await env.send({ type: env.MSG.RESTORE_DONE });
    await env.settle();
  };
  return env;
}

test('isStale counts from the reset time, not from when the message was queued', () => {
  const { ctx } = createEnv();
  const isStale = ctx.CQ.session.isStale;
  const now = 2_000_000_000_000;
  assert.equal(isStale({ createdAt: now - 10 * DAY, resetAt: now - 1 * DAY }, 3, now), false, 'waited a week for the weekly limit');
  assert.equal(isStale({ createdAt: now - 10 * DAY, resetAt: now - 4 * DAY }, 3, now), true);
  assert.equal(isStale({ createdAt: now - 10 * DAY, resetAt: now - 4 * DAY }, 0, now), false, '0 turns it off');
  assert.equal(isStale({ createdAt: now - 10 * DAY, resetAt: now - 4 * DAY, keepalive: true }, 3, now), false);
});

test('a stale ready message is skipped by auto-send; a fresh one is sent', async () => {
  const env = await setup([{ id: 'old', resetAt: Date.now() - 4 * DAY }, { id: 'fresh' }]);
  await env.done();
  assert.deepEqual(env.calls.created.map((c) => c.url), ['https://claude.ai/chat/fresh']);
});

test('setting 0 days sends old messages as before', async () => {
  const env = await setup([{ id: 'old', resetAt: Date.now() - 20 * DAY }], { staleDays: 0 });
  await env.done();
  assert.equal(env.calls.created.length, 1);
});

test('Try now still opens a stale message', async () => {
  const env = await setup([{ id: 'old', resetAt: Date.now() - 4 * DAY }]);
  await env.done();
  assert.equal(env.calls.created.length, 0);
  await env.send({ type: env.MSG.QUEUE_TRY_NOW, id: 'old' });
  assert.equal(env.store.pendingRestore.itemId, 'old');
  assert.equal(env.store.pendingRestore.mode, 'manual');
});

test('settings: staleDays is clamped and defaults to 3', () => {
  const { ctx } = createEnv();
  const n = ctx.CQ.settings.normalize;
  assert.equal(n({}).staleDays, 3);
  assert.equal(n({ staleDays: 0 }).staleDays, 0);
  assert.equal(n({ staleDays: 99 }).staleDays, 30);
  assert.equal(n({ staleDays: 'abc' }).staleDays, 3);
});
