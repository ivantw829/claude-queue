/*
 * 自動重設的「上次結果」：送出、略過、失敗都要留下紀錄；略過不算失敗。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

async function withItem(over = {}) {
  const env = createEnv();
  await env.settle();
  env.store.keepalive = { conversationUrl: 'https://claude.ai/chat/k', failCount: 1, lastSentAt: 5 };
  env.store.queue = [
    { id: 'k1', text: 'hi', url: 'https://claude.ai/chat/k', status: 'ready', createdAt: Date.now(), keepalive: true, ...over }
  ];
  return env;
}

test('KEEPALIVE_SKIPPED removes the item and records why, without counting a failure', async () => {
  const env = await withItem({ claim: { token: 'T', at: Date.now() } });
  const res = await env.send({ type: env.MSG.KEEPALIVE_SKIPPED, id: 'k1', token: 'T', reason: 'session-active' });
  assert.equal(res.ok, true);
  assert.equal(env.store.queue.length, 0);
  assert.equal(env.store.keepalive.lastResult.result, 'session-active');
  assert.equal(env.store.keepalive.failCount, 1);
  assert.equal(env.store.keepalive.lastSentAt, 5);
});

test('KEEPALIVE_SKIPPED leaves items claimed elsewhere, normal items and unknown reasons alone', async () => {
  for (const [over, reason] of [
    [{ claim: { token: 'other', at: Date.now() } }, 'session-active'],
    [{ keepalive: false }, 'session-active'],
    [{}, 'whatever']
  ]) {
    const env = await withItem(over);
    const res = await env.send({ type: env.MSG.KEEPALIVE_SKIPPED, id: 'k1', token: null, reason });
    assert.equal(res.ok, false);
    assert.equal(env.store.queue.length, 1);
    assert.equal(env.store.keepalive.lastResult, undefined);
  }
});

test('sent and failed auto resets record lastResult', async () => {
  const env = await withItem();
  await env.ctx.keepaliveSent();
  assert.equal(env.store.keepalive.lastResult.result, 'sent');
  await env.ctx.keepaliveFailed({ url: 'https://claude.ai/chat/k' }, 'not-sent', { notify: false });
  assert.equal(env.store.keepalive.lastResult.result, 'failed');
  assert.equal(env.store.keepalive.lastResult.reason, 'not-sent');
});
