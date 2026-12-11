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

// ───────────── 每週用量 ─────────────

const D = 24 * H;

test('recordWeekly: one record per week, peak only goes up, the first 100% is kept', () => {
  const { ctx } = createEnv();
  const rec = ctx.CQ.session.recordWeekly;
  const now = 2_000_000_000_000;
  const snap = (pct, end, source = 'api') => ({ source, weekly: { pct, resetsAt: end } });
  const end = now + 3 * D;
  let list = rec([], snap(40, end), now);
  assert.deepEqual({ ...list[0] }, { end, peak: 40, hitAt: null, lastPct: 40, lastAt: now });
  list = rec(list, snap(100, end + 2 * MIN), now + H);
  assert.equal(list.length, 1, 'a small drift of resets_at is the same week');
  assert.equal(list[0].peak, 100);
  assert.equal(list[0].hitAt, now + H);
  list = rec(list, snap(100, end), now + 2 * H) || list;
  assert.equal(list[0].hitAt, now + H, 'first time is kept');
  list = rec(list, snap(5, end + 7 * D), now + 4 * D);
  assert.equal(list.length, 2, 'a new week adds a record');
  assert.equal(list[1].peak, 5);
});

test('recordWeekly ignores simulated, banner-only, empty and past snapshots', () => {
  const { ctx } = createEnv();
  const rec = ctx.CQ.session.recordWeekly;
  const now = 2_000_000_000_000;
  assert.equal(rec([], { source: 'simulated', weekly: { pct: 50, resetsAt: now + D } }, now), null);
  assert.equal(rec([], { source: 'dom', weekly: { pct: 50, resetsAt: now + D } }, now), null);
  assert.equal(rec([], { source: 'api', weekly: { pct: null, resetsAt: now + D } }, now), null);
  assert.equal(rec([], { source: 'api', weekly: { pct: 50, resetsAt: now - MIN } }, now), null);
  assert.equal(rec([], { source: 'api', weekly: null }, now), null);
  assert.equal(rec([], { source: 'api+dom', weekly: { pct: 50, resetsAt: now + D } }, now).length, 1);
});

test('recordWeekly skips unchanged writes, except near the reset, and caps the list', () => {
  const { ctx } = createEnv();
  const rec = ctx.CQ.session.recordWeekly;
  const now = 2_000_000_000_000;
  const snap = (pct, end) => ({ source: 'api', weekly: { pct, resetsAt: end } });
  const end = now + 2 * D;
  const one = rec([], snap(30, end), now);
  assert.equal(rec(one, snap(30, end), now + 10 * MIN), null, 'unchanged within 30 minutes');
  assert.equal(rec(one, snap(30, end), now + 31 * MIN)[0].lastAt, now + 31 * MIN, 'lastAt refreshed after 30 minutes');
  const near = end - 10 * MIN;
  const late = rec(one, snap(30, end), near);
  assert.equal(late[0].lastAt, near, 'always refreshed close to the reset');
  let list = [];
  for (let i = 0; i < 15; i++) list = rec(list, snap(10, now + (i + 1) * 7 * D), now) || list;
  assert.equal(list.length, 12);
  assert.equal(list[list.length - 1].end, now + 15 * 7 * D, 'the newest weeks are kept');
});

test('SW stores weekly usage and schedules a snapshot alarm 10 minutes before the weekly reset', async () => {
  const env = await setup();
  const weeklyEnd = Date.now() + 3 * D;
  await env.send({
    type: env.MSG.USAGE_SNAPSHOT,
    snapshot: { source: 'api', full: false, fetchedAt: Date.now(), session: { pct: 20, resetsAt: Date.now() + 2 * H }, weekly: { pct: 63.6, resetsAt: weeklyEnd } }
  });
  await env.settle();
  assert.equal(env.store.usageWeekly.length, 1);
  assert.equal(env.store.usageWeekly[0].peak, 64);
  assert.equal(env.store.usageStats.length, 1, 'session stats still recorded');
  const alarm = await env.chrome.alarms.get('cq-weekly-snapshot');
  assert.ok(alarm);
  assert.equal(alarm.scheduledTime, weeklyEnd - 10 * MIN);
});

test('no weekly snapshot alarm for a past or simulated weekly reset', async () => {
  const env = await setup();
  await env.send({
    type: env.MSG.USAGE_SNAPSHOT,
    snapshot: { source: 'api', full: false, fetchedAt: Date.now(), session: null, weekly: { pct: 99, resetsAt: Date.now() + 5 * MIN } }
  });
  await env.send({
    type: env.MSG.USAGE_SNAPSHOT,
    snapshot: { source: 'simulated', full: true, fetchedAt: Date.now(), session: null, weekly: { pct: 100, resetsAt: Date.now() + 3 * D } }
  });
  await env.settle();
  assert.equal(await env.chrome.alarms.get('cq-weekly-snapshot'), undefined);
});

test('the weekly snapshot alarm asks a claude.ai tab to refresh usage', async () => {
  const tabs = [{ id: 7, url: 'https://claude.ai/chat/abc', active: true, windowId: 1 }];
  const env = createEnv({
    tabs,
    autoSend: false,
    settings: { usageWarn: false },
    contentReply: (id, msg) => (msg.type === 'usage:refresh' ? { snapshot: { source: 'api', full: false } } : { ok: true })
  });
  await env.settle();
  for (const fn of env.listeners.alarm) fn({ name: 'cq-weekly-snapshot' });
  await env.settle();
  assert.ok(env.calls.sent.some((c) => c.id === 7 && c.msg.type === env.MSG.USAGE_REFRESH));
});
