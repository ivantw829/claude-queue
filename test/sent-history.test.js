/*
 * 已送出紀錄（選用）：預設不保留；打開後保留最近 50 則，可重新排隊成草稿；關掉就刪除。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

async function setup(settings = {}) {
  const env = createEnv({ autoSend: false, settings });
  await env.settle();
  env.sendOne = async (text, over = {}) => {
    const add = await env.send({
      type: env.MSG.QUEUE_ADD,
      item: { text, url: 'https://claude.ai/chat/aaa', resetAt: Date.now() + 60000, model: 'opus', ...over }
    });
    const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: add.item.id }, 7);
    await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: add.item.id, token: claim.token }, 7);
    await env.settle();
  };
  return env;
}

test('off by default: nothing about a sent message is kept except its id', async () => {
  const env = await setup();
  await env.sendOne('secret text');
  assert.equal(env.store.sentLog, undefined);
  assert.equal(JSON.stringify(env.store).includes('secret text'), false);
});

test('on: sent messages are kept (newest 50), long text is cut', async () => {
  const env = await setup({ sentHistory: true });
  await env.sendOne('hello');
  assert.equal(env.store.sentLog.length, 1);
  assert.equal(env.store.sentLog[0].text, 'hello');
  assert.equal(env.store.sentLog[0].model, 'opus');
  assert.equal(env.store.sentLog[0].truncated, false);
  await env.sendOne('x'.repeat(25000));
  assert.equal(env.store.sentLog[1].text.length, 20000);
  assert.equal(env.store.sentLog[1].truncated, true);
  env.store.sentLog = Array.from({ length: 50 }, (_, i) => ({ id: 'o' + i, text: 't' + i, url: 'https://claude.ai/new', sentAt: i }));
  await env.sendOne('newest');
  assert.equal(env.store.sentLog.length, 50);
  assert.equal(env.store.sentLog[49].text, 'newest');
  assert.equal(env.store.sentLog[0].id, 'o1');
});

test('auto-reset messages are not kept', async () => {
  const env = await setup({ sentHistory: true });
  env.store.queue = [{ id: 'k', text: 'Hello World!', url: 'https://claude.ai/new', createdAt: 1, status: 'ready', keepalive: true, claim: null }];
  const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: 'k' }, 7);
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: 'k', token: claim.token }, 7);
  await env.settle();
  assert.equal((env.store.sentLog || []).length, 0);
});

test('requeue adds a draft that is never auto-sent; the entry stays', async () => {
  const env = await setup({ sentHistory: true });
  await env.sendOne('again please');
  const id = env.store.sentLog[0].id;
  assert.equal((await env.send({ type: env.MSG.SENT_LOG_REQUEUE, id })).ok, true);
  const item = env.store.queue[0];
  assert.equal(item.text, 'again please');
  assert.equal(item.draft, true);
  assert.equal(item.status, 'ready');
  assert.equal(item.model, 'opus');
  assert.notEqual(item.id, id);
  assert.equal(env.store.sentLog.length, 1);
  assert.equal((await env.send({ type: env.MSG.SENT_LOG_REQUEUE, id: 'nope' })).ok, false);
});

test('clearing, and turning the setting off, delete the kept text', async () => {
  const env = await setup({ sentHistory: true });
  await env.sendOne('one');
  await env.send({ type: env.MSG.SENT_LOG_CLEAR });
  assert.equal(env.store.sentLog, undefined);

  await env.sendOne('two');
  assert.equal(env.store.sentLog.length, 1);
  const oldValue = { ...env.store.settings };
  env.store.settings = { ...oldValue, sentHistory: false };
  for (const fn of env.listeners.storageChanged) fn({ settings: { oldValue, newValue: env.store.settings } }, 'local');
  await env.settle();
  assert.equal(env.store.sentLog, undefined);
});
