/*
 * 設定讀取與快取。各執行環境（SW / content / popup / options）各自持有一份快取，
 * 透過 chrome.storage.onChanged 保持同步。
 */
(function (root) {
  const CQ = (root.CQ = root.CQ || {});
  const KEY = CQ.STORAGE_KEYS.SETTINGS;

  const DEFAULTS = Object.freeze({
    autoSend: false, // 重置後自動送出（不需確認）
    autoReset: false, // 自動重設：工作階段歸零時送出一則訊息，讓下一個工作階段馬上開始倒數
    autoResetText: 'Hello World!', // 自動重設送出的文字（可在設定頁修改）
    autoResetModel: 'haiku', // 自動重設在專用對話使用的模型：none（不切換）/ haiku / sonnet / opus
    autoResetEffort: 'medium', // 自動重設的投入程度：none（不調整）/ low / medium / high / xhigh / max
    autoResetWindow: false, // 自動重設只在指定時段內送出
    autoResetFrom: '06:00', // 時段開始（電腦的本地時間，HH:MM）
    autoResetTo: '23:00', // 時段結束；比開始早表示跨過午夜
    autoResetWeeklyMax: 0, // 每週用量達到這個百分比就暫停自動重設（0＝不限制）
    notifications: true, // 桌面通知
    pollMinutes: 2, // 用量輪詢頻率（分鐘）
    restoreModel: true, // 排隊時記下模型，重置後送出前切回那個模型（新對話頁不切換）
    staleDays: 3, // 額度重置後超過這麼多天還沒送出的訊息，不再自動送出（0＝不限制）
    sentHistory: false, // 保留最近送出的訊息文字（預設不保留，送出後就從這台電腦刪除）
    notifySent: false, // 自動送出成功後發一則通知（預設只在失敗時通知）
    usageWarn: true, // 用量預警：用量超過門檻時通知一次
    usageWarnLevels: [80, 95], // 預警門檻（%），最多 3 個
    pageChip: false, // 在 claude.ai 頁面右下角顯示用量、重置倒數與佇列則數
    badgeMode: 'off', // 佇列是空的時候，工具列徽章顯示什麼：off / percent（工作階段用量）/ countdown（離重置多久）
    updateCheck: true, // 每天檢查一次 GitHub 上有沒有新版本（只有從 GitHub 安裝時才會檢查）
    debugLog: false, // 記錄 debug log
    debugSimulate: false, // 模擬「用量已滿」
    debugSimulateMinutes: 2, // 模擬多久後重置
    debugSimulateUntil: 0 // 模擬的重置時間戳
  });

  const RESET_MODELS = ['none', 'haiku', 'sonnet', 'opus'];
  const RESET_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
  const BADGE_MODES = ['off', 'percent', 'countdown'];

  let cache = { ...DEFAULTS };
  const listeners = new Set();

  /** 預警門檻：接受陣列或「80, 95」這樣的字串；只留 1–99 的整數，由小到大，最多 3 個 */
  function parseLevels(v) {
    const parts = Array.isArray(v) ? v : String(v == null ? '' : v).split(/[^0-9.]+/);
    const nums = parts.map((x) => Math.round(Number(x))).filter((n) => n >= 1 && n <= 99);
    return [...new Set(nums)].sort((a, b) => a - b).slice(0, 3);
  }

  function normalize(raw) {
    const s = { ...DEFAULTS, ...(raw || {}) };
    s.pollMinutes = Math.min(30, Math.max(1, Number(s.pollMinutes) || DEFAULTS.pollMinutes));
    s.debugSimulateMinutes = Math.min(600, Math.max(1, Number(s.debugSimulateMinutes) || 2));
    s.autoResetText = String(s.autoResetText || '').trim().slice(0, 200) || DEFAULTS.autoResetText;
    if (!RESET_MODELS.includes(s.autoResetModel)) s.autoResetModel = DEFAULTS.autoResetModel;
    if (!RESET_EFFORTS.includes(s.autoResetEffort)) s.autoResetEffort = DEFAULTS.autoResetEffort;
    if (!BADGE_MODES.includes(s.badgeMode)) s.badgeMode = DEFAULTS.badgeMode;
    const hm = (v, d) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
      if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return d;
      return m[1].padStart(2, '0') + ':' + m[2];
    };
    s.autoResetWindow = !!s.autoResetWindow;
    s.autoResetFrom = hm(s.autoResetFrom, DEFAULTS.autoResetFrom);
    s.autoResetTo = hm(s.autoResetTo, DEFAULTS.autoResetTo);
    s.autoResetWeeklyMax = Math.min(99, Math.max(0, Math.round(Number(s.autoResetWeeklyMax)) || 0));
    const stale = Number(s.staleDays);
    s.staleDays = Number.isFinite(stale) ? Math.min(30, Math.max(0, Math.round(stale))) : DEFAULTS.staleDays;
    s.sentHistory = !!s.sentHistory;
    s.pageChip = !!s.pageChip;
    s.restoreModel = !!s.restoreModel;
    s.usageWarn = !!s.usageWarn;
    s.usageWarnLevels = parseLevels(s.usageWarnLevels);
    return s;
  }

  async function load() {
    const data = await chrome.storage.local.get(KEY);
    cache = normalize(data[KEY]);
    return cache;
  }

  function get() {
    return cache;
  }

  async function update(patch) {
    const current = await load();
    const next = normalize({ ...current, ...patch });
    await chrome.storage.local.set({ [KEY]: next });
    cache = next;
    return next;
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[KEY]) return;
      cache = normalize(changes[KEY].newValue);
      listeners.forEach((fn) => {
        try {
          fn(cache);
        } catch (_) {}
      });
    });
  } catch (_) {}

  const ready = load().catch(() => cache);

  CQ.settings = { DEFAULTS, RESET_MODELS, RESET_EFFORTS, BADGE_MODES, normalize, load, get, update, onChange, ready };
})(globalThis);
