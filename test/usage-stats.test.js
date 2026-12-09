/*
 * 用量統計：每個工作階段一筆（最高用量、碰到上限的時間），只有數字。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./helpers/sw-env');

const MIN = 60000;
const H = 60 * MIN;

async function setup() {
  const env = createEnv({ autoSend: false, settings: { usageWarn: false } });
  await env.settle();
  env.report = async (pct, end, source = 'api') => {
    await env.send({
      type: env.MSG.USAGE_SNAPSHOT,
      snapshot: { source, full: pct >= 100, fetchedAt: Date.now(), session: { pct, resetsAt: end }, weekly: { pct: 5, resetsAt: Date.now() + 99 * H } }
    });
    await env.settle();
  };
  return env;
}

test('one record per session: peak only goes up, the first 100% is remembered', async () => {
  const env = await setup();
  const end = Date.now() + 2 * H;
  await env.report(30, end);
  await env.report(72.4, end);
  await env.report(60, end);
  assert.equal(env.store.usageStats.length, 1);
  assert.equal(env.store.usageStats[0].peak, 72);
  assert.equal(env.store.usageStats[0].hitAt, null);
  await env.report(100, end);
  const hit = env.store.usageStats[0].hitAt;
  assert.ok(hit > 0);
  await env.report(100, end);
  assert.equal(env.store.usageStats[0].hitAt, hit, 'first time is kept');
});

test('a new session adds a record; idle, simulated and banner-only snapshots add nothing', async () => {
  const env = await setup();
  const end = Date.now() + 2 * H;
  await env.report(30, end);
  await env.report(10, end + 5 * H);
  assert.equal(env.store.usageStats.length, 2);
  await env.report(0, null);
  await env.report(100, Date.now() - MIN);
  await env.report(90, end + 10 * H, 'simulated');
  await env.report(90, end + 10 * H, 'dom');
  assert.equal(env.store.usageStats.length, 2);
});

test('recordUsage returns null when nothing changed and caps the list', () => {
  const { ctx } = createEnv();
  const rec = ctx.CQ.session.recordUsage;
  const now = 2_000_000_000_000;
  const snap = (pct, end) => ({ source: 'api', session: { pct, resetsAt: end } });
  const one = rec([], snap(50, now + H), now);
  assert.equal(rec(one, snap(50, now + H), now), null);
  assert.equal(rec(one, snap(40, now + H), now), null);
  let list = [];
  for (let i = 0; i < 70; i++) list = rec(list, snap(10, now + (i + 1) * 5 * H), now) || list;
  assert.equal(list.length, 60);
  assert.equal(list[list.length - 1].end, now + 70 * 5 * H, 'the newest sessions are kept');
});

test('summarizeUsage covers the last 7 days', () => {
  const { ctx } = createEnv();
  const now = 2_000_000_000_000;
  const D = 24 * H;
  const s = ctx.CQ.session.summarizeUsage(
    [
      { end: now - 9 * D, peak: 100, hitAt: now - 9 * D },
      { end: now - 2 * D, peak: 100, hitAt: now - 2 * D },
      { end: now - 1 * D, peak: 40, hitAt: null }
    ],
    7,
    now
  );
  assert.deepEqual({ ...s }, { sessions: 2, hits: 1, avgPeak: 70 });
});
