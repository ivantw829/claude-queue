/*
 * 背景程式共用：常數、mutex、記錄、佇列存取與徽章。
 * 所有佇列異動都要包在 locked() 裡，用 saveQueue() 寫入。
 *
 * 由 service-worker.js 用 importScripts 載入。頂層宣告在各檔之間共用（classic script 同一個全域範圍）。
 */

const { STORAGE_KEYS: K, STATUS, ALARMS, TIMING, LIMITS, MSG } = CQ;
const { FAIL_REASON_KEYS } = CQ;
const t = CQ.t;
const log = CQ.logger.createLogger('sw');
const NOTIFY_READY = 'cq-ready';
const NOTIFY_FAILED = 'cq-check-failed';
const NOTIFY_AUTO_FAILED_PREFIX = 'cq-auto-failed:';
const NOTIFY_KEEPALIVE_FAILED = 'cq-keepalive-failed';
const NOTIFY_UPDATE = 'cq-update';
const NOTIFY_USAGE_WARN_PREFIX = 'cq-usage-warn:';
const NOTIFY_SENT = 'cq-sent';
// 這段時間內連續自動送出的訊息合併成同一則通知（「已自動送出 3 則」）
const SENT_NOTICE_WINDOW_MS = 10 * 60 * 1000;
const NEW_CHAT_URL = 'https://claude.ai/new';
// 自動重設連續失敗幾次後暫停（直到看到工作階段重新開始，或重新開啟設定）
const KEEPALIVE_MAX_FAILS = 3;
// 自動重設項目一直沒被分頁領取的時間上限（逾時就移除，下次再試）
const KEEPALIVE_STALE_MS = 15 * 60 * 1000;
const CLAUDE_MATCH = 'https://claude.ai/*';
// 已交給某個分頁還原、但還沒取得 claim（例如倒數中）的項目，在這段時間內不會再被自動開啟
const RESTORING_TTL_MS = 3 * 60 * 1000;
// 分頁一直沒來領取還原工作時，重新開啟的次數（再不行就標失敗並通知）
const MAX_PICKUP_RETRIES = 1;
// 新對話群組：第一則送出後等待網址回報的時間上限，逾時就標失敗（不冒險送到別的新對話）
const AWAIT_REBIND_TTL_MS = 2 * 60 * 1000;

// 這些失敗原因代表「可能其實已經送出」。批次重試會略過它們，避免一次重複送出好幾則；
// 使用者仍然可以逐則按「立即嘗試」（還原流程會先檢查對話裡有沒有同一則訊息）。
const UNCERTAIN_ERRORS = ['uncertain', 'tab-closed-during-send', 'send-interrupted', 'not-detected'];

const QUEUE_MODELS = ['haiku', 'sonnet', 'opus'];

// ─────────────────────────── mutex ───────────────────────────

