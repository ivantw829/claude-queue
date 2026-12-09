/*
 * 自動重設（keepalive）測試：用 vm 載入真正的 service-worker.js 與 usage.js，chrome API 以記憶體 stub 取代。
 *
 *   node --test test/
 *
 * 快照都用真正的 CQ.usage.buildSnapshot() 從「API 回應＋頁面提示」組出來，
 * 這樣工作階段結束後的各種實際狀態（API 回 null、停在 100%、頁面殘留上限提示）都會被涵蓋。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const zh = JSON.parse(fs.readFileSync(path.join(ROOT, '_locales/zh_TW/messages.json'), 'utf8'));
const H = 3600 * 1000;
const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 10, 12, 18, 0, 0); // 台灣時間凌晨 2 點

function mkEvent() {
  const ls = [];
  return { addListener: (f) => ls.push(f), fire: (...a) => ls.map((f) => f(...a)), ls };
}

function createEnv({ autoReset = true, autoSend = false, now = T0, settings = {} } = {}) {
  const clock = { now };
  const store = {};
  const onChanged = mkEvent();
  const alarms = {};
  const calls = { created: [], notified: [], sent: [] };
  let tabs = [];
  let nextTab = 100;
  let responder = null;
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const FakeDate = class extends Date {
    constructor(...a) {
      super(...(a.length ? a : [clock.now]));
    }
    static now() {
      return clock.now;
    }
  };
  const chrome = {
    runtime: {
      id: 'ext',
      onMessage: mkEvent(),
      onInstalled: mkEvent(),
      onStartup: mkEvent(),
      getURL: (p) => 'chrome-extension://ext/' + p,
      sendMessage: async () => ({})
    },
    i18n: { getMessage: (k) => (zh[k] ? zh[k].message : '') },
    storage: {
      onChanged,
      local: {
        async get(keys) {
          const ks = keys == null ? Object.keys(store) : [].concat(keys);
          const out = {};
          for (const k of ks) if (k in store) out[k] = clone(store[k]);
          return out;
        },
        async set(obj) {
          const changes = {};
          for (const [k, v] of Object.entries(obj)) {
            changes[k] = { oldValue: clone(store[k]), newValue: clone(v) };
            store[k] = clone(v);
          }
          onChanged.fire(changes, 'local');
        },
        async remove(k) {
          for (const key of [].concat(k)) delete store[key];
        },
        async clear() {
          for (const k of Object.keys(store)) delete store[k];
        }
      }
    },
    alarms: {
      onAlarm: mkEvent(),
      async create(name, o) {
        alarms[name] = { name, scheduledTime: o.when };
      },
      async get(name) {
        return alarms[name];
      },
      async clear(name) {
        delete alarms[name];
        return true;
      },
      async clearAll() {
        for (const k of Object.keys(alarms)) delete alarms[k];
      }
    },
    notifications: {
      onClicked: mkEvent(),
      async clear() {},
      async create(id, o) {
        calls.notified.push({ id, ...o });
      }
    },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: {
      onRemoved: mkEvent(),
      async query() {
        return tabs;
      },
      async create(o) {
        const tab = { id: nextTab++, url: o.url, windowId: 1, active: true };
        tabs.push(tab);
        calls.created.push(o.url);
        return tab;
      },
      async update() {},
      async reload() {},
      async sendMessage(id, msg) {
        calls.sent.push({ id, msg });
        if (!responder) throw new Error('no receiver');
        return responder(id, msg);
      }
    },
    windows: { get: async () => ({ state: 'normal' }), update: async () => {} }
  };
  const ctx = { chrome, console, setTimeout, clearTimeout, setInterval, clearInterval, Date: FakeDate, crypto: globalThis.crypto };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  ctx.importScripts = (...files) => {
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/background/service-worker.js'), 'utf8'), ctx, {
    filename: 'service-worker.js'
  });
  // usage.js 只用來組快照（buildSnapshot 是純函式）
  ctx.document = { cookie: '' };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/content/usage.js'), 'utf8'), ctx, { filename: 'usage.js' });

  const send = (msg, tabId = 100) =>
    new Promise((resolve) => {
      const r = chrome.runtime.onMessage.ls[0](msg, { id: 'ext', tab: { id: tabId } }, resolve);
      if (r !== true) resolve(undefined);
    });
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const MSG = ctx.CQ.MSG;

  /** 依「API 回應 JSON」與「頁面上限提示」組出真正的快照 */
  function snap(apiJson, domText = null) {
    const api = apiJson ? ctx.CQ.usage.parseUsageResponse(apiJson) : null;
    const dom = domText
      ? { limited: true, ...ctx.CQ.usage.parseResetTimeFromText(domText, clock.now) }
      : { limited: false };
    return ctx.CQ.usage.buildSnapshot(api, dom, apiJson ? null : 'HTTP 500', clock.now);
  }
  async function pushSnapshot(s) {
    await send({ type: MSG.USAGE_SNAPSHOT, snapshot: s });
    await settle();
  }
  const keepaliveItems = () => (store.queue || []).filter((i) => i.keepalive);

  const ready = (async () => {
    await settle();
    await chrome.storage.local.set({ settings: { autoReset, autoSend, notifications: true, ...settings } });
    await settle();
    calls.created.length = 0;
  })();

  return {
    ctx, chrome, store, alarms, calls, clock, send, settle, MSG, snap, pushSnapshot, keepaliveItems, ready,
    setTabs: (t) => (tabs = t),
    setResponder: (f) => (responder = f)
  };
}

