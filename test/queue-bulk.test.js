/*
 * 批次操作：重試全部失敗的、清除全部失敗的、清空佇列。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const B64 = Buffer.from('hello file').toString('base64');

async function setup(items, opts = {}) {
  const env = createEnv({ autoSend: false, ...opts });
  await env.settle();
  let n = 0;
  env.store.queue = items.map((over) => ({
    id: over.id,
    text: over.id,
    url: 'https://claude.ai/chat/' + over.id,
    createdAt: 1000 + n++,
    resetAt: Date.now() + 3600000,
    status: 'waiting',
    attempts: 0,
    claim: null,
    ...over
  }));
  env.bulk = (action) => env.send({ type: env.MSG.QUEUE_BULK, action });
  env.byId = (id) => env.store.queue.find((i) => i.id === id);
  return env;
}

const claim = () => ({ token: 't', tabId: 1, at: Date.now() });

test('retryFailed makes failed items ready and opens the first one, skipping possibly-sent ones', async () => {
  const env = await setup([
    { id: 'w' },
    { id: 'f1', status: 'failed', lastError: 'fill-failed' },
    { id: 'f2', status: 'failed', lastError: 'uncertain' },
    { id: 'f3', status: 'failed', lastError: 'tab-closed-during-send' },
    { id: 'f4', status: 'failed', lastError: 'conversation-missing' }
  ]);
  const res = await env.bulk('retryFailed');
  await env.settle();
  assert.deepEqual({ ...res }, { ok: true, count: 2, skipped: 2 });
  assert.equal(env.byId('f1').status, 'ready');
  assert.equal(env.byId('f1').lastError, null);
  assert.equal(env.byId('f4').status, 'ready');
  assert.equal(env.byId('f2').status, 'failed', 'uncertain sends are never retried in bulk');
  assert.equal(env.byId('f3').status, 'failed');
  assert.equal(env.byId('w').status, 'waiting');
  assert.equal(env.calls.created.length, 1);
  assert.equal(env.calls.created[0].url, 'https://claude.ai/chat/f1');
  assert.equal(env.store.pendingRestore.mode, 'manual');
});

test('retryFailed with nothing to retry opens nothing', async () => {
  const env = await setup([{ id: 'f', status: 'failed', lastError: 'uncertain' }, { id: 'r', status: 'ready' }]);
  const res = await env.bulk('retryFailed');
  await env.settle();
  assert.equal(res.count, 0);
  assert.equal(env.calls.created.length, 0);
});

test('deleteFailed removes only failed items and their files', async () => {
  const env = await setup([]);
  const staged = await env.send({
    type: env.MSG.FILE_STAGE,
    file: { name: 'a.png', type: 'image/png', size: 10, lastModified: 1, data: B64 }
  });
  const added = await env.send({
    type: env.MSG.QUEUE_ADD,
    item: { text: 'with file', url: 'https://claude.ai/chat/a', resetAt: Date.now() + 60000, attachments: [staged.id] }
  });
  env.store.queue[0].status = 'failed';
  env.store.queue.push({ id: 'keep', text: 'k', url: 'https://claude.ai/chat/k', createdAt: 9e12, status: 'waiting', resetAt: Date.now() + 60000 });
  assert.equal(env.files.size, 1);
  const res = await env.bulk('deleteFailed');
  assert.equal(res.count, 1);
  assert.deepEqual(env.store.queue.map((i) => i.id), ['keep']);
  assert.equal(env.files.size, 0, 'attachments of ' + added.item.id + ' are gone');
});

test('clear empties the queue but leaves items being sent and auto-reset items', async () => {
  const env = await setup([
    { id: 'a' },
    { id: 'b', status: 'failed' },
    { id: 'sending', status: 'ready', claim: claim() },
    { id: 'k', keepalive: true, status: 'ready' }
  ]);
  const res = await env.bulk('clear');
  assert.equal(res.count, 2);
  assert.deepEqual(env.store.queue.map((i) => i.id).sort(), ['k', 'sending']);
  assert.equal(await env.chrome.alarms.get('cq-reset-check'), undefined, 'no waiting items left, alarm cleared');
});

test('unknown actions are refused', async () => {
  const env = await setup([{ id: 'a' }]);
  assert.equal((await env.bulk('nuke')).ok, false);
  assert.equal(env.store.queue.length, 1);
});
