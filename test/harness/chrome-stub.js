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
  // demo=1：商店截圖用。文字跟說明網站首屏、OG 圖的範例訊息一致
  const DEMO_TEXT = {
    zh_TW: ['請幫我把這份規格書整理成 TypeScript 介面，並列出錯誤處理邊界條件。', '接著幫我替這些介面寫單元測試，先列出要涵蓋的案例。'],
    zh_CN: ['请帮我把这份规格书整理成 TypeScript 接口，并列出错误处理边界条件。', '接着帮我为这些接口写单元测试，先列出要覆盖的用例。'],
    en: ['Turn this spec into TypeScript interfaces and list the error-handling edge cases.', 'Then write unit tests for those interfaces. Start by listing the cases to cover.'],
    ja: ['この仕様書を TypeScript のインターフェースにまとめて、エラー処理の境界条件を挙げてください。', '続けて、このインターフェースの単体テストを書いてください。まず対象のケースを挙げてください。']
  };
  const demoText = DEMO_TEXT[window.__lang] || DEMO_TEXT.zh_TW;
  // 對話名稱：跟說明網站首屏的示意圖一致
  const demoTitle = { zh_TW: '重構 API 架構討論', zh_CN: '重构 API 架构讨论', en: 'API refactor discussion', ja: 'API 設計の見直し' }[window.__lang] || '重構 API 架構討論';
  const demoQueue = [
    item('d1', {
      title: demoTitle,
      text: demoText[0],
      url: 'https://claude.ai/chat/3f2a9c1e-7b4d-4e8a-9c21-5d6f0a1b2c3d',
      createdAt: now - 24 * MIN,
      resetAt: now + 24 * MIN,
      model: 'sonnet',
      attachments: [{ fileId: 'f', name: 'spec-v2.pdf', type: 'application/pdf', size: 2400000 }]
    }),
    item('d2', {
      title: demoTitle,
      text: demoText[1],
      url: 'https://claude.ai/chat/3f2a9c1e-7b4d-4e8a-9c21-5d6f0a1b2c3d',
      createdAt: now - 21 * MIN,
      resetAt: now + 24 * MIN,
      model: 'sonnet'
    })
  ];
  const store = {
    settings: window.__demo ? { notifications: true, pollMinutes: 2 } : { autoSend: true, autoReset: true, notifications: true, pollMinutes: 2 },
    usage: {
      source: 'api',
      full: true,
      fullReasons: ['session'],
      resetAt: now + (window.__demo ? 24 : 95) * MIN,
      estimated: false,
      fetchedAt: now - MIN,
      plan: { kind: 'max', tier: '5x' },
      session: { pct: 100, resetsAt: now + (window.__demo ? 24 : 95) * MIN },
      weekly: { pct: 41, resetsAt: now + 4 * 24 * 60 * MIN }
    },
    // 用量統計範例（商店截圖 demo=1 不放，維持原本畫面）
    usageStats: window.__demo
      ? []
      : [
          { end: now - 2 * 24 * 60 * MIN, peak: 100, hitAt: now - 2 * 24 * 60 * MIN - 50 * MIN },
          { end: now - 26 * 60 * MIN, peak: 58, hitAt: null },
          { end: now - 205 * MIN, due: now - 60 * MIN, early: true, peak: 100, hitAt: now - 215 * MIN },
          { end: now + 95 * MIN, peak: 100, hitAt: now - 20 * MIN }
        ],
    usageWeekly: window.__demo
      ? []
      : [
          { end: now - 17 * 24 * 60 * MIN, peak: 72, hitAt: null, lastPct: 72, lastAt: now - 17 * 24 * 60 * MIN - 10 * MIN },
          { end: now - 10 * 24 * 60 * MIN, peak: 100, hitAt: now - 11 * 24 * 60 * MIN, lastPct: 100, lastAt: now - 10 * 24 * 60 * MIN - 9 * MIN },
          { end: now - 3 * 24 * 60 * MIN, peak: 88, hitAt: null, lastPct: 88, lastAt: now - 3 * 24 * 60 * MIN - 10 * MIN },
          { end: now + 4 * 24 * 60 * MIN, peak: 78, hitAt: null, lastPct: 41, lastAt: now - MIN, resets: [78], seg: 41 }
        ],
    keepalive: { lastSentAt: now - 205 * MIN, lastKnownEnd: now + 95 * MIN, failCount: 0, lastResult: { at: now - 205 * MIN, result: 'sent' }, lastCheck: { at: now - MIN, why: 'snapshot', result: 'session-active', endAt: now + 95 * MIN } },
    queue: window.__empty
      ? []
      : window.__demo
      ? demoQueue
      : [
          item('a1', { title: 'API refactor / 重構 API 架構討論' }),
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
      getManifest: () => ({ version: window.__version || '0.0.0-preview' }),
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
