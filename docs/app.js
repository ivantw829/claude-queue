(() => {
  'use strict';

  // 0. Language: page language, switcher and "also available in" banner
  // 瀏覽器封鎖網站資料時，存取 localStorage 會直接丟錯，頁面其他功能要照常運作
  const store = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {}
    },
  };
  const LANG_KEY = 'claude-queue-docs-lang';
  const LANG_BANNER_KEY = 'claude-queue-docs-lang-banner-dismissed';
  const htmlLang = (document.documentElement.lang || '').toLowerCase();
  const LANG = htmlLang.startsWith('ja')
    ? 'ja'
    : htmlLang.startsWith('en')
      ? 'en'
      : /hans|cn/.test(htmlLang)
        ? 'zh-CN'
        : 'zh-TW';

  const STR = {
    'zh-TW': {
      toLight: '切換至淺色模式',
      toDark: '切換至深色模式',
      copied: '已複製 ✓',
      banner: '這份教學也有繁體中文版。',
      bannerGo: '切換到繁體中文',
      bannerClose: '關閉',
      queueCount: ['0 則訊息', '1 則訊息'],
    },
    'zh-CN': {
      toLight: '切换到浅色模式',
      toDark: '切换到深色模式',
      copied: '已复制 ✓',
      banner: '这份教程也有简体中文版。',
      bannerGo: '切换到简体中文',
      bannerClose: '关闭',
      queueCount: ['0 条消息', '1 条消息'],
    },
    en: {
      toLight: 'Switch to light mode',
      toDark: 'Switch to dark mode',
      copied: 'Copied ✓',
      banner: 'This guide is also available in English.',
      bannerGo: 'Read in English',
      bannerClose: 'Close',
      queueCount: ['0 messages', '1 message'],
    },
    ja: {
      toLight: 'ライトモードに切り替え',
      toDark: 'ダークモードに切り替え',
      copied: 'コピーしました ✓',
      banner: 'このガイドには日本語版もあります。',
      bannerGo: '日本語で読む',
      bannerClose: '閉じる',
      queueCount: ['0 件', '1 件'],
    },
  };
  const T = STR[LANG];

  const langSelect = document.getElementById('lang-select');
  if (langSelect) {
    langSelect.addEventListener('change', () => {
      store.set(LANG_KEY, langSelect.selectedOptions[0].dataset.lang);
      window.location.href = langSelect.value + window.location.hash;
    });
  }

  // 瀏覽器語言和這一頁不同、且使用者還沒選過語言時，提示有對應語言的版本（不自動轉址）
  function preferredLang() {
    for (const l of navigator.languages || [navigator.language || '']) {
      const x = String(l).toLowerCase();
      if (x.startsWith('zh')) return /tw|hk|mo|hant/.test(x) ? 'zh-TW' : 'zh-CN';
      if (x.startsWith('ja')) return 'ja';
      if (x.startsWith('en')) return 'en';
    }
    return 'en';
  }
  (function langBanner() {
    if (!langSelect) return;
    const chosen = store.get(LANG_KEY);
    const dismissed = store.get(LANG_BANNER_KEY);
    const want = preferredLang();
    if (chosen || dismissed === want || want === LANG) return;
    const opt = Array.from(langSelect.options).find((o) => o.dataset.lang === want);
    if (!opt) return;
    const s = STR[want];
    const bar = document.createElement('div');
    bar.className = 'lang-banner';
    bar.lang = opt.lang;
    const text = document.createElement('span');
    text.textContent = s.banner;
    const go = document.createElement('a');
    go.href = opt.value;
    go.textContent = s.bannerGo;
    go.addEventListener('click', (e) => {
      e.preventDefault();
      store.set(LANG_KEY, want);
      window.location.href = opt.value + window.location.hash;
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'lang-banner-close';
    close.setAttribute('aria-label', s.bannerClose);
    close.textContent = '×';
    close.addEventListener('click', () => {
      store.set(LANG_BANNER_KEY, want);
      bar.remove();
    });
    bar.append(text, go, close);
    // 固定在畫面下方，不把內容往下推。放在跳至主要內容的連結後面，鍵盤很快就能走到
    const skip = document.querySelector('.skip-link');
    if (skip) skip.after(bar);
    else document.body.prepend(bar);
  })();

  // 1. Theme Toggle (Light / Dark with system preference fallback)
  const root = document.documentElement;
  const themeBtn = document.getElementById('theme-toggle');
  const THEME_KEY = 'claude-queue-docs-theme';

  function getPreferredTheme() {
    const saved = store.get(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (themeBtn) {
      const label = theme === 'dark' ? T.toLight : T.toDark;
      themeBtn.setAttribute('aria-label', label);
      themeBtn.title = label;
    }
  }

  applyTheme(getPreferredTheme());

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      store.set(THEME_KEY, next);
      applyTheme(next);
    });
  }

  // 2. Mobile Navigation Menu
  const menuBtn = document.getElementById('mobile-menu-btn');
  const navLinks = document.getElementById('nav-links');
  if (menuBtn && navLinks) {
    const setMenu = (open) => {
      navLinks.classList.toggle('open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
    };
    menuBtn.addEventListener('click', () => setMenu(!navLinks.classList.contains('open')));
    navLinks.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => setMenu(false));
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !navLinks.classList.contains('open')) return;
      setMenu(false);
      menuBtn.focus();
    });
  }

  // 3. Interactive Hero Simulator (Queued -> Reset Ready -> Sent)
  const simBtns = document.querySelectorAll('[data-sim-state]');
  const simStatusPill = document.getElementById('sim-status-pill');
  const simSessionPct = document.getElementById('sim-session-pct');
  const simSessionBar = document.getElementById('sim-session-bar');
  const simSessionSub = document.getElementById('sim-session-sub');
  const simQueueItem = document.getElementById('sim-queue-item');
  const simBadge = document.getElementById('sim-badge');
  const simActionBtn = document.getElementById('sim-action-btn');
  const simToastText = document.getElementById('sim-toast-text');
  const simTbBadge = document.getElementById('sim-tb-badge');
  const simQueueCount = document.getElementById('sim-queue-count');

  const SIM_TEXT = {
    'zh-TW': {
      full: ['已達上限', '預計 18:30 重置（剩餘 24 分鐘）', '等待重置', '立即嘗試', '<strong>已排入佇列：</strong>確認存檔成功，將於 18:30 重置後通知你。'],
      ready: ['額度已恢復', '5 小時工作階段已重置，可開始送出', '可送出', '開啟原對話並填回', '<strong>桌面通知：</strong>Claude 額度已重置！點擊自動填回文字與附件。'],
      sent: ['運作正常', '新工作階段倒數中（4 小時 59 分後重置）', '已送出', '重新示範', '<strong>送出完成：</strong>已確認訊息出現在對話中，並清除本機暫存附件。'],
    },
    'zh-CN': {
      full: ['已达上限', '预计 18:30 重置（剩余 24 分钟）', '等待重置', '立即尝试', '<strong>已排入队列：</strong>确认保存成功，将在 18:30 重置后通知你。'],
      ready: ['额度已恢复', '5 小时会话已重置，可以开始发送', '可发送', '打开原对话并填回', '<strong>桌面通知：</strong>Claude 额度已重置！点击自动填回文字与附件。'],
      sent: ['运行正常', '新会话倒计时中（4 小时 59 分后重置）', '已发送', '重新演示', '<strong>发送完成：</strong>已确认消息出现在对话中，并清除本地暂存附件。'],
    },
    en: {
      full: ['Limit reached', 'Resets at 18:30 (24 min left)', 'Waiting', 'Try now', '<strong>Queued:</strong> saved successfully. You\'ll be notified after the 18:30 reset.'],
      ready: ['Usage restored', 'The 5-hour session has reset; ready to send', 'Ready', 'Open chat & restore', '<strong>Desktop notification:</strong> Claude usage has reset! Click to restore the text and attachments.'],
      sent: ['All good', 'New session counting down (resets in 4h 59m)', 'Sent', 'Replay demo', '<strong>Sent:</strong> the message appeared in the conversation and the local attachment copy was deleted.'],
    },
    ja: {
      full: ['上限に到達', '18:30 にリセット予定（残り 24 分）', 'リセット待ち', '今すぐ試す', '<strong>キューに追加：</strong>保存を確認しました。18:30 のリセット後にお知らせします。'],
      ready: ['利用可能', '5 時間セッションがリセットされ、送信できます', '送信可能', '元の会話を開いて復元', '<strong>デスクトップ通知：</strong>Claude の使用量がリセットされました！クリックでテキストと添付ファイルを復元。'],
      sent: ['正常に動作中', '新しいセッションのカウントダウン中（4 時間 59 分後にリセット）', '送信済み', 'もう一度デモ', '<strong>送信完了：</strong>会話にメッセージが表示されたことを確認し、ローカルの一時添付ファイルを削除しました。'],
    },
  }[LANG];
  const SIM_STYLE = {
    full: { pillClass: 'sim-status-pill full', pct: '100%', barWidth: '100%', barClass: 'sim-fill full', itemReady: false, badgeClass: 'sim-badge waiting', tbClass: 'tb-badge waiting' },
    ready: { pillClass: 'sim-status-pill ready', pct: '0%', barWidth: '4%', barClass: 'sim-fill ok', itemReady: true, badgeClass: 'sim-badge ready', tbClass: 'tb-badge ready' },
    sent: { pillClass: 'sim-status-pill ready', pct: '8%', barWidth: '8%', barClass: 'sim-fill accent', itemReady: false, badgeClass: 'sim-badge sent', tbClass: 'tb-badge none' },
  };
  const SIM_STATES = {};
  for (const [key, st] of Object.entries(SIM_STYLE)) {
    const [pillText, sub, badgeText, actionText, toast] = SIM_TEXT[key];
    SIM_STATES[key] = { ...st, pillText, sub, badgeText, actionText, toast };
  }

  function setSimState(stateKey) {
    const s = SIM_STATES[stateKey];
    if (!s) return;
    simBtns.forEach((b) => {
      const on = b.dataset.simState === stateKey;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if (simStatusPill) {
      simStatusPill.textContent = s.pillText;
      simStatusPill.className = s.pillClass;
    }
    if (simSessionPct) simSessionPct.textContent = s.pct;
    if (simSessionBar) {
      simSessionBar.style.width = s.barWidth;
      simSessionBar.className = s.barClass;
    }
    if (simSessionSub) simSessionSub.textContent = s.sub;
    if (simQueueItem) simQueueItem.classList.toggle('is-ready', s.itemReady);
    if (simBadge) {
      simBadge.textContent = s.badgeText;
      simBadge.className = s.badgeClass;
    }
    if (simActionBtn) {
      simActionBtn.textContent = s.actionText;
      simActionBtn.dataset.nextState =
        stateKey === 'full' ? 'ready' : stateKey === 'ready' ? 'sent' : 'full';
    }
    if (simToastText) simToastText.innerHTML = s.toast;
    // 工具列圖示上的數字：等待中橘色、可送出綠色、送完就消失
    if (simTbBadge) simTbBadge.className = s.tbClass;
    if (simQueueCount) simQueueCount.textContent = T.queueCount[stateKey === 'sent' ? 0 : 1];
  }

  simBtns.forEach((btn) => {
    btn.addEventListener('click', () => setSimState(btn.dataset.simState));
  });

  if (simActionBtn) {
    simActionBtn.addEventListener('click', () => {
      setSimState(simActionBtn.dataset.nextState || 'ready');
    });
  }

  // 4. Highlight the nav link of the section in view
  const spyLinks = new Map();
  if (navLinks) {
    navLinks.querySelectorAll('a[href^="#"]').forEach((link) => {
      const target = document.getElementById(link.getAttribute('href').slice(1));
      if (target) spyLinks.set(target, link);
    });
  }
  if (spyLinks.size && 'IntersectionObserver' in window) {
    const spy = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          spyLinks.forEach((link) => link.classList.remove('active'));
          spyLinks.get(entry.target).classList.add('active');
        });
      },
      // 區段碰到畫面上方三分之一時才算「目前區段」
      { rootMargin: '-30% 0px -65% 0px' }
    );
    spyLinks.forEach((_, target) => spy.observe(target));
  }

  // 5. Copy-to-Clipboard Buttons
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy;
      try {
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.textContent = T.copied;
        setTimeout(() => {
          btn.textContent = orig;
        }, 1600);
      } catch {
        // Fallback for older browsers
        const area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
        const orig = btn.textContent;
        btn.textContent = T.copied;
        setTimeout(() => {
          btn.textContent = orig;
        }, 1600);
      }
    });
  });
})();
