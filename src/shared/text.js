/*
 * 文字與網址工具。
 */
(function (root) {
  const CQ = (root.CQ = root.CQ || {});

  // 用於比對「是不是同一段文字」：統一換行、去除多餘空白
  function normalizeForCompare(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/ /g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .join('\n')
      .trim();
  }

  function sameText(a, b) {
    return normalizeForCompare(a) === normalizeForCompare(b);
  }

  // 只比對開頭（訊息渲染後可能被截斷或加上格式）
  function textStartsMatch(rendered, original, len = 200) {
    const r = normalizeForCompare(rendered).replace(/\s+/g, ' ');
    const o = normalizeForCompare(original).replace(/\s+/g, ' ');
    if (!r || !o) return false;
    const n = Math.min(len, o.length);
    return r.slice(0, n) === o.slice(0, n);
  }

  // 去除常見 Markdown 標記（訊息氣泡會把它們渲染掉）並移除所有空白，只留內容字元
  function stripMarkdown(text) {
    return normalizeForCompare(text)
      .replace(/```[^\n]*\n?/g, '')
      .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '')
      .replace(/[*_~`]/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\s+/g, '');
  }

  /** 渲染後的訊息氣泡是否就是這段原文（先比原文開頭，再比去除格式後的開頭） */
  function renderedMatches(rendered, original, len = 200) {
    if (textStartsMatch(rendered, original, len)) return true;
    const r = stripMarkdown(rendered);
    const o = stripMarkdown(original);
    if (!r || !o) return false;
    const n = Math.min(len, o.length);
    return r.slice(0, n) === o.slice(0, n);
  }

  // 對話識別：/chat/<uuid>、/project/<uuid>、/new。忽略 query 與 hash。
  function conversationKey(url) {
    try {
      const u = new URL(url, 'https://claude.ai');
      return u.origin + u.pathname.replace(/\/+$/, '');
    } catch (_) {
      return String(url || '');
    }
  }

  /**
   * 給 debug log 用的網址類型：只留路徑結構，ID 換成 :id（例如 /chat/:id、/project/:id、/new）。
   * 不含 query、hash 與對話 ID。
   */
  function urlShape(url) {
    try {
      const u = new URL(url, 'https://claude.ai');
      const parts = u.pathname
        .split('/')
        .filter(Boolean)
        .map((s) => (s.length >= 8 && /\d/.test(s)) || s.length > 32 ? ':id' : s);
      return (u.origin === 'https://claude.ai' ? '' : 'other:') + '/' + parts.join('/');
    } catch (_) {
      return 'invalid';
    }
  }

  function isNewChatUrl(url) {
    try {
      const p = new URL(url, 'https://claude.ai').pathname;
      return p === '/new' || p === '/' || /^\/project\/[^/]+\/?$/.test(p);
    } catch (_) {
      return false;
    }
  }

  /**
   * 從分頁標題取出對話名稱（「對話名稱 - Claude」）；只有網站名稱或空的就回傳 null。
   * 只用來在 popup 顯示，不寫進 log。
   */
  function conversationTitle(docTitle) {
    const s = String(docTitle || '')
      .replace(/\s+/g, ' ')
      .replace(/\s*[-–—|·\\/]\s*Claude\s*$/i, '')
      .trim()
      .slice(0, 120);
    return !s || /^claude$/i.test(s) ? null : s;
  }

  function uuid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function preview(text, n = 80) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  /** 檔案大小：1.2 MB / 340 KB / 12 B */
  function formatBytes(n) {
    const v = Number(n) || 0;
    if (v >= 1024 * 1024) return (v / (1024 * 1024)).toFixed(v >= 10 * 1024 * 1024 ? 0 : 1) + ' MB';
    if (v >= 1024) return Math.round(v / 1024) + ' KB';
    return v + ' B';
  }

  /**
   * 把佇列（已依顯示順序排好）切成可以整塊移動的區塊：
   * 同一個新對話群組的項目是一塊（它們要依序送進同一個對話，不能被拆開），其他項目各自一塊。
   * 自動重設項目不參與排序。
   * @returns {object[][]}
   */
  function queueBlocks(queue) {
    const blocks = [];
    const byGroup = new Map();
    for (const it of queue || []) {
      if (it.keepalive) continue;
      if (it.newChatGroup && byGroup.has(it.newChatGroup)) {
        byGroup.get(it.newChatGroup).push(it);
        continue;
      }
      const block = [it];
      if (it.newChatGroup) byGroup.set(it.newChatGroup, block);
      blocks.push(block);
    }
    return blocks;
  }

  CQ.text = {
    queueBlocks,
    formatBytes,
    normalizeForCompare,
    sameText,
    textStartsMatch,
    stripMarkdown,
    renderedMatches,
    conversationKey,
    urlShape,
    isNewChatUrl,
    conversationTitle,
    uuid,
    preview
  };
})(globalThis);
