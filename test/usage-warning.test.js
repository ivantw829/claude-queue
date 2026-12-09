/*
 * 用量預警：超過門檻時通知一次，同一個重置週期內不重複。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const MIN = 60000;
const END = Date.now() + 120 * MIN;
const WEEK_END = Date.now() + 3 * 24 * 60 * MIN;
const snap = (pct, { end = END, weekly = 10, source = 'api' } = {}) => ({
  source,
  full: pct >= 100,
  fetchedAt: Date.now(),
  session: { pct, resetsAt: end },
  weekly: { pct: weekly, resetsAt: WEEK_END }
});

async function setup(settings = {}) {
  const env = createEnv({ autoSend: false, settings });
  await env.settle();
  env.report = async (s) => {
    await env.send({ type: env.MSG.USAGE_SNAPSHOT, snapshot: s });
    await env.settle();
  };
  env.warnings = () => env.calls.notified.filter((n) => n.id.startsWith('cq-usage-warn:'));
  return env;
}

test('notifies once per threshold within a session', async () => {
  const env = await setup();
  await env.report(snap(50));
  assert.equal(env.warnings().length, 0);
  await env.report(snap(81));
  assert.equal(env.warnings().length, 1);
  assert.match(env.warnings()[0].title, /81%/);
  await env.report(snap(85));
  assert.equal(env.warnings().length, 1, 'same threshold is not repeated');
  await env.report(snap(96));
  assert.equal(env.warnings().length, 2);
});

test('crossing several thresholds at once sends a single notification', async () => {
  const env = await setup();
  await env.report(snap(97));
  assert.equal(env.warnings().length, 1);
  await env.report(snap(98));
  assert.equal(env.warnings().length, 1);
});

test('a new session warns again; 100% does not warn', async () => {
  const env = await setup();
  await env.report(snap(90));
  assert.equal(env.warnings().length, 1);
  await env.report(snap(85, { end: END + 5 * 60 * MIN }));
  assert.equal(env.warnings().length, 2);
  await env.report(snap(100, { end: END + 5 * 60 * MIN }));
  assert.equal(env.warnings().length, 2);
});

test('weekly usage has its own warning', async () => {
  const env = await setup();
  await env.report(snap(10, { weekly: 82 }));
  assert.equal(env.warnings().length, 1);
  assert.equal(env.warnings()[0].id, 'cq-usage-warn:weekly');
});

test('simulated or banner-only snapshots, and the setting being off, never warn', async () => {
  const env = await setup();
  await env.report(snap(90, { source: 'simulated' }));
  await env.report({ ...snap(90, { source: 'dom' }), session: null, weekly: null });
  assert.equal(env.warnings().length, 0);

  const off = await setup({ usageWarn: false });
  await off.report(snap(90));
  assert.equal(off.warnings().length, 0);
});

test('settings: thresholds accept a string, are cleaned up and capped at three', async () => {
  const env = await setup();
  const n = env.ctx.CQ.settings.normalize;
  assert.deepEqual(Array.from(n({ usageWarnLevels: '95, 80,80 abc 120 0' }).usageWarnLevels), [80, 95]);
  assert.deepEqual(Array.from(n({ usageWarnLevels: [50, 60, 70, 90] }).usageWarnLevels), [50, 60, 70]);
  assert.deepEqual(Array.from(n({}).usageWarnLevels), [80, 95]);
  assert.deepEqual(Array.from(n({ usageWarnLevels: '' }).usageWarnLevels), []);
});