let chain = Promise.resolve();
function locked(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

// ─────────────────────────── logs ───────────────────────────

let logBuffer = [];
let logFlushTimer = null;
CQ.logger.setSink((entry) => {
  logBuffer.push(entry);
  if (!logFlushTimer) logFlushTimer = setTimeout(flushLogs, 500);
});
function flushLogs() {
  logFlushTimer = null;
  const batch = logBuffer;
  logBuffer = [];
  if (!batch.length) return;
  locked(async () => {
    const data = await chrome.storage.local.get(K.LOGS);
    const logs = (data[K.LOGS] || []).concat(batch).slice(-LIMITS.MAX_LOGS);
    await chrome.storage.local.set({ [K.LOGS]: logs });
  });
}

// ─────────────────────────── storage helpers ───────────────────────────

async function getQueue() {
  return (await chrome.storage.local.get(K.QUEUE))[K.QUEUE] || [];
}

/** 顯示與送出的順序：使用者調整過順序的項目有 order，其餘照排入時間（新排入的一律在最後） */
function sortKey(item) {
  return typeof item.order === 'number' ? item.order : item.createdAt;
}

async function saveQueue(queue) {
  queue.sort((a, b) => sortKey(a) - sortKey(b) || a.createdAt - b.createdAt);
  await chrome.storage.local.set({ [K.QUEUE]: queue });
  updateBadge(queue);
  await gcFiles(queue);
  return queue;
}

/** 新的佇列項目。所有欄位的預設值都在這裡，呼叫端只寫不同的部分 */
function newQueueItem(fields) {
  const now = Date.now();
  return {
    id: CQ.text.uuid(),
    text: '',
    url: NEW_CHAT_URL,
    // 對話名稱，只給 popup 顯示；新對話或讀不到時是 null
    title: null,
    createdAt: now,
    resetAt: now,
    resetEstimated: false,
    reasons: [],
    // 草稿：不會被自動送出（自動送出時從輸入框救下來的文字、匯入或重新排入的訊息）
    draft: false,
    // 新對話群組：同一次在新對話頁排的多則，之後要依序送進同一個新對話
    newChatGroup: null,
    attachments: [],
    // 排隊當下選的模型；還原時在原對話切回去
    model: null,
    status: STATUS.READY,
    attempts: 0,
    lastError: null,
    claim: null,
    ...fields
  };
}

/** 只接受 claude.ai 的網址，其他一律當成新對話 */
function claudeUrlOr(url, fallback = NEW_CHAT_URL) {
  return typeof url === 'string' && /^https:\/\/claude\.ai\//.test(url) ? url : fallback;
}

function cleanTitle(title, url) {
  return typeof title === 'string' && title.trim() && !CQ.text.isNewChatUrl(url) ? title.trim().slice(0, 120) : null;
}

function knownModel(model) {
  return QUEUE_MODELS.includes(model) ? model : null;
}

/**
 * 刪除已不在佇列中的項目的附件（送出、刪除、取消、失敗移除都會經過 saveQueue，在這裡集中處理）。
 * 檔案清理失敗不影響佇列本身。
 */
async function gcFiles(queue) {
  try {
    const n = await CQ.fileStore.gc(queue.map((i) => i.id));
    if (n) log.info('attachments removed', { count: n });
  } catch (e) {
    log.warn('attachment gc failed', { error: e.message });
  }
}

async function getVal(key, fallback) {
  const v = (await chrome.storage.local.get(key))[key];
  return v === undefined ? fallback : v;
}

async function addSentId(id) {
  const ids = await getVal(K.SENT_IDS, []);
  if (!ids.includes(id)) ids.push(id);
  await chrome.storage.local.set({ [K.SENT_IDS]: ids.slice(-LIMITS.MAX_SENT_IDS) });
}

// ─────────────────────────── badge ───────────────────────────

let badgeSeq = 0;
function setBadge(text, color) {
  Promise.resolve(chrome.action.setBadgeText({ text })).catch(() => {});
  Promise.resolve(chrome.action.setBadgeBackgroundColor({ color })).catch(() => {});
}

function updateBadge(queue) {
  // 自動重設的項目是內部工作，不算在徽章數字裡
  const active = queue.filter((i) => i.status !== STATUS.SENT && !i.keepalive);
  const seq = ++badgeSeq;
  if (active.length) {
    let color = '#d97757';
    if (active.some((i) => i.status === STATUS.FAILED)) color = '#c0392b';
    else if (active.some((i) => i.status === STATUS.READY)) color = '#2e8b57';
    setBadge(String(active.length), color);
    chrome.alarms.clear(ALARMS.BADGE).catch(() => {});
    return;
  }
  idleBadge(seq).catch((e) => log.warn('badge update failed', { error: e.message }));
}

/**
 * 佇列是空的：依設定顯示工作階段用量或離重置的時間（預設不顯示）。
 * 倒數模式靠每分鐘一次的 alarm 更新；其他情況不建立 alarm，不會平白喚醒 SW。
 * seq：讀設定與用量是非同步的，期間佇列又變動的話就放棄這次（以較新的為準）。
 */
async function idleBadge(seq) {
  const settings = await CQ.settings.load();
  const info = CQ.session.badgeInfo(await getVal(K.USAGE, null), settings.badgeMode);
  if (seq !== badgeSeq) return;
  setBadge(info.text, info.full ? '#c0392b' : '#6b6760');
  if (settings.badgeMode === 'countdown' && info.text) {
    if (!(await chrome.alarms.get(ALARMS.BADGE))) {
      await chrome.alarms.create(ALARMS.BADGE, { delayInMinutes: 1, periodInMinutes: 1 });
    }
  } else {
    await chrome.alarms.clear(ALARMS.BADGE);
  }
}

async function refreshBadge() {
  updateBadge(await getQueue());
}
