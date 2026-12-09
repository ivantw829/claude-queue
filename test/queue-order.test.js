/*
 * 調整佇列順序：和相鄰的區塊交換；新對話群組整組一起移動；順序決定送出的先後。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

async function setup(items) {
  const env = createEnv({ autoSend: false });
  await env.settle();
  let n = 0;
  env.store.queue = items.map((over) => ({
    id: over.id,
    text: over.id,
    url: 'https://claude.ai/chat/' + over.id,
    createdAt: 1000 + n++,
    resetAt: Date.now() + 60000,
    status: 'waiting',
    attempts: 0,
    claim: null,
    ...over
  }));
  env.ids = () => env.store.queue.map((i) => i.id);
  env.move = (id, dir) => env.send({ type: env.MSG.QUEUE_MOVE, id, dir });
  return env;
}

test('moves an item up and down; edges are refused', async () => {
  const env = await setup([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  assert.equal((await env.move('c', 'up')).ok, true);
  assert.deepEqual(env.ids(), ['a', 'c', 'b']);
  assert.equal((await env.move('a', 'down')).ok, true);
  assert.deepEqual(env.ids(), ['c', 'a', 'b']);
  assert.equal((await env.move('c', 'up')).error, 'edge');
  assert.equal((await env.move('b', 'down')).error, 'edge');
  assert.equal((await env.move('zzz', 'up')).error, 'not found');
  assert.equal((await env.move('a', 'sideways')).ok, false);
});

test('items queued later go to the end, after reordered ones', async () => {
  const env = await setup([{ id: 'a' }, { id: 'b' }]);
  await env.move('b', 'up');
  await env.send({ type: env.MSG.QUEUE_ADD, item: { text: 'new', url: 'https://claude.ai/chat/n', resetAt: Date.now() + 60000 } });
  assert.deepEqual(env.store.queue.map((i) => i.text), ['b', 'a', 'new']);
});

test('a new-chat group moves as one block and keeps its internal order', async () => {
  const env = await setup([{ id: 'x' }, { id: 'g1', newChatGroup: 'G' }, { id: 'g2', newChatGroup: 'G' }, { id: 'y' }]);
  await env.move('g2', 'up');
  assert.deepEqual(env.ids(), ['g1', 'g2', 'x', 'y']);
  await env.move('y', 'up');
  await env.move('y', 'up');
  assert.deepEqual(env.ids(), ['y', 'g1', 'g2', 'x']);
  const [g1, g2] = ['g1', 'g2'].map((id) => env.store.queue.find((i) => i.id === id));
  assert.ok(g1.createdAt < g2.createdAt, 'group order used by auto-send is untouched');
});

test('items being sent or restored cannot be moved, and neither can their neighbour past them', async () => {
  const env = await setup([{ id: 'a' }, { id: 'b', claim: { token: 't', tabId: 1, at: Date.now() } }, { id: 'c' }]);
  assert.equal((await env.move('b', 'up')).error, 'busy');
  assert.equal((await env.move('a', 'down')).error, 'busy');
  assert.equal((await env.move('c', 'up')).error, 'busy');
  assert.deepEqual(env.ids(), ['a', 'b', 'c']);
});

test('auto-reset items are left out of the ordering', async () => {
  const env = await setup([{ id: 'a' }, { id: 'k', keepalive: true }, { id: 'b' }]);
  assert.equal((await env.move('b', 'up')).ok, true);
  assert.deepEqual(env.ids().filter((i) => i !== 'k'), ['b', 'a']);
  assert.equal((await env.move('k', 'up')).error, 'not found');
});

test('the new order decides which ready item is opened first', async () => {
  const env = await setup([{ id: 'a', status: 'ready' }, { id: 'b', status: 'ready' }]);
  await env.move('b', 'up');
  for (const fn of env.listeners.notifClick) await fn('cq-ready');
  await env.settle();
  assert.equal(env.calls.created[0].url, 'https://claude.ai/chat/b');
});
