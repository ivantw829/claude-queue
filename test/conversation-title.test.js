/*
 * 對話名稱：排隊時從分頁標題取得，只給 popup 顯示。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const url = 'https://claude.ai/chat/aaa';

test('the conversation name is taken from the page title', async () => {
  const { conversationTitle } = createEnv().ctx.CQ.text;
  assert.equal(conversationTitle('API refactor - Claude'), 'API refactor');
  assert.equal(conversationTitle('重構 API｜第二版 \\ Claude'), '重構 API｜第二版');
  assert.equal(conversationTitle('Notes on Claude'), 'Notes on Claude');
  assert.equal(conversationTitle('Claude'), null);
  assert.equal(conversationTitle(''), null);
  assert.equal(conversationTitle('x'.repeat(500)).length, 120);
});

test('the name is stored with the item, except for new chats, and never logged', async () => {
  const env = createEnv({ autoSend: false, settings: { sentHistory: true, debugLog: true } });
  await env.settle();
  const add = (item) => env.send({ type: env.MSG.QUEUE_ADD, item: { text: 'hi', ...item } });
  const a = await add({ url, title: 'Secret plan' });
  assert.equal(a.item.title, 'Secret plan');
  assert.equal((await add({ url: 'https://claude.ai/new', title: 'Old name' })).item.title, null);
  assert.equal((await add({ url, title: { evil: 1 } })).item.title, null);
  assert.equal((await add({ url })).item.title, null);

  const c = await env.send({ type: env.MSG.QUEUE_CLAIM, id: a.item.id }, 1);
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: a.item.id, token: c.token }, 1);
  assert.equal(env.store.sentLog[0].title, 'Secret plan');
  await env.send({ type: env.MSG.SENT_LOG_REQUEUE, id: env.store.sentLog[0].id });
  assert.equal(env.store.queue.find((i) => i.draft).title, 'Secret plan');

  await new Promise((r) => setTimeout(r, 600)); // logger flush
  assert.ok((env.store.logs || []).length > 0);
  assert.equal(JSON.stringify(env.store.logs).includes('Secret plan'), false);
});

test('a backup does not bring in conversation names', async () => {
  const env = createEnv({ autoSend: false });
  await env.settle();
  await env.send({ type: env.MSG.DATA_IMPORT, data: { app: 'claude-queue', queue: [{ text: 'a', url, title: 'Name' }] } });
  assert.equal(env.store.queue[0].title, null);
});
