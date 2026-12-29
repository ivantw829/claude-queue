/*
 * 分頁沒重新整理時殘留的舊上限提示：API 顯示還有額度，就不能把等待中的訊息往後延。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const HOUR = 3600 * 1000;

async function resetCheck(snapshot) {
  const env = createEnv({
    autoSend: false,
    tabs: [{ id: 1, url: 'https://claude.ai/chat/a', windowId: 1, active: true }],
    contentReply: (_id, msg) => (msg.type === 'usage:refresh' ? { snapshot } : { ok: true })
  });
  await env.settle();
  env.store.queue = [
    { id: 'x', text: 'hi', url: 'https://claude.ai/chat/a', status: 'waiting', createdAt: 1, resetAt: Date.now() - 1000, reasons: ['session', 'dom'] }
  ];
  await env.ctx.handleResetCheck();
  return env.store.queue[0];
}

test('a leftover banner does not postpone the queue when the API shows free quota', async () => {
  const it = await resetCheck({
    source: 'api+dom', full: true, fullReasons: ['dom'], resetAt: Date.now() + 24 * HOUR,
    session: { pct: 0, resetsAt: null }, weekly: { pct: 20, resetsAt: null }
  });
  assert.equal(it.status, 'ready');
  assert.equal(it.unverified, true);
});

test('a real limit, or a banner without API data, still postpones it', async () => {
  const later = Date.now() + 24 * HOUR;
  for (const [source, reasons] of [['api', ['weekly']], ['api+dom', ['weekly', 'dom']], ['dom', ['dom']]]) {
    const it = await resetCheck({ source, full: true, fullReasons: reasons, resetAt: later });
    assert.equal(it.status, 'waiting', source);
    assert.equal(it.resetAt, later);
  }
});
