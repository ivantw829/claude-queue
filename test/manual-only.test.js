/*
 * 單則自動送出開關（manualOnly）：開著「重置後自動送出」時，被標成「這則要我確認」的項目不會自動送出。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

async function setup(items, opts = {}) {
  const env = createEnv({ autoSend: true, ...opts });
  await env.settle();
  let n = 0;
  env.store.queue = items.map((over) => ({
    id: over.id,
    text: over.id,
    url: 'https://claude.ai/chat/' + over.id,
    createdAt: 1000 + n++,
    resetAt: Date.now() - 1000,
    status: 'waiting',
    attempts: 0,
    claim: null,
    ...over
  }));
  env.byId = (id) => env.store.queue.find((i) => i.id === id);
  env.update = (id, patch) => env.send({ type: env.MSG.QUEUE_UPDATE, id, ...patch });
  env.usageOk = async () => {
    await env.send({
      type: env.MSG.USAGE_SNAPSHOT,
      snapshot: { source: 'api', full: false, fetchedAt: Date.now(), session: { pct: 3, resetsAt: Date.now() + 3600000 } }
    });
    await env.settle();
  };
  return env;
}

test('QUEUE_UPDATE sets the flag without touching the text, and validates its input', async () => {
  const env = await setup([{ id: 'a' }]);
  assert.equal((await env.update('a', { manualOnly: true })).ok, true);
  assert.equal(env.byId('a').manualOnly, true);
  assert.equal(env.byId('a').text, 'a');
  assert.equal((await env.update('a', { text: 'edited' })).ok, true);
  assert.equal(env.byId('a').manualOnly, true, 'editing the text keeps the flag');
  assert.equal((await env.update('a', {})).ok, false);
  assert.equal((await env.update('a', { text: '  ' })).ok, false);
  assert.equal((await env.update('a', { manualOnly: 'yes' })).ok, false);
});

test('a manual-only item is not opened automatically after the reset; the others are', async () => {
  const env = await setup([{ id: 'a', manualOnly: true }, { id: 'b' }]);
  await env.usageOk();
  assert.equal(env.byId('a').status, 'ready');
  assert.deepEqual(env.calls.created.map((c) => c.url), ['https://claude.ai/chat/b']);
  const ready = env.calls.notified.find((n) => n.id === 'cq-ready');
  assert.match(ready.message, /1/, 'only one message is announced as auto-sending');
});

test('when nothing will be sent automatically, the notification does not claim it will', async () => {
  const env = await setup([{ id: 'a', manualOnly: true }]);
  await env.usageOk();
  assert.equal(env.calls.created.length, 0);
  const ready = env.calls.notified.find((n) => n.id === 'cq-ready');
  const zh = require('../_locales/zh_TW/messages.json');
  assert.equal(ready.message, zh.notifyReadyBody.message.replace('{count}', '1'));
});

test('Try now still opens a manual-only item, in manual mode', async () => {
  const env = await setup([{ id: 'a', manualOnly: true, status: 'ready' }]);
  await env.send({ type: env.MSG.QUEUE_TRY_NOW, id: 'a' });
  assert.equal(env.store.pendingRestore.mode, 'manual');
  assert.equal(env.store.pendingRestore.itemId, 'a');
});

test('turning the flag off sends a ready item right away', async () => {
  const env = await setup([{ id: 'a', manualOnly: true, status: 'ready' }]);
  await env.update('a', { manualOnly: false });
  await env.settle();
  assert.equal(env.calls.created.length, 1);
  assert.equal(env.store.pendingRestore.mode, 'auto');
});

test('the flag applies to a whole new-chat group; items being sent and auto-reset items are refused', async () => {
  const env = await setup([
    { id: 'g1', newChatGroup: 'G', url: 'https://claude.ai/new' },
    { id: 'g2', newChatGroup: 'G', url: 'https://claude.ai/new' },
    { id: 's', claim: { token: 't', tabId: 1, at: Date.now() } },
    { id: 'k', keepalive: true }
  ]);
  await env.update('g2', { manualOnly: true });
  assert.equal(env.byId('g1').manualOnly, true);
  assert.equal(env.byId('g2').manualOnly, true);
  assert.equal((await env.update('s', { manualOnly: true })).error, 'sending');
  assert.equal((await env.update('k', { manualOnly: true })).error, 'not allowed');
});
