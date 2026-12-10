/*
 * 版本號比較與相關網址。SW、popup、options 共用。
 *
 * 新版本檢查只讀取 GitHub main 分支上的 manifest.json（不帶參數、不送出任何資料）。
 * 所以「push 到 main 並提高 manifest 版本號」就等於對所有從 GitHub 安裝的使用者發布更新通知。
 */
(function (root) {
  const CQ = (root.CQ = root.CQ || {});

  const GUIDE_BASE = 'https://ivantw829.github.io/claude-queue/';

  /** 教學網頁有各語言版本，網址放在 _locales 的 guideUrl；讀不到或不是教學網站時用繁中版 */
  function localizedGuideUrl() {
    try {
      const u = root.chrome && chrome.i18n && chrome.i18n.getMessage('guideUrl');
      if (u && u.startsWith(GUIDE_BASE)) return u;
    } catch (_) {}
    return GUIDE_BASE;
  }

  const GUIDE_URL = localizedGuideUrl();

  /** Chrome 的版本號格式：1–4 段、以點分隔的整數 */
  function parse(v) {
    if (typeof v !== 'string') return null;
    const s = v.trim();
    if (!/^\d+(\.\d+){0,3}$/.test(s)) return null;
    return s.split('.').map(Number);
  }

  function isValid(v) {
    return parse(v) !== null;
  }

  /** a > b → 1，a < b → -1，相同或無法比較 → 0（"0.10.0" 比 "0.9.0" 新） */
  function compare(a, b) {
    const x = parse(a);
    const y = parse(b);
    if (!x || !y) return 0;
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  /** 各語言說明網站的更新紀錄頁 */
  const CHANGES_URL = GUIDE_URL + 'changelog/';

  /** 更新紀錄頁上某一版的位置（每一版都有 #v<版本號> 錨點）；版本號不合法時給整頁 */
  function changesUrl(version) {
    return isValid(version) ? CHANGES_URL + '#v' + version.trim() : CHANGES_URL;
  }

  CQ.version = Object.freeze({
    parse,
    isValid,
    compare,
    GUIDE_URL,
    UPDATE_GUIDE_URL: GUIDE_URL + '#install', // 說明頁「安裝與更新」區塊（每個語言版本都有這個錨點）
    MANIFEST_URL: 'https://raw.githubusercontent.com/ivantw829/claude-queue/main/manifest.json',
    CHANGES_URL,
    changesUrl,
    CHECK_INTERVAL_MS: 24 * 60 * 60 * 1000
  });
})(globalThis);
