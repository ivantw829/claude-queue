/*
 * 組織：cookie lastActiveOrg 是目前使用中的組織，切換後要跟著換，不能一直查舊的。
 *
 *   node --test test/
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

function load({ cookie = '', stored = {}, denied = [] } = {}) {
  const calls = [];
  const document = { cookie, querySelectorAll: () => [] };
  const orgs = [
    { uuid: A, capabilities: ['chat', 'claude_pro'] },
    { uuid: B, capabilities: ['chat', 'raven'] }
  ];
  const ctx = {
    console, Date, setTimeout, clearTimeout, AbortController, document,
    chrome: { storage: { local: { get: async (k) => (k in stored ? { [k]: stored[k] } : {}), set: async (o) => Object.assign(stored, o) } } },
    fetch: async (url) => {
      calls.push(url);
      if (url === '/api/organizations') return { ok: true, json: async () => orgs };
      const id = url.split('/')[3];
      if (denied.includes(id)) return { ok: false, status: 403 };
      return { ok: true, json: async () => ({ five_hour: { utilization: id === A ? 100 : 5, resets_at: null } }) };
    }
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['src/shared/constants.js', 'src/shared/logger.js', 'src/shared/session.js', 'src/content/usage.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  }
  ctx.CQ.selectors = { find: () => null, SELECTORS: { userMessage: ['.msg'], limitBanner: ['.banner'] } };
  ctx.CQ.settings = { get: () => ({}) };
  return { usage: ctx.CQ.usage, document, calls };
}

test('usage and plan follow the active organization when the cookie changes', async () => {
  const env = load({ cookie: 'lastActiveOrg=' + A });
  const first = await env.usage.getStatus();
  assert.equal(first.session.pct, 100);
  assert.equal(first.plan.kind, 'pro');
  env.document.cookie = 'lastActiveOrg=' + B;
  const second = await env.usage.getStatus();
  assert.equal(second.session.pct, 5);
  assert.equal(second.plan.kind, 'team');
});

test('without a cookie the stored organization is used', async () => {
  const env = load({ stored: { orgId: B } });
  assert.equal((await env.usage.fetchUsageApi()).session.pct, 5);
  assert.deepEqual(env.calls, [`/api/organizations/${B}/usage`]);
});

test('an organization the server refuses is not asked again on every poll', async () => {
  const env = load({ cookie: 'lastActiveOrg=' + B, denied: [B] });
  assert.equal((await env.usage.fetchUsageApi()).session.pct, 100);
  env.calls.length = 0;
  await env.usage.fetchUsageApi();
  assert.deepEqual(env.calls, [`/api/organizations/${A}/usage`]);
});
