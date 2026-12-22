/*
 * 送出鎖定（claim）的續期：按下送出前要再確認鎖定還在自己手上。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

async function setup() {
  const env = createEnv({ autoSend: false });
  await env.settle();
  env.store.queue = [
    { id: 'a', text: 'hi', url: 'https://claude.ai/chat/a', createdAt: Date.now(), resetAt: Date.now(), status: 'ready', claim: null }
  ];
  env.claim = (tab) => env.send({ type: env.MSG.QUEUE_CLAIM, id: 'a' }, tab);
  env.renew = (token, tab) => env.send({ type: env.MSG.QUEUE_CLAIM_RENEW, id: 'a', token }, tab);
  return env;
}

test('renewing extends a claim, so another tab cannot take it', async () => {
  const env = await setup();
  const c = await env.claim(1);
  env.store.queue[0].claim.at -= 119000;
  assert.equal((await env.renew(c.token, 1)).ok, true);
  assert.ok(Date.now() - env.store.queue[0].claim.at < 1000);
  assert.equal((await env.claim(2)).ok, false);
});

test('a claim that expired and was taken by another tab cannot be renewed', async () => {
  const env = await setup();
  const first = await env.claim(1);
  env.store.queue[0].claim.at -= 121000;
  const second = await env.claim(2);
  assert.equal(second.ok, true);
  assert.equal((await env.renew(first.token, 1)).ok, false);
  assert.equal((await env.renew(second.token, 2)).ok, true);
});

test('a claim cannot be renewed after the item was marked as interrupted, sent or deleted', async () => {
  const env = await setup();
  const c = await env.claim(1);
  env.store.queue[0].claim.at -= 121000;
  await env.ctx.reconcile();
  assert.equal(env.store.queue[0].lastError, 'send-interrupted');
  assert.equal((await env.renew(c.token, 1)).ok, false);

  env.store.queue = [];
  assert.equal((await env.renew(c.token, 1)).ok, false);
  assert.equal((await env.renew(undefined, 1)).ok, false);
});
