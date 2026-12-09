/*
 * 匯入備份：設定只收認得的項目，自動送出／自動重設不會被匯入打開；佇列一律變成草稿。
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
  env.imp = async (data) => {
    const res = await env.send({ type: env.MSG.DATA_IMPORT, data });
    await env.settle();
    return res;
  };
  return env;
}

const backup = (over = {}) => ({ app: 'claude-queue', version: '0.8.0', settings: {}, queue: [], ...over });

test('rejects files that are not a Claude Queue backup', async () => {
  const env = await setup();
  assert.equal((await env.imp(null)).ok, false);
  assert.equal((await env.imp({ queue: [{ text: 'x' }] })).ok, false);
  assert.equal((await env.imp('claude-queue')).ok, false);
  assert.equal((env.store.queue || []).length, 0);
});

test('imported messages become drafts with new ids and are never opened automatically', async () => {
  const env = await setup({ autoSend: true });
  env.store.settings.autoSend = true;
  const res = await env.imp(
    backup({
      queue: [
        { text: 'first', url: 'https://claude.ai/chat/abc', model: 'opus', id: 'evil', status: 'ready', claim: { token: 'x' } },
        { text: 'second', url: 'https://evil.example/', model: 'gpt' },
        { text: '   ' },
        { text: 123 },
        null
      ]
    })
  );
  assert.equal(res.items, 2);
  const q = env.store.queue;
  assert.deepEqual(q.map((i) => i.text), ['first', 'second']);
  assert.ok(q.every((i) => i.draft === true && i.status === 'ready' && i.claim === null && i.id !== 'evil'));
  assert.equal(q[0].url, 'https://claude.ai/chat/abc');
  assert.equal(q[0].model, 'opus');
  assert.equal(q[1].url, 'https://claude.ai/new', 'a URL outside claude.ai is replaced');
  assert.equal(q[1].model, null);
  await env.send({ type: env.MSG.RESTORE_DONE });
  await env.settle();
  assert.equal(env.calls.created.length, 0, 'drafts are not auto-sent even with auto-send on');
});

test('imported messages are added after the existing queue', async () => {
  const env = await setup();
  await env.send({ type: env.MSG.QUEUE_ADD, item: { text: 'mine', url: 'https://claude.ai/chat/a', resetAt: Date.now() + 60000 } });
  await env.imp(backup({ queue: [{ text: 'a' }, { text: 'b' }] }));
  assert.deepEqual(env.store.queue.map((i) => i.text), ['mine', 'a', 'b']);
});

test('settings: known keys are applied, auto-send / auto reset / simulation are never changed by an import', async () => {
  const env = await setup();
  const res = await env.imp(
    backup({
      settings: {
        pollMinutes: 7,
        badgeMode: 'percent',
        usageWarnLevels: [70],
        autoSend: true,
        autoReset: true,
        debugSimulate: true,
        debugSimulateUntil: Date.now() + 999999,
        somethingElse: 'x'
      }
    })
  );
  assert.equal(res.ok, true);
  const s = env.store.settings;
  assert.equal(s.pollMinutes, 7);
  assert.equal(s.badgeMode, 'percent');
  assert.deepEqual(s.usageWarnLevels, [70]);
  assert.equal(s.autoSend, false);
  assert.equal(s.autoReset, false);
  assert.equal(s.debugSimulate, false);
  assert.equal('somethingElse' in s, false);
});

test('at most 200 messages are imported at once', async () => {
  const env = await setup();
  const res = await env.imp(backup({ queue: Array.from({ length: 250 }, (_, i) => ({ text: 'm' + i })) }));
  assert.equal(res.items, 200);
});
