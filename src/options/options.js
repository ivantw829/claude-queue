/*
 * Options：自動送出、通知、輪詢頻率、debug log、模擬用量已滿、清除所有資料。
 */
(function () {
  const { STORAGE_KEYS: K, MSG } = CQ;
  const t = CQ.t;
  const $ = (id) => document.getElementById(id);

  CQ.i18n.applyI18n(document);
  document.title = t('optionsTitle');
  $('version').textContent = 'v' + chrome.runtime.getManifest().version;
  $('guideLink').href = CQ.version.GUIDE_URL;
  $('guideLink').textContent = t('optGuideLink');
  $('changelogLink').href = CQ.version.CHANGES_URL;
  $('changelogLink').textContent = t('optChangelogLink');

  // ───────────── 區塊導覽：標示目前捲到哪一區 ─────────────

  const nav = $('sideNav');
  nav.setAttribute('aria-label', t('optNavLabel'));
  const navLinks = [...nav.querySelectorAll('a[href^="#"]')];
  const navSections = navLinks.map((a) => $(a.getAttribute('href').slice(1)));
  let navCurrent = null;
  let navLock = null; // 點了導覽之後、捲動完成之前，標示固定在被點的那一項

  function setNavCurrent(idx) {
    if (idx === navCurrent) return;
    navCurrent = idx;
    navLinks.forEach((a, i) => {
      if (i === idx) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
    // 窄版的導覽是橫向捲動列，把目前項目帶進可見範圍
    if (nav.scrollWidth > nav.clientWidth) {
      const a = navLinks[idx];
      nav.scrollTo({ left: a.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2, behavior: 'smooth' });
    }
  }

  function updateNav() {
    if (navLock !== null) return;
    // 目前區塊：頂端已捲過基準線的最後一個；捲到頁尾時一律算最後一區（它可能短到碰不到基準線）
    const line = nav.getBoundingClientRect().bottom < 120 ? nav.getBoundingClientRect().bottom + 24 : 120;
    let idx = 0;
    navSections.forEach((sec, i) => {
      if (sec.getBoundingClientRect().top <= line) idx = i;
    });
    const doc = document.documentElement;
    if (window.innerHeight + window.scrollY >= doc.scrollHeight - 2) idx = navSections.length - 1;
    setNavCurrent(idx);
  }

  // 自己處理點擊：預覽頁（test/harness/preview.html）有 <base>，原生的 #錨點 會被導到別的網址
  navLinks.forEach((a, i) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      navLock = i;
      setNavCurrent(i);
      clearTimeout(navLockTimer);
      navLockTimer = setTimeout(unlockNav, 1000);
      navSections[i].scrollIntoView();
      history.replaceState(null, '', location.href.split('#')[0] + a.getAttribute('href'));
    });
  });
  let navLockTimer = null;
  function unlockNav() {
    clearTimeout(navLockTimer);
    navLock = null;
  }
  // 使用者自己捲動（滾輪、觸控、鍵盤）就解除固定，標示重新跟著捲動位置走
  ['wheel', 'touchstart', 'keydown'].forEach((ev) => window.addEventListener(ev, unlockNav, { passive: true }));
  window.addEventListener('scroll', updateNav, { passive: true });
  window.addEventListener('resize', updateNav);
  updateNav();

  let savedTimer = null;
  function flashSaved(msg = t('optSaved')) {
    const el = $('saved');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => el.classList.remove('show'), 1500);
  }

  function render(s) {
    $('autoSend').checked = s.autoSend;
    $('notifications').checked = s.notifications;
    $('updateCheck').checked = s.updateCheck;
    $('autoReset').checked = s.autoReset;
    if (document.activeElement !== $('autoResetText')) $('autoResetText').value = s.autoResetText;
    $('autoResetModel').value = s.autoResetModel;
    $('autoResetEffort').value = s.autoResetEffort;
    $('autoResetWindow').checked = s.autoResetWindow;
    $('autoResetFrom').value = s.autoResetFrom;
    $('autoResetTo').value = s.autoResetTo;
    $('autoResetWeeklyMax').value = s.autoResetWeeklyMax;
    $('pollMinutes').value = s.pollMinutes;
    $('badgeMode').value = s.badgeMode;
    $('pageChip').checked = s.pageChip;
    $('sentHistory').checked = s.sentHistory;
    $('restoreModel').checked = s.restoreModel;
    $('staleDays').value = s.staleDays;
    $('notifySent').checked = s.notifySent;
    $('usageWarn').checked = s.usageWarn;
    if (document.activeElement !== $('usageWarnLevels')) $('usageWarnLevels').value = s.usageWarnLevels.join(', ');
    $('debugLog').checked = s.debugLog;
    $('debugSimulate').checked = s.debugSimulate;
    $('debugSimulateMinutes').value = s.debugSimulateMinutes;
    renderSimulateStatus(s);
  }

  function renderSimulateStatus(s = CQ.settings.get()) {
    const el = $('simulateStatus');
    if (!s.debugSimulate) {
      el.textContent = '';
      return;
    }
    const left = s.debugSimulateUntil - Date.now();
    el.textContent =
      left > 0
        ? t('optSimulateActive', { time: CQ.i18n.formatClock(s.debugSimulateUntil), countdown: CQ.i18n.formatCountdown(left) })
        : t('optSimulateEnded');
  }

  async function save(patch) {
    const s = await CQ.settings.update(patch);
    render(s);
    flashSaved();
  }

  $('autoSend').addEventListener('change', async (e) => {
    if (e.target.checked && !confirm(t('optAutoSendConfirm'))) {
      e.target.checked = false;
      return;
    }
    save({ autoSend: e.target.checked });
  });
  $('autoReset').addEventListener('change', (e) => {
    if (e.target.checked && !confirm(t('optAutoResetConfirm'))) {
      e.target.checked = false;
      return;
    }
    save({ autoReset: e.target.checked });
  });
  $('autoResetText').addEventListener('change', (e) => save({ autoResetText: e.target.value }));
  $('autoResetModel').addEventListener('change', (e) => save({ autoResetModel: e.target.value }));
  $('autoResetEffort').addEventListener('change', (e) => save({ autoResetEffort: e.target.value }));
  $('autoResetWindow').addEventListener('change', (e) => save({ autoResetWindow: e.target.checked }));
  $('autoResetFrom').addEventListener('change', (e) => save({ autoResetFrom: e.target.value }));
  $('autoResetTo').addEventListener('change', (e) => save({ autoResetTo: e.target.value }));
  $('autoResetWeeklyMax').addEventListener('change', (e) => save({ autoResetWeeklyMax: Number(e.target.value) || 0 }));
  $('notifications').addEventListener('change', (e) => save({ notifications: e.target.checked }));
  $('updateCheck').addEventListener('change', (e) => save({ updateCheck: e.target.checked }));
  $('pollMinutes').addEventListener('change', (e) => save({ pollMinutes: Number(e.target.value) }));
  $('sentHistory').addEventListener('change', (e) => save({ sentHistory: e.target.checked }));
  $('restoreModel').addEventListener('change', (e) => save({ restoreModel: e.target.checked }));
  $('staleDays').addEventListener('change', (e) => save({ staleDays: e.target.value === '' ? 0 : Number(e.target.value) }));
  $('notifySent').addEventListener('change', (e) => save({ notifySent: e.target.checked }));
  $('usageWarn').addEventListener('change', (e) => save({ usageWarn: e.target.checked }));
  $('usageWarnLevels').addEventListener('change', (e) => save({ usageWarnLevels: e.target.value }));
  $('pageChip').addEventListener('change', (e) => save({ pageChip: e.target.checked }));
  $('badgeMode').addEventListener('change', (e) => save({ badgeMode: e.target.value }));
  $('debugLog').addEventListener('change', (e) => save({ debugLog: e.target.checked }));
  $('debugSimulate').addEventListener('change', (e) => {
    const minutes = Number($('debugSimulateMinutes').value) || 2;
    save({
      debugSimulate: e.target.checked,
      debugSimulateMinutes: minutes,
      debugSimulateUntil: e.target.checked ? Date.now() + minutes * 60000 : 0
    });
  });
  $('debugSimulateMinutes').addEventListener('change', (e) => {
    const minutes = Number(e.target.value) || 2;
    const s = CQ.settings.get();
    save({
      debugSimulateMinutes: minutes,
      debugSimulateUntil: s.debugSimulate ? Date.now() + minutes * 60000 : 0
    });
  });

  // ───────────── 自動重設：最後一次檢查（不需開 debug log） ─────────────

  const CHECK_RESULT_KEYS = {
    triggered: 'kaResultTriggered',
    'session-active': 'kaResultSessionActive',
    'recently-sent': 'kaResultRecentlySent',
    'weekly-full': 'kaResultWeeklyFull',
    'weekly-threshold': 'kaResultWeeklyThreshold',
    'outside-window': 'kaResultOutsideWindow',
    'no-usage-data': 'kaResultNoUsageData',
    cooldown: 'kaResultCooldown',
    paused: 'kaResultPaused',
    'queue-busy': 'kaResultQueueBusy',
    'already-queued': 'kaResultAlreadyQueued',
    disabled: 'kaResultDisabled'
  };

  const MODEL_FAIL_KEYS = { 'new-chat': 'kaModelNewChat' };

  /** 上次結果：最近一次真的動手送出（或送出前決定不送）的結果，不會被之後的例行檢查蓋掉 */
  function renderKeepaliveResult(st) {
    const el = $('keepaliveLastResult');
    // 舊版沒有 lastResult，但可能記過上次送出的時間
    const r = (st && st.lastResult) || (st && st.lastSentAt ? { at: st.lastSentAt, result: 'sent' } : null);
    el.hidden = !r;
    if (!r) return;
    const key = { sent: 'kaLastSentResult', 'session-active': 'kaLastSkippedActive', 'weekly-full': 'kaLastSkippedWeekly' }[r.result];
    el.textContent = t('kaLastResult', {
      time: new Date(r.at).toLocaleString(),
      result: key ? t(key) : t('kaLastFailed', { reason: t(CQ.FAIL_REASON_KEYS[r.reason] || 'reasonGeneric') })
    });
  }

  function renderKeepaliveCheck(st) {
    renderKeepaliveResult(st);
    const el = $('keepaliveLastCheck');
    const c = st && st.lastCheck;
    if (!c) {
      el.textContent = t('kaLastCheckNone');
      return;
    }
    let text = t('kaLastCheck', {
      time: new Date(c.at).toLocaleString(),
      result: t(CHECK_RESULT_KEYS[c.result] || 'kaResultUnknown', { result: c.result })
    });
    if (c.endAt) text += ' · ' + t('kaSessionEnd', { time: CQ.i18n.formatClock(c.endAt) });
    if (st.lastSentAt && st.lastResult && st.lastResult.result !== 'sent') text += ' · ' + t('kaLastSent', { time: new Date(st.lastSentAt).toLocaleString() });
    const m = st.lastModelSwitch;
    if (m) {
      text +=
        ' · ' +
        (m.ok
          ? t('kaModelOk', { model: m.model || '' })
          : t(MODEL_FAIL_KEYS[m.reason] || 'kaModelFailed', { reason: m.reason || '', model: m.model || '' }));
    }
    el.textContent = text;
  }

  chrome.storage.local.get(K.KEEPALIVE).then((d) => renderKeepaliveCheck(d[K.KEEPALIVE]));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[K.KEEPALIVE]) renderKeepaliveCheck(changes[K.KEEPALIVE].newValue);
  });

  // ───────────── 用量統計 ─────────────

  function statStamp(ts) {
    const d = new Date(ts);
    const two = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  /** 統計表格：每筆一列（時間、最高用量加量條、碰到上限的時間）。label 回傳要加在時間後面的標籤（陣列） */
  function renderStatRows(table, rows, label) {
    const body = table.querySelector('tbody');
    body.textContent = '';
    table.hidden = !rows.length;
    for (const r of rows) {
      const tr = document.createElement('tr');
      const cell = (text) => {
        const td = document.createElement('td');
        if (text != null) td.textContent = text;
        tr.appendChild(td);
        return td;
      };
      const when = cell(statStamp(r.end));
      for (const note of label(r)) {
        const tag = document.createElement('span');
        tag.className = 'stats-tag';
        tag.textContent = note;
        when.append(' ', tag);
      }
      // 最高用量：數字加一條量條
      const peak = document.createElement('span');
      peak.className = 'peak';
      const num = document.createElement('span');
      num.className = 'num';
      // 中途重置過的那週列出每一段，例如「78% + 40%」
      num.textContent = (r.resets ? [...r.resets, r.seg] : [r.peak]).map((p) => `${p}%`).join(' + ');
      const meter = document.createElement('span');
      meter.className = 'meter';
      const fill = document.createElement('i');
      fill.style.width = Math.max(0, Math.min(100, Number(r.peak) || 0)) + '%';
      meter.appendChild(fill);
      peak.append(num, meter);
      cell(null).appendChild(peak);
      cell(r.hitAt ? statStamp(r.hitAt) : '–');
      if (r.hitAt) tr.classList.add('hit');
      body.appendChild(tr);
    }
  }

  function renderStats(stats) {
    const list = Array.isArray(stats) ? stats : [];
    const s = CQ.session.summarizeUsage(list, 7);
    $('statsSummary').textContent = s.sessions
      ? t('optStatsSummary', { sessions: s.sessions, hits: s.hits, avg: s.avgPeak })
      : t('optStatsNone');
    renderStatRows($('statsTable'), list.slice(-10).reverse(), (r) => (r.early ? [t('optStatsEarly')] : []));
  }

  function renderWeekly(stats) {
    const list = (Array.isArray(stats) ? stats : []).slice().reverse();
    const summary = $('weeklySummary');
    summary.textContent = list.length ? '' : t('optStatsWeeklyNone');
    summary.hidden = !!list.length;
    const now = Date.now();
    renderStatRows($('weeklyTable'), list, (r) => {
      const tags = r.end > now ? [t('optStatsWeeklyCurrent')] : [];
      if (r.resets) tags.push(t('optStatsWeeklyResets', { count: r.resets.length }));
      return tags;
    });
  }

  chrome.storage.local.get([K.USAGE_STATS, K.USAGE_WEEKLY]).then((d) => {
    renderStats(d[K.USAGE_STATS]);
    renderWeekly(d[K.USAGE_WEEKLY]);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[K.USAGE_STATS]) renderStats(changes[K.USAGE_STATS].newValue);
    if (changes[K.USAGE_WEEKLY]) renderWeekly(changes[K.USAGE_WEEKLY].newValue);
  });

  // ───────────── 新版本檢查狀態 ─────────────

  async function renderUpdateStatus(st) {
    const el = $('updateStatus');
    let dev = true;
    try {
      dev = (await chrome.management.getSelf()).installType === 'development';
    } catch (_) {}
    if (!dev) {
      el.textContent = t('optUpdateStore');
      return;
    }
    if (!st || !st.checkedAt) {
      el.textContent = t('optUpdateNever');
      return;
    }
    const time = new Date(st.checkedAt).toLocaleString();
    const current = chrome.runtime.getManifest().version;
    if (st.error) el.textContent = t('optUpdateError', { time, error: st.error });
    else if (st.latest && CQ.version.compare(st.latest, current) > 0)
      el.textContent = t('optUpdateNewer', { time, version: st.latest });
    else el.textContent = t('optUpdateLatest', { time, version: st.latest || current });
  }

  chrome.storage.local.get(K.UPDATE).then((d) => renderUpdateStatus(d[K.UPDATE]));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[K.UPDATE]) renderUpdateStatus(changes[K.UPDATE].newValue);
  });

  // ───────────── logs ─────────────

  function formatLog(e) {
    const d = new Date(e.ts);
    const time = d.toLocaleString('sv-SE').replace(' ', 'T') + '.' + String(d.getMilliseconds()).padStart(3, '0');
    const data = e.data !== undefined ? ' ' + JSON.stringify(e.data) : '';
    return `${time} ${e.level.toUpperCase().padEnd(5)} [${e.context}] ${e.msg}${data}`;
  }

  async function loadLogs() {
    const logs = (await chrome.storage.local.get(K.LOGS))[K.LOGS] || [];
    $('logs').value = logs.map(formatLog).join('\n');
    $('logs').scrollTop = $('logs').scrollHeight;
    $('logCount').textContent = t('optLogCount', { count: logs.length });
  }

  $('refreshLogs').addEventListener('click', loadLogs);
  $('copyLogs').addEventListener('click', async () => {
    const header = [
      `Claude Queue ${chrome.runtime.getManifest().version}`,
      navigator.userAgent,
      `settings: ${JSON.stringify(CQ.settings.get())}`,
      '---'
    ].join('\n');
    try {
      await navigator.clipboard.writeText(header + '\n' + $('logs').value);
      flashSaved(t('toastCopied'));
    } catch (_) {
      $('logs').select();
    }
  });
  $('clearLogs').addEventListener('click', async () => {
    await chrome.storage.local.set({ [K.LOGS]: [] });
    loadLogs();
  });

  // ───────────── 備份與還原 ─────────────

  $('exportData').addEventListener('click', async () => {
    const data = await chrome.storage.local.get([K.QUEUE, K.SETTINGS]);
    const backup = {
      app: 'claude-queue',
      version: chrome.runtime.getManifest().version,
      exportedAt: new Date().toISOString(),
      settings: CQ.settings.normalize(data[K.SETTINGS]),
      // 只匯出文字、對話網址與模型；附件與對話名稱不含在內
      queue: (data[K.QUEUE] || [])
        .filter((i) => !i.keepalive && i.status !== 'sent')
        .map((i) => ({ text: i.text, url: i.url, createdAt: i.createdAt, model: i.model || null }))
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `claude-queue-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    flashSaved(t('optExported', { count: backup.queue.length }));
  });
  $('importData').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data = null;
    try {
      data = JSON.parse(await file.text());
    } catch (_) {}
    const res = data ? await chrome.runtime.sendMessage({ type: MSG.DATA_IMPORT, data }) : null;
    if (!res || !res.ok) {
      alert(t('optImportFailed'));
      return;
    }
    render(await CQ.settings.load());
    alert(t('optImported', { items: res.items }));
  });

  $('clearAll').addEventListener('click', async () => {
    if (!confirm(t('optClearAllConfirm'))) return;
    await chrome.runtime.sendMessage({ type: MSG.CLEAR_ALL });
    render(await CQ.settings.load());
    loadLogs();
    flashSaved(t('optCleared'));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[K.LOGS]) loadLogs();
  });
  CQ.settings.onChange(render);

  CQ.settings.load().then(render);
  loadLogs();
  setInterval(() => renderSimulateStatus(), 1000);
})();