const iso = (ms) => new Date(ms).toISOString();
const weekly = (now) => ({ utilization: 30, resets_at: iso(now + 50 * H) });

// ─────────────── 工作階段結束後 API 可能的樣子 ───────────────

test('session ended: five_hour {0, null} → sends', async () => {
  const env = createEnv();
  await env.ready;
  await env.pushSnapshot(env.snap({ five_hour: { utilization: 0, resets_at: null }, seven_day: weekly(T0) }));
  assert.equal(env.keepaliveItems().length, 1);
  assert.deepEqual(env.calls.created, ['https://claude.ai/new']);
});

test('session ended: five_hour is null → sends', async () => {
  const env = createEnv();
  await env.ready;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(T0) }));
  assert.equal(env.keepaliveItems().length, 1, 'five_hour: null means no active session');
});

test('session ended: five_hour still 100% with resets_at in the past → sends', async () => {
  const env = createEnv();
  await env.ready;
  await env.pushSnapshot(
    env.snap({ five_hour: { utilization: 100, resets_at: iso(T0 - 10 * MIN) }, seven_day: weekly(T0) })
  );
  assert.equal(env.keepaliveItems().length, 1, 'a limit whose reset time has passed is not blocking');
});

test('session ended but the open page still shows the old limit banner → sends', async () => {
  const env = createEnv();
  await env.ready;
  // 睡前碰到上限，頁面一直顯示「resets at 1:00 AM」沒有重新整理；現在已過了那個時間
  const s = env.snap(
    { five_hour: { utilization: 0, resets_at: null }, seven_day: weekly(T0) },
    'You have reached your usage limit. Your limit resets at 1:00 AM'
  );
  assert.equal(s.full, true, 'precondition: stale banner makes the snapshot look full');
  await env.pushSnapshot(s);
  assert.equal(env.keepaliveItems().length, 1, 'API data wins over a stale page banner');
});

test('weekly limit full → does not send, alarm waits for weekly reset', async () => {
  const env = createEnv();
  await env.ready;
  const end = T0 + 20 * H;
  await env.pushSnapshot(
    env.snap({ five_hour: { utilization: 0, resets_at: null }, seven_day: { utilization: 100, resets_at: iso(end) } })
  );
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.alarms['cq-keepalive'].scheduledTime, end + 90 * 1000);
});

