/*
 * preview.html 用的 chrome API 替身：記憶體中的 storage（含 onChanged）、i18n、alarms，
 * 以及一份有各種狀態的示範佇列。訊息不會真的送到 service worker，只記在 window.__sent。
 */
(function () {
  const now = Date.now();
  const MIN = 60000;
  const item = (id, over) => ({
    id,
    text: 'Sample queued message ' + id + '\nsecond line',
    url: 'https://claude.ai/chat/' + id + id + id + id,
    createdAt: now - 30 * MIN,
    resetAt: now + 95 * MIN,
    resetEstimated: false,
    reasons: ['session'],
    draft: false,
    newChatGroup: null,
    attachments: [],
    status: 'waiting',
    attempts: 0,
    lastError: null,
    claim: null,
    ...over
  });
  const store = {
    settings: { autoSend: true, autoReset: true, notifications: true, pollMinutes: 2 },
    usage: {
      source: 'api',
      full: true,
      fullReasons: ['session'],
      resetAt: now + 95 * MIN,
      estimated: false,
      fetchedAt: now - MIN,
      plan: { kind: 'max', tier: '5x' },
      session: { pct: 100, resetsAt: now + 95 * MIN },
      weekly: { pct: 41, resetsAt: now + 4 * 24 * 60 * MIN }
    },
    keepalive: { lastSentAt: now - 205 * MIN, lastKnownEnd: now + 95 * MIN, failCount: 0, lastCheck: { at: now - MIN, why: 'snapshot', result: 'session-active', endAt: now + 95 * MIN } },
    queue: window.__empty
      ? []
      : [
          item('a1', {}),
          item('b2', { attachments: [{ fileId: 'f', name: 'report-final.pdf', type: 'application/pdf', size: 2400000 }] }),
          item('c3', { url: 'https://claude.ai/new', newChatGroup: 'g' }),
          item('d4', { url: 'https://claude.ai/new', newChatGroup: 'g' }),
          item('e5', { status: 'ready', draft: true }),
          item('f6', { status: 'failed', lastError: 'fill-failed' }),
          item('g7', { status: 'failed', lastError: 'uncertain' })
        ]
  };
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const changed = [];
  function emit(changes) {
    for (const fn of changed) fn(changes, 'local');
  }
  window.__sent = [];
  window.__store = store;

  window.chrome = {
    runtime: {
      id: 'preview',
      getManifest: () => ({ version: '0.0.0-preview' }),
      getURL: (p) => '/' + p,
      openOptionsPage: () => window.__sent.push({ type: 'openOptionsPage' }),
      sendMessage: async (msg) => {
        window.__sent.push(msg);
        return { ok: true, count: 0, skipped: 0 };
      },
      onMessage: { addListener() {} }
    },
    i18n: { getMessage: (k) => (window.__msgs[k] ? window.__msgs[k].message : '') },
    storage: {
      local: {
        async get(keys) {
          if (keys == null) return clone(store);
          const out = {};
          for (const k of [].concat(keys)) if (k in store) out[k] = clone(store[k]);
          return out;
        },
        async set(obj) {
          const changes = {};
          for (const [k, v] of Object.entries(obj)) {
            changes[k] = { oldValue: clone(store[k]), newValue: clone(v) };
            store[k] = clone(v);
          }
          emit(changes);
        },
        async remove(keys) {
          for (const k of [].concat(keys)) delete store[k];
        }
      },
      onChanged: { addListener: (fn) => changed.push(fn) }
    },
    alarms: { get: async () => undefined },
    tabs: {
      query: async () => [{ id: 1, url: 'https://claude.ai/chat/preview' }],
      sendMessage: async (id, msg) => {
        window.__sent.push(msg);
        return { ok: true, resetAt: msg.at };
      }
    },
    management: { getSelf: async () => ({ installType: 'development' }) }
  };
})();
