/*
 * 自動送出一次只處理一則：不會因為另一份用量快照就蓋掉還沒被分頁領取的還原工作，
 * 被跳過或沒被領取的項目之後會補做。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const MIN = 60000;
const H = 60 * MIN;
const NEXT = 'cq-auto-next';
const okSnap = () => ({
  source: 'api', full: false, fetchedAt: Date.now(),
  session: { pct: 5, resetsAt: Date.now() + 4 * H }, weekly: { pct: 5, resetsAt: Date.now() + 90 * H }
});

async function setup(opts = {}) {
  const env = createEnv({ autoSend: true, settings: { usageWarn: false }, ...opts });
  await env.settle();
  env.item = (id, over = {}) => ({
    id, text: 'text ' + id, url: 'https://claude.ai/chat/' + id, createdAt: Date.now() - 10 * MIN, resetAt: Date.now() - MIN,
    status: 'waiting', reasons: ['session'], attempts: 0, lastError: null, claim: null, ...over
  });
  env.q = (id) => env.store.queue.find((i) => i.id === id);
  env.snapshot = async (tabId = 1) => {
    await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: okSnap() }, tabId);
    await env.settle();
  };
  env.fire = async () => {
    for (const fn of env.listeners.alarm) fn({ name: NEXT });
    await env.settle();
    await env.settle();
  };
  env.expireRestoring = (id) => (env.q(id).restoring.at -= 4 * MIN);
  return env;
}

test('a second usage snapshot does not replace a restore that no tab has picked up yet', async () => {
  const env = await setup();
  env.store.queue = [env.item('b')];
  await env.snapshot();
  assert.deepEqual(env.calls.created.map((t) => t.url), ['https://claude.ai/chat/b']);
  const tabB = env.calls.created[0].id;

  // 另一則在 b 的分頁還在載入時變成可送
  env.store.queue.push(env.item('c'));
  await env.snapshot();
  assert.equal(env.q('c').status, 'ready');
  assert.equal(env.calls.created.length, 1, 'c is not opened while b is being restored');
  const r = await env.send({ type: env.MSG.RESTORE_CHECK }, tabB);
  assert.equal(r.item && r.item.id, 'b');
});

test('simultaneous triggers open one tab only', async () => {
  const env = await setup();
  env.store.queue = [env.item('a', { status: 'ready' }), env.item('b', { status: 'ready' })];
  await Promise.all([1, 2, 3].map((t) => env.send({ type: env.MSG.RESTORE_DONE }, t)));
  await env.settle();
  assert.equal(env.calls.created.length, 1);
});

test('the message that had to wait is opened when the first one is done', async () => {
  const env = await setup();
  env.store.queue = [env.item('b'), env.item('c')];
  await env.snapshot();
  const tabB = env.calls.created[0].id;
  await env.send({ type: env.MSG.RESTORE_CHECK }, tabB);
  const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: 'b' }, tabB);
  await env.send({ type: env.MSG.RESTORE_DONE }, 77);
  assert.equal(env.calls.created.length, 1, 'nothing is opened while b is being sent');
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: 'b', token: claim.token, confidence: 'strong' }, tabB);
  await env.send({ type: env.MSG.RESTORE_DONE }, tabB);
  assert.equal(env.calls.created[1].url, 'https://claude.ai/chat/c');
});

test('the message that had to wait is opened by the alarm when the first one is kept in the queue', async () => {
  const env = await setup();
  env.store.queue = [env.item('b'), env.item('c')];
  await env.snapshot();
  const tabB = env.calls.created[0].id;
  await env.send({ type: env.MSG.RESTORE_CHECK }, tabB);
  await env.send({ type: env.MSG.QUEUE_RELEASE, id: 'b', status: 'ready' }, tabB); // 使用者按「保留在佇列」
  assert.ok(await env.chrome.alarms.get(NEXT), 'alarm is set');
  await env.fire();
  assert.deepEqual(env.calls.created.map((t) => t.url), ['https://claude.ai/chat/b', 'https://claude.ai/chat/c']);

  // 都被保留之後，alarm 不會再把它們打開
  const tabC = env.calls.created[1].id;
  await env.send({ type: env.MSG.RESTORE_CHECK }, tabC);
  await env.send({ type: env.MSG.QUEUE_RELEASE, id: 'c', status: 'ready' }, tabC);
  await env.fire();
  assert.equal(env.calls.created.length, 2, 'kept messages are not reopened');
  assert.equal(await env.chrome.alarms.get(NEXT), undefined, 'alarm is gone');
});

test('a restore that no tab picks up is tried once more, then fails with a notification', async () => {
  const env = await setup();
  env.store.queue = [env.item('b')];
  await env.snapshot();
  await env.fire();
  assert.equal(env.calls.reloaded.length + env.calls.sent.filter((s) => s.msg.type === 'restore:start').length, 0, 'still within the time limit');

  env.expireRestoring('b');
  env.chrome.tabs.sendMessage = async () => {
    throw new Error('no receiver'); // 分頁仍沒有 content script
  };
  await env.fire();
  assert.deepEqual(env.calls.reloaded, [env.calls.created[0].id], 'the tab is reloaded');
  assert.equal(env.q('b').status, 'ready');

  env.expireRestoring('b');
  env.calls.notified.length = 0;
  await env.fire();
  assert.equal(env.q('b').status, 'failed');
  assert.equal(env.q('b').lastError, 'not-picked-up');
  assert.equal(env.calls.notified.length, 1);
  assert.equal(env.store.pendingRestore, undefined, 'a late tab cannot pick it up any more');
});

test('a restore that was picked up is never reopened by the alarm', async () => {
  const env = await setup();
  env.store.queue = [env.item('b')];
  await env.snapshot();
  await env.send({ type: env.MSG.RESTORE_CHECK }, env.calls.created[0].id);
  env.expireRestoring('b'); // 例如使用者取消倒數，確認列一直開著
  await env.fire();
  assert.equal(env.calls.created.length, 1);
  assert.equal(env.calls.reloaded.length, 0);
  assert.equal(env.q('b').status, 'ready');
});

test('after a browser restart, messages that were waiting for their turn are picked up again', async () => {
  const env = await setup();
  env.store.queue = [env.item('b', { status: 'ready', autoOwed: true })];
  for (const fn of env.listeners.startup) fn();
  await env.settle();
  await env.settle();
  assert.ok(await env.chrome.alarms.get(NEXT));
  await env.fire();
  assert.equal(env.calls.created.length, 1);
});

test('with auto-send off, nothing is opened and no alarm is set', async () => {
  const env = await setup({ autoSend: false });
  env.store.queue = [env.item('b')];
  await env.snapshot();
  await env.fire();
  assert.equal(env.calls.created.length, 0);
  assert.equal(await env.chrome.alarms.get(NEXT), undefined);
});

test('"try now" works while an automatic restore is running, and the replaced one is recovered', async () => {
  const env = await setup();
  env.store.queue = [env.item('b')];
  await env.snapshot();
  env.store.queue.push(env.item('m', { resetAt: Date.now() + H }));
  await env.send({ type: env.MSG.QUEUE_TRY_NOW, id: 'm' });
  assert.equal(env.calls.created[1].url, 'https://claude.ai/chat/m');
  await env.send({ type: env.MSG.RESTORE_CHECK }, env.calls.created[1].id);
  env.expireRestoring('b');
  env.expireRestoring('m');
  await env.fire();
  assert.equal(env.store.pendingRestore ? env.store.pendingRestore.itemId : 'started', 'started');
  assert.ok(env.calls.sent.some((s) => s.msg.type === 'restore:start' && s.msg.item.id === 'b'));
});

test('the next message of the same conversation is marked as being restored in that tab', async () => {
  const env = await setup();
  env.store.queue = [env.item('b', { status: 'ready' })];
  const r = await env.send({ type: env.MSG.RESTORE_NEXT, url: 'https://claude.ai/chat/b' }, 5);
  assert.equal(r.item.id, 'b');
  await env.send({ type: env.MSG.RESTORE_DONE }, 6);
  assert.equal(env.calls.created.length, 0);
  assert.equal(env.q('b').restoring.tabId, 5);
});

test('while a tab waits for the reply to finish, the next message of that conversation is not opened by the alarm', async () => {
  const url = 'https://claude.ai/chat/same';
  const env = await setup();
  env.store.queue = [env.item('b', { url }), env.item('c', { url, createdAt: Date.now() - 5 * MIN })];
  await env.snapshot();
  const tab = env.calls.created[0].id;
  await env.send({ type: env.MSG.RESTORE_CHECK }, tab);
  const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: 'b' }, tab);
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: 'b', token: claim.token, confidence: 'strong' }, tab);
  const peek = await env.send({ type: env.MSG.RESTORE_NEXT, url, peek: true }, tab);
  assert.equal(peek.item.id, 'c');

  env.q('c').restoring.at -= 5 * MIN; // 回應生成了五分鐘
  await env.fire();
  assert.equal(env.calls.sent.filter((s) => s.msg.type === 'restore:start').length, 0);
  const next = await env.send({ type: env.MSG.RESTORE_NEXT, url }, tab);
  assert.equal(next.item.id, 'c');

  // 等待期間分頁被關掉 → 由 alarm 補做
  env.q('c').autoOwed = true;
  env.q('c').restoring = { tabId: tab, at: Date.now(), mode: 'auto', startedAt: Date.now(), waitUntil: Date.now() + 9 * MIN };
  env.tabs.length = 0;
  for (const fn of env.listeners.tabRemoved) fn(tab);
  await env.settle();
  await env.fire();
  assert.equal(env.calls.created.length, 2);
});

test('giving up on an endless reply also stops the other messages of that conversation, not other conversations', async () => {
  const url = 'https://claude.ai/chat/same';
  const env = await setup();
  env.store.queue = [
    env.item('b', { url, status: 'ready' }),
    env.item('c', { url, status: 'ready' }),
    env.item('d', { url, status: 'ready', manualOnly: true }),
    env.item('e', { url: 'https://claude.ai/chat/other', status: 'ready' })
  ];
  const peek = await env.send({ type: env.MSG.RESTORE_NEXT, url, peek: true }, 7);
  assert.equal(peek.item.id, 'b');
  assert.ok(env.q('b').restoring.waitUntil - Date.now() > env.ctx.CQ.TIMING.GENERATION_WAIT_MS + MIN);
  await env.send({ type: env.MSG.RESTORE_GIVE_UP, id: 'b', reason: 'still-generating', wholeConversation: true }, 7);
  assert.equal(env.q('b').status, 'failed');
  assert.equal(env.q('c').status, 'failed');
  assert.equal(env.q('c').lastError, 'still-generating');
  assert.equal(env.q('d').status, 'ready');
  assert.equal(env.calls.created.length, 1);
  assert.match(env.calls.created[0].url, /other/);
});