test('usage endpoint failing (DOM only) → does not guess, records why', async () => {
  const env = createEnv();
  await env.ready;
  await env.pushSnapshot(env.snap(null));
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.store.keepalive.lastCheck.result, 'no-usage-data');
});

// ─────────────── 整晚的流程 ───────────────

test('overnight: active session → alarm at end + 90s → alarm fires → sends → next alarm ~5h later', async () => {
  const env = createEnv();
  await env.ready;
  const end = T0 + 1 * H;
  await env.pushSnapshot(env.snap({ five_hour: { utilization: 40, resets_at: iso(end) }, seven_day: weekly(T0) }));
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.alarms['cq-keepalive'].scheduledTime, end + 90 * 1000);
  assert.equal(env.store.keepalive.lastCheck.result, 'session-active');

  // 分頁被凍結或沒開，只剩 alarm
  env.clock.now = end + 90 * 1000;
  env.chrome.alarms.onAlarm.fire({ name: 'cq-keepalive' });
  await env.settle();
  await env.settle();
  assert.equal(env.keepaliveItems().length, 1, 'alarm without a usable tab triggers (page re-checks)');

  const it = env.keepaliveItems()[0];
  const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: it.id });
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: it.id, token: claim.token, confidence: 'strong' });
  await env.send({ type: env.MSG.KEEPALIVE_BOUND, url: 'https://claude.ai/chat/abc' });
  await env.settle();
  assert.equal(env.store.keepalive.conversationUrl, 'https://claude.ai/chat/abc');
  assert.equal(env.alarms['cq-keepalive'].scheduledTime, env.clock.now + 5 * H + 90 * 1000);
});

test('overnight with an open tab: alarm asks the tab, idle → sends', async () => {
  const env = createEnv();
  await env.ready;
  const end = T0 + 1 * H;
  await env.pushSnapshot(env.snap({ five_hour: { utilization: 40, resets_at: iso(end) }, seven_day: weekly(T0) }));
  env.clock.now = end + 90 * 1000;
  env.setTabs([{ id: 7, url: 'https://claude.ai/chat/zzz', windowId: 1, active: false }]);
  const idle = env.snap({ five_hour: null, seven_day: weekly(env.clock.now) });
  env.setResponder((id, msg) => (msg.type === env.MSG.USAGE_REFRESH ? { snapshot: idle } : { ok: true }));
  env.chrome.alarms.onAlarm.fire({ name: 'cq-keepalive' });
  await env.settle();
  await env.settle();
  assert.equal(env.keepaliveItems().length, 1);
});

test('after sending, resets_at still null → no resend for 5 hours', async () => {
  const env = createEnv();
  await env.ready;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(T0) }));
  const it = env.keepaliveItems()[0];
  const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: it.id });
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: it.id, token: claim.token, confidence: 'strong' });
  env.clock.now += 30 * MIN;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(env.clock.now) }));
  assert.equal(env.keepaliveItems().length, 0);
  env.clock.now = T0 + 5 * H + 2 * MIN;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(env.clock.now) }));
  assert.equal(env.keepaliveItems().length, 1);
});

test('disabled → nothing happens', async () => {
  const env = createEnv({ autoReset: false });
  await env.ready;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(T0) }));
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.alarms['cq-keepalive'], undefined);
});

test('three failures pause; seeing an active session resumes', async () => {
  const env = createEnv();
  await env.ready;
  for (let n = 1; n <= 3; n++) {
    env.clock.now += 11 * MIN;
    await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(env.clock.now) }));
    const it = env.keepaliveItems()[0];
    assert.ok(it, `attempt ${n} enqueued`);
    await env.send({ type: env.MSG.RESTORE_GIVE_UP, id: it.id, token: null, reason: 'fill-failed' });
    await env.settle();
  }
  assert.equal(env.store.keepalive.failCount, 3);
  env.clock.now += 11 * MIN;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(env.clock.now) }));
  assert.equal(env.keepaliveItems().length, 0, 'paused');
  assert.equal(env.store.keepalive.lastCheck.result, 'paused');
  await env.pushSnapshot(env.snap({ five_hour: { utilization: 5, resets_at: iso(env.clock.now + H) }, seven_day: weekly(env.clock.now) }));
  assert.equal(env.store.keepalive.failCount, 0);
});

