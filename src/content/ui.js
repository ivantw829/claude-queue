/*
 * 頁面內 UI：提示（toast）、浮動確認列（bar）與右下角的用量小標（chip，選用）。
 * 放在 Shadow DOM 裡，樣式不會與 claude.ai 互相影響。
 */
(function (root) {
  const CQ = (root.CQ = root.CQ || {});

  const STYLE = `
    :host { all: initial; }
    .wrap { position: fixed; z-index: 2147483646; left: 50%; transform: translateX(-50%);
      bottom: 140px; display: flex; flex-direction: column; gap: 8px; align-items: center;
      font: 14px/1.45 system-ui, -apple-system, "PingFang TC", "Noto Sans TC", sans-serif;
      pointer-events: none; max-width: min(640px, calc(100vw - 32px)); }
    .toast, .bar { pointer-events: auto; box-shadow: 0 6px 24px rgba(0,0,0,.18);
      border-radius: 10px; padding: 10px 14px; color: #1f1e1d; background: #fffdf8;
      border: 1px solid #e6dfd3; }
    .toast { animation: in .18s ease-out; }
    .toast.warn { border-color: #e7b45a; background: #fff7e6; }
    .toast.error { border-color: #d9534f; background: #fdecea; }
    .toast.success { border-color: #6aa86a; background: #edf7ed; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; border-color: #d97757; }
    .bar .msg { flex: 1 1 260px; }
    .bar .sub { display: block; font-size: 12px; color: #6b6760; margin-top: 2px; }
    .bar .btns { display: flex; gap: 6px; flex-wrap: wrap; }
    button { font: inherit; font-size: 13px; padding: 5px 12px; border-radius: 7px; cursor: pointer;
      border: 1px solid #cfc8bc; background: #fff; color: #1f1e1d; }
    button:hover { filter: brightness(.96); }
    button.primary { background: #d97757; border-color: #c4643f; color: #fff; }
    button.danger { color: #b3261e; }
    .tag { font-size: 11px; font-weight: 600; color: #d97757; margin-right: 6px; }
    .chip { position: fixed; z-index: 2147483645; right: 12px; bottom: 10px; pointer-events: none;
      font: 11px/1.3 system-ui, -apple-system, "PingFang TC", "Noto Sans TC", sans-serif;
      font-variant-numeric: tabular-nums; padding: 3px 9px; border-radius: 999px; opacity: .88;
      color: #6b6760; background: #fffdf8; border: 1px solid #e6dfd3; white-space: nowrap; }
    .chip.full { color: #b3261e; border-color: #e3a19c; }
    .chip[hidden] { display: none; }
    @media (prefers-color-scheme: dark) {
      .toast, .bar { background: #2b2a27; color: #f1eee7; border-color: #4a4740; }
      .toast.warn { background: #3a3020; } .toast.error { background: #3d2322; }
      .toast.success { background: #22331f; }
      .bar .sub { color: #b4afa6; }
      .chip { background: #2b2a27; color: #b4afa6; border-color: #4a4740; }
      .chip.full { color: #ff8a80; border-color: #7a3b37; }
      button { background: #3a3833; color: #f1eee7; border-color: #57534b; }
      button.danger { color: #ff8a80; }
    }
    @keyframes in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  `;

  let host = null;
  let wrap = null;
  let barEl = null;
  let barResolve = null;
  let chipEl = null;

  function ensureHost() {
    if (host && host.isConnected) return;
    host = document.createElement('claude-queue-ui');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');
    chipEl = document.createElement('div');
    chipEl.className = 'chip';
    chipEl.hidden = true;
    chipEl.setAttribute('aria-hidden', 'true'); // 純顯示用，資訊在 popup 裡都有，不打擾螢幕閱讀器
    shadow.append(style, wrap, chipEl);
    document.documentElement.appendChild(host);
  }

  /**
   * @param {string} message
   * @param {{kind?: 'info'|'warn'|'error'|'success', duration?: number}} opts
   */
  function toast(message, opts = {}) {
    ensureHost();
    const el = document.createElement('div');
    el.className = `toast ${opts.kind || 'info'}`;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = 'Claude Queue';
    el.append(tag, document.createTextNode(message));
    wrap.appendChild(el);
    const duration = opts.duration ?? (opts.kind === 'error' ? 10000 : 6000);
    if (duration > 0) setTimeout(() => el.remove(), duration);
    return el;
  }

  /**
   * 顯示浮動確認列，回傳使用者點選的按鈕 id。
   * 同時只會有一個 bar；開新的會讓舊的以 'dismissed' 結束。
   * @param {{message: string, sub?: string, buttons: Array<{id, label, kind?: 'primary'|'danger'}>}} opts
   * @returns {Promise<string>}
   */
  function showBar(opts) {
    ensureHost();
    hideBar('dismissed');
    barEl = document.createElement('div');
    barEl.className = 'bar';
    const msg = document.createElement('div');
    msg.className = 'msg';
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = 'Claude Queue';
    const text = document.createElement('span');
    text.className = 'text';
    // 確認列出現時會唸一次；之後 updateBar 每秒更新的倒數不重複唸
    text.setAttribute('aria-live', 'off');
    text.textContent = opts.message;
    msg.append(tag, text);
    if (opts.sub) {
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = opts.sub;
      msg.appendChild(sub);
    }
    const btns = document.createElement('div');
    btns.className = 'btns';
    for (const b of opts.buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = b.label;
      btn.dataset.id = b.id;
      if (b.kind) btn.className = b.kind;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (b.keepOpen) {
          b.onClick && b.onClick(e);
          return;
        }
        hideBar(b.id);
      });
      btns.appendChild(btn);
    }
    barEl.append(msg, btns);
    wrap.appendChild(barEl);
    const primary = btns.querySelector('button.primary');
    if (primary) primary.focus({ preventScroll: true });
    return new Promise((resolve) => {
      barResolve = resolve;
    });
  }

  function updateBar(message) {
    if (!barEl) return;
    const text = barEl.querySelector('.text');
    if (text) text.textContent = message;
  }

  function hideBar(result = 'dismissed') {
    if (barEl) barEl.remove();
    barEl = null;
    if (barResolve) {
      const r = barResolve;
      barResolve = null;
      r(result);
    }
  }

  function isBarOpen() {
    return !!barEl;
  }

  /**
   * 右下角的用量小標。text 為空字串或 null 就隱藏。
   * 固定位置、不接收滑鼠事件，不會擋到 claude.ai 的任何按鈕，也不依賴它的 DOM 結構。
   */
  function setChip(text, { full = false } = {}) {
    if (!text && !host) return; // 沒開過就不為了隱藏而建立
    ensureHost();
    chipEl.hidden = !text;
    chipEl.textContent = text || '';
    chipEl.classList.toggle('full', !!full);
  }

  CQ.ui = { toast, showBar, updateBar, hideBar, isBarOpen, setChip };
})(globalThis);
