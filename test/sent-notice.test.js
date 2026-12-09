/*
 * 送出結果通知（選用）：自動送出成功後通知，連續送出的則數合併；自動重設與手動送出不通知。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

async function setup(settings) {
  const env = createEnv({ autoSend: false, settings });
  await env.settle();
  env.add = async (text) =>
    (await env.send({ type: env.MSG.QUEUE_ADD, item: { text, url: 'https://claude.ai/chat/aaa', resetAt: Date.now() + 60000 } }))
      .item.id;
  env.sendItem = async (id, auto) => {
    const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id }, 7);
    const res = await env.send({ type: env.MSG.QUEUE_MARK_SENT, id, token: claim.token, confidence: 'strong', auto }, 7);
    await env.settle();
    return res;
  };
  env.notices = () => env.calls.notified.filter((n) => n.id === 'cq-sent');
  return env;
}

test('off by default: no notification after an automatic send', async () => {
  const env = await setup({});
  const res = await env.sendItem(await env.add('a'), true);
  assert.equal(res.ok, true);
  assert.equal(env.notices().length, 0);
});

test('automatic sends are counted together; manual sends are not notified', async () => {
  const env = await setup({ notifySent: true });
  await env.sendItem(await env.add('a'), true);
  await env.sendItem(await env.add('b'), true);
  await env.sendItem(await env.add('c'), false);
  const n = env.notices();
  assert.equal(n.length, 2);
  assert.match(n[0].message, /1/);
  assert.match(n[1].message, /2/);
  assert.equal(env.store.sentNotice.url, 'https://claude.ai/chat/aaa');
  assert.equal(JSON.stringify(env.store.sentNotice).includes('"a"'), false);
});

test('a later round starts counting from one again', async () => {
  const env = await setup({ notifySent: true });
  await env.sendItem(await env.add('a'), true);
  env.store.sentNotice.at -= 11 * 60 * 1000;
  await env.sendItem(await env.add('b'), true);
  assert.equal(env.store.sentNotice.count, 1);
});

test('a wrong token is not reported as sent', async () => {
  const env = await setup({ notifySent: true });
  const id = await env.add('a');
  await env.send({ type: env.MSG.QUEUE_CLAIM, id }, 7);
  const res = await env.send({ type: env.MSG.QUEUE_MARK_SENT, id, token: 'nope', auto: true }, 7);
  await env.settle();
  assert.equal(res.ok, false);
  assert.equal(env.notices().length, 0);
  assert.equal(env.store.queue.length, 1);
});