// ─────────────── 用設定頁的「模擬用量已滿」測試自動重設 ───────────────

test('simulate: session ends → sends; simulating again right after → sends again', async () => {
  const env = createEnv();
  await env.ready;
  const simulate = async (minutes) => {
    const s = env.ctx.CQ.settings.get();
    await env.chrome.storage.local.set({
      settings: { ...s, debugSimulate: true, debugSimulateMinutes: minutes, debugSimulateUntil: env.clock.now + minutes * MIN }
    });
    await env.settle();
  };
  const sim = () => env.ctx.CQ.usage.simulatedStatus(env.clock.now);
  const sendIt = async () => {
    const it = env.keepaliveItems()[0];
    const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: it.id });
    await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: it.id, token: claim.token, confidence: 'strong' });
    await env.settle();
  };

  // 第一次：模擬 2 分鐘 → 進行中，alarm 在結束後 90 秒
  await simulate(2);
  await env.pushSnapshot(sim());
  assert.equal(env.store.keepalive.lastCheck.result, 'session-active');
  assert.equal(env.alarms['cq-keepalive'].scheduledTime, env.clock.now + 2 * MIN + 90 * 1000);
  env.clock.now += 3 * MIN;
  await env.pushSnapshot(sim());
  assert.equal(env.keepaliveItems().length, 1, 'simulated session over → auto reset fires');
  await sendIt();

  // 送出後模擬仍顯示 0% → 不會一直重送
  env.clock.now += 1 * MIN;
  await env.pushSnapshot(sim());
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.store.keepalive.lastCheck.result, 'recently-sent');

  // 第二次：重新模擬，不用等 5 小時（冷卻 10 分鐘還是有效）
  env.clock.now += 10 * MIN;
  await simulate(2);
  await env.pushSnapshot(sim());
  assert.equal(env.store.keepalive.lastCheck.result, 'session-active');
  env.clock.now += 3 * MIN;
  await env.pushSnapshot(sim());
  assert.equal(env.keepaliveItems().length, 1, 'second simulated session over → fires again');
});

test('real API: a past resets_at from before the last send does not cancel the 5h guard', async () => {
  const env = createEnv();
  await env.ready;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(T0) }));
  const it = env.keepaliveItems()[0];
  const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: it.id });
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: it.id, token: claim.token, confidence: 'strong' });
  env.clock.now += 30 * MIN;
  // API 還停在上一個工作階段（比這次送出早結束）
  await env.pushSnapshot(env.snap({ five_hour: { utilization: 100, resets_at: iso(T0 - 10 * MIN) }, seven_day: weekly(env.clock.now) }));
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.store.keepalive.lastCheck.result, 'recently-sent');
});

// 實測 log（2026-11-20）：03:51 送出 → API 說 08:50 結束 → 08:50 歸零後 API 回 null，
// 原本要等到 08:51:38（lastSentAt + 5h）之後的下一次輪詢才送
test('session the last send started has ended per the API (lastKnownEnd) → sends without waiting for lastSentAt + 5h', async () => {
  const env = createEnv();
  await env.ready;
  env.clock.now = T0 + 1 * MIN + 38 * 1000; // 送出時間不在整 10 分鐘
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(env.clock.now) }));
  const it = env.keepaliveItems()[0];
  const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: it.id });
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: it.id, token: claim.token, confidence: 'strong' });
  const sentAt = env.store.keepalive.lastSentAt;

  // 工作階段進行中：API 給的結束時間對齊到 10 分鐘，比 lastSentAt + 5h 早
  const end = T0 + 5 * H;
  env.clock.now = sentAt + 2 * MIN;
  await env.pushSnapshot(env.snap({ five_hour: { utilization: 1, resets_at: iso(end) }, seven_day: weekly(env.clock.now) }));
  assert.equal(env.store.keepalive.lastKnownEnd, end);

  env.clock.now = end + 3 * 1000;
  assert.ok(env.clock.now < sentAt + 5 * H, 'still inside the old 5h estimate');
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(env.clock.now) }));
  assert.equal(env.keepaliveItems().length, 1, 'sends right after the known end');
  assert.equal(env.store.keepalive.lastCheck.result, 'triggered');
});

test('lastKnownEnd from before the last send does not cancel the 5h guard', async () => {
  const env = createEnv();
  await env.ready;
  // 先看過一個進行中的工作階段（結束時間 T0 + 1h）
  await env.pushSnapshot(env.snap({ five_hour: { utilization: 50, resets_at: iso(T0 + 1 * H) }, seven_day: weekly(T0) }));
  env.clock.now = T0 + 1 * H + 2 * MIN;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(env.clock.now) }));
  const it = env.keepaliveItems()[0];
  const claim = await env.send({ type: env.MSG.QUEUE_CLAIM, id: it.id });
  await env.send({ type: env.MSG.QUEUE_MARK_SENT, id: it.id, token: claim.token, confidence: 'strong' });
  // 送出後 API 一直回 null，lastKnownEnd 還是送出前的那個
  env.clock.now += 30 * MIN;
  await env.pushSnapshot(env.snap({ five_hour: null, seven_day: weekly(env.clock.now) }));
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.store.keepalive.lastCheck.result, 'recently-sent');
});

// ─────────────── 時段與每週用量門檻 ───────────────

/** 時間戳在這台電腦時區的 HH:MM（時段設定用本地時間，測試不依賴特定時區） */
const hm = (ms) => {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};
/** 時間戳所在那一分鐘的開頭 */
const minuteStart = (ms) => {
  const d = new Date(ms);
  d.setSeconds(0, 0);
  return d.getTime();
};
const idleApi = (now) => ({ five_hour: { utilization: 0, resets_at: null }, seven_day: weekly(now) });

test('window: idle outside the hours → does not send, alarm waits for the window to open', async () => {
  const win = { autoResetWindow: true, autoResetFrom: hm(T0 + 2 * H), autoResetTo: hm(T0 + 6 * H) };
  const env = createEnv({ settings: win });
  await env.ready;
  await env.pushSnapshot(env.snap(idleApi(T0)));
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.store.keepalive.lastCheck.result, 'outside-window');
  assert.equal(env.alarms['cq-keepalive'].scheduledTime, minuteStart(T0 + 2 * H));

  // 時段開始 → alarm 觸發 → 送出
  env.clock.now = minuteStart(T0 + 2 * H) + 1000;
  env.setTabs([{ id: 1, url: 'https://claude.ai/chat/x', active: true }]);
  env.setResponder(() => ({ snapshot: env.snap(idleApi(env.clock.now)) }));
  env.chrome.alarms.onAlarm.fire({ name: 'cq-keepalive' });
  await env.settle();
  await env.settle();
  assert.equal(env.keepaliveItems().length, 1);
});

test('window: idle inside the hours → sends as usual', async () => {
  const win = { autoResetWindow: true, autoResetFrom: hm(T0 - H), autoResetTo: hm(T0 + 3 * H) };
  const env = createEnv({ settings: win });
  await env.ready;
  await env.pushSnapshot(env.snap(idleApi(T0)));
  assert.equal(env.keepaliveItems().length, 1);
});

test('window crossing midnight is handled (end earlier than start)', () => {
  const env = createEnv();
  const W = env.ctx.CQ.session.windowState;
  const at = (h, m = 0) => new Date(2026, 10, 12, h, m, 0, 0).getTime();
  const night = { window: { from: '22:00', to: '06:00' } };
  assert.equal(W(night, at(23)).inside, true);
  assert.equal(W(night, at(3)).inside, true);
  assert.equal(W(night, at(6)).inside, false);
  assert.equal(W(night, at(12)).nextStart, at(22));
  const day = { window: { from: '06:00', to: '23:00' } };
  assert.equal(W(day, at(23, 30)).nextStart, new Date(2026, 10, 13, 6, 0, 0, 0).getTime());
  assert.equal(W(day, at(5, 59)).nextStart, at(6));
  assert.equal(W({ window: { from: '08:00', to: '08:00' } }, at(3)).inside, true, 'same start and end means always');
  assert.equal(W({ window: null }, at(3)).inside, true);
  assert.equal(W(null, at(3)).inside, true);
});

test('window: a session that ends outside the hours is followed up when the window opens, not at session end', async () => {
  const win = { autoResetWindow: true, autoResetFrom: hm(T0 + 4 * H), autoResetTo: hm(T0 + 10 * H) };
  const env = createEnv({ settings: win });
  await env.ready;
  await env.pushSnapshot(
    env.snap({ five_hour: { utilization: 40, resets_at: iso(T0 + H) }, seven_day: weekly(T0) })
  );
  assert.equal(env.store.keepalive.lastCheck.result, 'session-active');
  assert.equal(env.alarms['cq-keepalive'].scheduledTime, minuteStart(T0 + 4 * H));
});

test('window: no usage data and no open tab outside the hours → alarm does not open a tab', async () => {
  const win = { autoResetWindow: true, autoResetFrom: hm(T0 + 2 * H), autoResetTo: hm(T0 + 6 * H) };
  const env = createEnv({ settings: win });
  await env.ready;
  env.store.keepalive = { lastKnownEnd: T0 - H, lastSentAt: T0 - 6 * H, failCount: 0, lastAttemptAt: 0 };
  env.chrome.alarms.onAlarm.fire({ name: 'cq-keepalive' });
  await env.settle();
  await env.settle();
  assert.equal(env.keepaliveItems().length, 0);
  assert.deepEqual(env.calls.created, []);
  assert.equal(env.store.keepalive.lastCheck.result, 'outside-window');
  assert.equal(env.alarms['cq-keepalive'].scheduledTime, minuteStart(T0 + 2 * H), 'no minute-by-minute wakeups overnight');
});

test('weekly threshold: at or above the set percentage → pauses until the weekly reset', async () => {
  const env = createEnv({ settings: { autoResetWeeklyMax: 80 } });
  await env.ready;
  const end = T0 + 30 * H;
  await env.pushSnapshot(
    env.snap({ five_hour: { utilization: 0, resets_at: null }, seven_day: { utilization: 85, resets_at: iso(end) } })
  );
  assert.equal(env.keepaliveItems().length, 0);
  assert.equal(env.store.keepalive.lastCheck.result, 'weekly-threshold');
  assert.equal(env.alarms['cq-keepalive'].scheduledTime, end + 90 * 1000);
});

test('weekly threshold: below it → sends; 0 means no limit', async () => {
  const below = createEnv({ settings: { autoResetWeeklyMax: 80 } });
  await below.ready;
  await below.pushSnapshot(below.snap(idleApi(T0)));
  assert.equal(below.keepaliveItems().length, 1);

  const off = createEnv({ settings: { autoResetWeeklyMax: 0 } });
  await off.ready;
  await off.pushSnapshot(
    off.snap({ five_hour: { utilization: 0, resets_at: null }, seven_day: { utilization: 99, resets_at: iso(T0 + 30 * H) } })
  );
  assert.equal(off.keepaliveItems().length, 1);
});

test('changing the hours re-evaluates right away', async () => {
  const win = { autoResetWindow: true, autoResetFrom: hm(T0 + 2 * H), autoResetTo: hm(T0 + 6 * H) };
  const env = createEnv({ settings: win });
  await env.ready;
  await env.pushSnapshot(env.snap(idleApi(T0)));
  assert.equal(env.keepaliveItems().length, 0);
  await env.chrome.storage.local.set({ settings: { ...env.store.settings, autoResetWindow: false } });
  await env.settle();
  await env.settle();
  assert.equal(env.keepaliveItems().length, 1);
});
