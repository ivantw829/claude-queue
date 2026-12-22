/*
 * Popup：顯示用量、重置倒數、佇列清單（刪除 / 編輯 / 立即嘗試）。
 */
(function () {
  const { STORAGE_KEYS: K, MSG, STATUS } = CQ;
  const t = CQ.t;
  const { formatClock, formatCountdown } = CQ.i18n;

  let queue = [];
  let usage = null;
  let keepalive = null; // 自動重設狀態
  let update = null; // 新版本檢查狀態
  let autoReset = false;
  let autoSend = false;
  let staleDays = 0;
  let pollMs = 2 * 60 * 1000; // 用量輪詢間隔（估計下次檢查時間用）
  let alarmAt = null; // 自動重設 alarm 的排程時間
  let staleRequestedAt = 0; // 上次因為快照過時而要求重抓的時間
  let sourceNote = ''; // 暫時提示（例如沒有開著的 claude.ai 分頁）
  const editing = new Set(); // 正在編輯的項目 id（重繪時保留狀態）

  CQ.i18n.applyI18n(document);

  function send(type, payload = {}) {
    return chrome.runtime.sendMessage({ type, ...payload });
  }

  // ───────────── 用量 ─────────────

  function renderMeter(el, bucket) {
    const pctEl = el.querySelector('.pct');
    const fill = el.querySelector('.fill');
    const reset = el.querySelector('.reset');
    const bar = el.querySelector('.bar');
    if (!bucket || bucket.pct == null) {
      pctEl.textContent = '--';
      fill.style.width = '0';
      reset.textContent = '';
      bar.removeAttribute('aria-valuenow'); // 沒有資料
      return;
    }
    const pct = Math.round(bucket.pct);
    bar.setAttribute('aria-valuenow', Math.min(100, pct));
    pctEl.textContent = `${pct}%`;
    fill.style.width = `${Math.min(100, pct)}%`;
    fill.classList.toggle('full', pct >= 100);
    reset.textContent = bucket.resetsAt
      ? t('usageResetAt', { time: formatClock(bucket.resetsAt), countdown: formatCountdown(bucket.resetsAt - Date.now()) })
      : '';
  }

  function planLabel(plan) {
    if (!plan || plan.kind === 'unknown') return '';
    const name = {
      free: 'Free', pro: 'Pro', max: 'Max', ultra: 'Ultra', team: 'Team', enterprise: 'Enterprise'
    }[plan.kind];
    return name ? name + (plan.tier ? ` ${plan.tier}` : '') : '';
  }

  function renderUsage() {
    const planEl = document.getElementById('planLine');
    const label = planLabel(usage && usage.plan);
    planEl.hidden = !label;
    planEl.textContent = label ? t('planLine', { plan: label }) : '';
    renderMeter(document.getElementById('sessionMeter'), usage && usage.session);
    renderMeter(document.getElementById('weeklyMeter'), usage && usage.weekly);

    const status = document.getElementById('usageStatus');
    const source = document.getElementById('usageSource');
    status.className = 'status-line';
    if (!usage) {
      status.textContent = t('usageUnknownOpenClaude');
      source.textContent = sourceNote;
      return;
    }
    if (CQ.session.staleAfterReset(usage)) {
      // 重置時間已經過了，但快照是之前抓的 → 不要再顯示「已滿」
      status.textContent = t('usageResetPassed');
    } else if (usage.full === true) {
      status.classList.add('full');
      status.textContent =
        t('usageFullUntil', {
          time: formatClock(usage.resetAt),
          countdown: formatCountdown(usage.resetAt - Date.now())
        }) + (usage.estimated ? t('estimatedSuffix') : '');
    } else if (usage.full === false) {
      status.classList.add('ok');
      status.textContent = t('usageAvailable');
    } else {
      status.textContent = t('usageUnknown');
    }
    const srcKey = {
      api: 'sourceApi',
      'api+dom': 'sourceApiDom',
      dom: 'sourceDom',
      simulated: 'sourceSimulated',
      none: 'sourceNone'
    }[usage.source] || 'sourceNone';
    const ago = Math.max(0, Math.round((Date.now() - usage.fetchedAt) / 60000));
    source.textContent =
      t('usageSourceLine', { source: t(srcKey), ago }) + (usage.error ? ` · ${t('usageEndpointError')}` : '') +
      (sourceNote ? ` · ${sourceNote}` : '');
  }

  // ───────────── 佇列 ─────────────

  function badgeFor(item) {
    if (item.claim) return { cls: 'sending', label: t('statusSending') };
    if (item.keepalive) return { cls: 'keepalive', label: t('popupKeepaliveTag') };
    if (item.draft && item.status === STATUS.READY) return { cls: 'draft', label: t('popupDraftTag') };
    return (
      {
        [STATUS.WAITING]: { cls: 'waiting', label: t('statusWaiting') },
        [STATUS.READY]: { cls: 'ready', label: t('statusReady') },
        [STATUS.FAILED]: { cls: 'failed', label: t('statusFailed') }
      }[item.status] || { cls: '', label: item.status }
    );
  }

  /** 對話名稱；沒記到（舊版排的、新對話）就用網址裡的對話 ID */
  function convLabel(url, title) {
    if (title) return title;
    try {
      const u = new URL(url);
      if (CQ.text.isNewChatUrl(url)) return u.pathname.startsWith('/project') ? t('convProject') : t('convNew');
      return u.pathname.replace(/^\/chat\//, '').slice(0, 8) + '…';
    } catch (_) {
      return url;
    }
  }

  // popup 裡有自己說法的失敗原因；其他和通知共用 CQ.FAIL_REASON_KEYS
  const ERROR_KEYS = {
    ...CQ.FAIL_REASON_KEYS,
    'tab-closed-during-send': 'errTabClosed',
    'send-interrupted': 'errInterrupted',
    'not-detected': 'errNotDetected',
    'send-button-unavailable': 'errSendButton',
    'draft-save-failed': 'reasonGeneric',
    generic: 'reasonGeneric'
  };

  function errorText(code) {
    return ERROR_KEYS[code] ? t(ERROR_KEYS[code]) : t('errGeneric', { code });
  }

  /**
   * 重繪會換掉整份清單 → 記下焦點在哪一則的哪個按鈕（或編輯框的游標位置），重繪後放回去。
   * 移到最上或最下時，剛按的按鈕會變成不能按，焦點改放到另一個方向的按鈕。
   */
  function rememberFocus(list) {
    const el = document.activeElement;
    const li = el && list.contains(el) ? el.closest('.item') : null;
    if (!li) return () => {};
    const { id } = li.dataset;
    const index = Array.from(li.querySelectorAll('button, a, textarea')).indexOf(el);
    const caret = el.tagName === 'TEXTAREA' ? [el.selectionStart, el.selectionEnd] : null;
    return () => {
      const next = Array.from(list.children).find((x) => x.dataset.id === id);
      if (!next) return;
      let target = next.querySelectorAll('button, a, textarea')[index];
      if (target && target.disabled && target.closest('.move')) target = target.closest('.move').querySelector('button:not(:disabled)');
      if (!target || target.hidden) return;
      target.focus();
      if (caret) target.setSelectionRange(...caret);
    };
  }

  function renderQueue() {
    const list = document.getElementById('queueList');
    const tpl = document.getElementById('itemTpl');
    const active = queue.filter((i) => i.status !== STATUS.SENT);
    const countable = active.filter((i) => !i.keepalive);
    document.getElementById('queueCount').textContent = countable.length ? `(${countable.length})` : '';
    document.getElementById('queueEmpty').hidden = active.length > 0;

    renderBulk(countable);

    // 保留正在編輯的 textarea 內容
    const drafts = {};
    list.querySelectorAll('.item').forEach((li) => {
      const ta = li.querySelector('.editor');
      if (!ta.hidden) drafts[li.dataset.id] = ta.value;
    });
    const restoreFocus = rememberFocus(list);
    list.textContent = '';

    // 上移／下移：新對話群組整組一起動，所以用區塊的位置決定能不能再移
    const blocks = CQ.text.queueBlocks(active);
    const blockIndex = new Map();
    blocks.forEach((b, idx) => b.forEach((i) => blockIndex.set(i.id, idx)));

    for (const item of active) {
      const li = tpl.content.firstElementChild.cloneNode(true);
      CQ.i18n.applyI18n(li);
      li.dataset.id = item.id;
      const b = badgeFor(item);
      const badge = li.querySelector('.badge');
      badge.textContent = b.label;
      badge.classList.add(b.cls);
      const conv = li.querySelector('.conv');
      conv.textContent = convLabel(item.url, item.title);
      conv.href = item.url;
      conv.title = item.title ? `${item.title}\n${item.url}` : item.url;
      const MODEL_NAMES = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' };
      if (MODEL_NAMES[item.model]) {
        const modelEl = li.querySelector('.model');
        modelEl.hidden = false;
        modelEl.textContent = MODEL_NAMES[item.model];
        modelEl.title = t('popupModelTitle', { model: MODEL_NAMES[item.model] });
      }
      li.querySelector('.time').textContent = formatClock(item.createdAt);
      li.querySelector('.text').textContent = item.text;

      const atts = item.attachments || [];
      if (atts.length) {
        const files = li.querySelector('.files');
        files.hidden = false;
        files.textContent = t('popupFiles', {
          count: atts.length,
          size: CQ.text.formatBytes(atts.reduce((n, a) => n + (a.size || 0), 0)),
          names: atts.map((a) => a.name).join(t('listSeparator'))
        });
        files.title = files.textContent;
      }

      const meta = li.querySelector('.meta');
      const scheduled = !!item.scheduledAt && item.resetAt === item.scheduledAt;
      meta.dataset.scheduled = scheduled ? '1' : '';
      if (item.status === STATUS.WAITING) {
        meta.textContent = t(scheduled ? 'metaScheduledAt' : 'metaResetAt', {
          time: formatClock(item.resetAt),
          countdown: formatCountdown(item.resetAt - Date.now())
        });
        if (item.resetEstimated) {
          const est = document.createElement('span');
          est.className = 'est';
          est.textContent = t('estimatedSuffix');
          meta.appendChild(est);
        }
        if (item.checkGaveUp) meta.textContent += ' · ' + t('metaGaveUp');
      } else if (item.status === STATUS.READY) {
        meta.textContent = item.unverified ? t('metaReadyUnverified') : t('metaReady');
      }
      // 只有開著「重置後自動送出」時，這個開關才有意義
      const manualBtn = li.querySelector('.btn-manual');
      manualBtn.hidden = !autoSend || !!item.keepalive || !!item.draft || item.status === STATUS.FAILED;
      manualBtn.textContent = t(item.manualOnly ? 'btnManualOff' : 'btnManualOn');
      manualBtn.title = t(item.manualOnly ? 'btnManualOffTitle' : 'btnManualOnTitle');
      const note = li.querySelector('.note');
      if (autoSend && item.manualOnly && !item.keepalive) {
        note.hidden = false;
        note.textContent = t('metaManualOnly');
      } else if (autoSend && item.status === STATUS.READY && !item.draft && CQ.session.isStale(item, staleDays)) {
        note.hidden = false;
        note.textContent = t('metaStale', { days: staleDays });
      }
      meta.dataset.resetAt = item.status === STATUS.WAITING ? item.resetAt : '';
      meta.dataset.estimated = item.resetEstimated ? '1' : '';

      if (item.lastError) {
        const err = li.querySelector('.error');
        err.hidden = false;
        err.textContent = errorText(item.lastError);
      }

      const sending = !!item.claim;
      li.querySelectorAll('button').forEach((btn) => (btn.disabled = sending));
      const pos = blockIndex.get(item.id);
      li.querySelector('.move').hidden = pos === undefined || blocks.length < 2;
      if (pos === 0) li.querySelector('.btn-up').disabled = true;
      if (pos === blocks.length - 1) li.querySelector('.btn-down').disabled = true;
      wireItem(li, item);
      if (editing.has(item.id)) enterEdit(li, item, drafts[item.id]);
      list.appendChild(li);
    }
    restoreFocus();
  }

  // ───────────── 批次操作 ─────────────

  const BULK_LABELS = { retryFailed: 'btnBulkRetry', deleteFailed: 'btnBulkDeleteFailed', clear: 'btnBulkClear' };
  const bulkConfirming = new Map(); // action → 還原按鈕文字的計時器（兩段式確認）

  function renderBulk(items) {
    const idle = items.filter((i) => !i.claim);
    const failed = idle.filter((i) => i.status === STATUS.FAILED).length;
    const counts = { retryFailed: failed, deleteFailed: failed, clear: idle.length >= 2 ? idle.length : 0 };
    let any = false;
    document.querySelectorAll('#bulkBar button').forEach((btn) => {
      const action = btn.dataset.bulk;
      const n = counts[action];
      btn.hidden = !n;
      any = any || !!n;
      if (!bulkConfirming.has(action)) btn.textContent = t(BULK_LABELS[action], { count: n });
    });
    document.getElementById('bulkBar').hidden = !any;
  }

  document.querySelectorAll('#bulkBar button').forEach((btn) => {
    const action = btn.dataset.bulk;
    btn.addEventListener('click', async () => {
      // 刪除類的要按兩次，避免誤刪
      if (action !== 'retryFailed' && !bulkConfirming.has(action)) {
        btn.classList.add('confirming');
        btn.textContent = t('btnDeleteConfirm');
        bulkConfirming.set(
          action,
          setTimeout(() => {
            bulkConfirming.delete(action);
            btn.classList.remove('confirming');
            renderQueue();
          }, 3000)
        );
        return;
      }
      clearTimeout(bulkConfirming.get(action));
      bulkConfirming.delete(action);
      btn.classList.remove('confirming');
      const res = await send(MSG.QUEUE_BULK, { action });
      const note = document.getElementById('bulkNote');
      note.hidden = !(res && res.skipped);
      if (res && res.skipped) note.textContent = t('bulkRetrySkipped', { count: res.skipped });
      if (action === 'retryFailed' && res && res.count) window.close();
      else renderQueue();
    });
  });

  function enterEdit(li, item, draft) {
    editing.add(item.id);
    const ta = li.querySelector('.editor');
    ta.hidden = false;
    ta.value = draft ?? item.text;
    li.querySelector('.text').hidden = true;
    li.querySelector('.btn-edit').hidden = true;
    li.querySelector('.btn-try').hidden = true;
    li.querySelector('.btn-manual').hidden = true;
    li.querySelector('.btn-save').hidden = false;
    li.querySelector('.btn-cancel-edit').hidden = false;
  }

  function wireItem(li, item) {
    li.querySelector('.btn-edit').addEventListener('click', () => {
      enterEdit(li, item);
      li.querySelector('.editor').focus();
    });
    li.querySelector('.btn-cancel-edit').addEventListener('click', () => {
      editing.delete(item.id);
      renderQueue();
    });
    li.querySelector('.btn-save').addEventListener('click', async () => {
      const text = li.querySelector('.editor').value;
      if (!text.trim()) return;
      const res = await send(MSG.QUEUE_UPDATE, { id: item.id, text });
      if (res && res.ok) editing.delete(item.id);
      else alert(t('popupSaveFailed'));
      renderQueue();
    });
    for (const [sel, dir] of [['.btn-up', 'up'], ['.btn-down', 'down']]) {
      li.querySelector(sel).addEventListener('click', () => send(MSG.QUEUE_MOVE, { id: item.id, dir }));
    }
    li.querySelector('.btn-manual').addEventListener('click', () =>
      send(MSG.QUEUE_UPDATE, { id: item.id, manualOnly: !item.manualOnly })
    );
    li.querySelector('.btn-try').addEventListener('click', async () => {
      await send(MSG.QUEUE_TRY_NOW, { id: item.id });
      window.close();
    });
    const del = li.querySelector('.btn-delete');
    let confirmTimer = null;
    del.addEventListener('click', async () => {
      // 兩段式確認，避免誤刪
      if (!del.classList.contains('confirming')) {
        del.classList.add('confirming');
        del.textContent = t('btnDeleteConfirm');
        confirmTimer = setTimeout(() => {
          del.classList.remove('confirming');
          del.textContent = t('btnDelete');
        }, 3000);
        return;
      }
      clearTimeout(confirmTimer);
      editing.delete(item.id);
      await send(MSG.QUEUE_DELETE, { id: item.id });
    });
  }

  // ───────────── 定時送出 ─────────────

  /** datetime-local 要的格式（本地時間，到分鐘） */
  function localInputValue(ts) {
    const d = new Date(ts);
    const two = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  function initSchedule() {
    const input = document.getElementById('scheduleAt');
    const btn = document.getElementById('scheduleBtn');
    const note = document.getElementById('scheduleNote');
    const say = (key, kind, subs) => {
      note.hidden = false;
      note.className = 'small ' + kind;
      note.textContent = t(key, subs);
    };
    // 預設：下一個整點
    const next = new Date(Date.now() + 60 * 60 * 1000);
    next.setMinutes(0, 0, 0);
    input.value = localInputValue(next.getTime());
    input.min = localInputValue(Date.now());
    input.max = localInputValue(Date.now() + CQ.LIMITS.MAX_SCHEDULE_AHEAD_MS);

    btn.addEventListener('click', async () => {
      const at = new Date(input.value).getTime();
      if (!at || at <= Date.now() + 30 * 1000 || at > Date.now() + CQ.LIMITS.MAX_SCHEDULE_AHEAD_MS) {
        say('scheduleBadTime', 'err');
        return;
      }
      btn.disabled = true;
      try {
        // 有 claude.ai 的 host 權限，所以查得到目前視窗裡正在看的 claude.ai 分頁
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true, url: 'https://claude.ai/*' });
        if (!tabs.length) {
          say('scheduleNoTab', 'err');
          return;
        }
        let res = null;
        try {
          res = await chrome.tabs.sendMessage(tabs[0].id, { type: MSG.SCHEDULE_FROM_EDITOR, at });
        } catch (_) {
          say('scheduleNotReady', 'err');
          return;
        }
        if (res && res.ok) {
          say('scheduleDone', 'ok', { time: formatClock(res.resetAt) });
          return;
        }
        const key = { empty: 'scheduleEmpty', attachments: 'toastHasAttachment', busy: 'scheduleNotReady' }[res && res.error];
        say(key || 'toastSaveFailed', 'err');
      } finally {
        btn.disabled = false;
      }
    });
  }
  initSchedule();

  // ───────────── 已送出紀錄（選用） ─────────────

  let sentLog = [];
  let sentHistory = false;

  function renderSent() {
    const list = document.getElementById('sentList');
    const tpl = document.getElementById('sentTpl');
    document.getElementById('sentSection').hidden = !sentHistory || !sentLog.length;
    document.getElementById('sentCount').textContent = sentLog.length ? `(${sentLog.length})` : '';
    list.textContent = '';
    for (const entry of sentLog.slice().reverse()) {
      const li = tpl.content.firstElementChild.cloneNode(true);
      CQ.i18n.applyI18n(li);
      const conv = li.querySelector('.conv');
      conv.textContent = convLabel(entry.url, entry.title);
      conv.href = entry.url;
      li.querySelector('.time').textContent = formatClock(entry.sentAt);
      li.querySelector('.text').textContent = entry.text;
      li.querySelector('.note').hidden = !entry.truncated;
      li.querySelector('.btn-copy').addEventListener('click', async (e) => {
        try {
          await navigator.clipboard.writeText(entry.text);
          e.target.textContent = t('toastCopied');
        } catch (_) {
          e.target.textContent = t('toastCopyFailed');
        }
      });
      li.querySelector('.btn-requeue').addEventListener('click', () => send(MSG.SENT_LOG_REQUEUE, { id: entry.id }));
      list.appendChild(li);
    }
  }

  {
    const btn = document.getElementById('sentClear');
    let timer = null;
    btn.addEventListener('click', async () => {
      if (!btn.classList.contains('confirming')) {
        btn.classList.add('confirming');
        btn.textContent = t('btnDeleteConfirm');
        timer = setTimeout(() => {
          btn.classList.remove('confirming');
          btn.textContent = t('btnSentClear');
        }, 3000);
        return;
      }
      clearTimeout(timer);
      btn.classList.remove('confirming');
      btn.textContent = t('btnSentClear');
      await send(MSG.SENT_LOG_CLEAR);
    });
  }

  // ───────────── 自動重設 ─────────────

  function renderKeepalive() {
    const el = document.getElementById('keepaliveStatus');
    if (!autoReset) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const st = keepalive || {};
    const s = CQ.session.keepaliveStatus(usage, st, {
      queue,
      alarmAt,
      pollMs,
      check: CQ.session.keepaliveOptions(CQ.settings.get())
    });
    const time = s.time ? formatClock(s.time) : '?';
    let text = {
      paused: () => t('popupKeepalivePaused'),
      sending: () => t('popupKeepaliveSending'),
      next: () => t('popupKeepaliveNext', { time }),
      'weekly-full': () => t('popupKeepaliveWeeklyFull', { time }),
      'weekly-threshold': () => t('popupKeepaliveWeeklyThreshold', { pct: CQ.settings.get().autoResetWeeklyMax }),
      'outside-window': () => t('popupKeepaliveOutsideWindow', { time }),
      'no-data': () => t('popupKeepaliveNoData'),
      'queue-busy': () => t('popupKeepaliveQueueBusy'),
      cooldown: () => t('popupKeepaliveCooldown', { time }),
      soon: () => (s.time ? t('popupKeepaliveSoon', { time }) : t('popupKeepaliveSoonNoTime'))
    }[s.kind]();
    if (st.lastError) text += ' · ' + t('popupKeepaliveLastError', { reason: errorText(st.lastError) });
    el.textContent = text;
  }

  /** 快照的重置時間已經過了 → 請 SW 叫 claude.ai 分頁重抓（最多每 30 秒一次） */
  function refreshIfStale() {
    if (!CQ.session.staleAfterReset(usage) || Date.now() - staleRequestedAt < 30000) return;
    staleRequestedAt = Date.now();
    send(MSG.USAGE_REFRESH_REQUEST).catch(() => {});
  }

  async function loadAlarm() {
    try {
      const a = await chrome.alarms.get(CQ.ALARMS.KEEPALIVE);
      alarmAt = a ? a.scheduledTime : null;
    } catch (_) {
      alarmAt = null;
    }
  }

  let ticks = 0;
  // 每秒只更新倒數文字，不整個重繪（避免打斷編輯）
  function tick() {
    refreshIfStale();
    // 自動重設的 alarm 很少變動，不用每秒查
    if (autoReset && ++ticks % 15 === 0) loadAlarm();
    renderUsage();
    renderKeepalive();
    document.querySelectorAll('.item .meta').forEach((meta) => {
      const resetAt = Number(meta.dataset.resetAt);
      if (!resetAt) return;
      const li = meta.closest('.item');
      const item = queue.find((i) => i.id === li.dataset.id);
      if (!item) return;
      meta.textContent = t(meta.dataset.scheduled ? 'metaScheduledAt' : 'metaResetAt', {
        time: formatClock(resetAt),
        countdown: formatCountdown(resetAt - Date.now())
      });
      if (meta.dataset.estimated) {
        const est = document.createElement('span');
        est.className = 'est';
        est.textContent = t('estimatedSuffix');
        meta.appendChild(est);
      }
      if (item.checkGaveUp) meta.textContent += ' · ' + t('metaGaveUp');
    });
  }

  // ───────────── 新版本／已更新提示 ─────────────

  function renderUpdate() {
    const box = document.getElementById('updateNotice');
    const current = chrome.runtime.getManifest().version;
    const st = update || {};
    let kind = null;
    if (st.latest && CQ.version.compare(st.latest, current) > 0 && st.dismissedVersion !== st.latest) kind = 'newer';
    else if (st.updatedFrom && CQ.version.compare(current, st.updatedFrom) > 0) kind = 'updated';
    box.hidden = !kind;
    if (!kind) return;
    const link = box.querySelector('.link');
    if (kind === 'newer') {
      box.querySelector('.msg').textContent = t('updateAvailable', { version: st.latest });
      link.textContent = t('updateHowTo');
      link.href = CQ.version.UPDATE_GUIDE_URL;
    } else {
      box.querySelector('.msg').textContent = t('updateDone', { version: current });
      link.textContent = t('updateChanges');
      link.href = CQ.version.changesUrl(current);
    }
    box.dataset.kind = kind;
  }

  document.querySelector('#updateNotice .close').addEventListener('click', () => {
    const kind = document.getElementById('updateNotice').dataset.kind;
    if (kind) send(MSG.UPDATE_DISMISS, { kind });
  });
  // 看過更新內容就不用再提示
  document.querySelector('#updateNotice .link').addEventListener('click', () => {
    if (document.getElementById('updateNotice').dataset.kind === 'updated') send(MSG.UPDATE_DISMISS, { kind: 'updated' });
  });

  // ───────────── 初始化 ─────────────

  async function init() {
    // 顯示目前載入的版本，方便確認更新是否已生效
    document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;
    const data = await chrome.storage.local.get([K.QUEUE, K.USAGE, K.KEEPALIVE, K.UPDATE, K.SENT_LOG]);
    sentLog = data[K.SENT_LOG] || [];
    update = data[K.UPDATE] || null;
    renderUpdate();
    queue = data[K.QUEUE] || [];
    usage = data[K.USAGE] || null;
    keepalive = data[K.KEEPALIVE] || null;
    const settings = await CQ.settings.load();
    autoReset = settings.autoReset;
    autoSend = settings.autoSend;
    staleDays = settings.staleDays;
    sentHistory = settings.sentHistory;
    renderSent();
    pollMs = settings.pollMinutes * 60 * 1000;
    await loadAlarm();
    refreshIfStale();
    document.getElementById('autoSendWarning').hidden = !settings.autoSend;
    renderKeepalive();
    renderUsage();
    renderQueue();
    setInterval(tick, 1000);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[K.QUEUE]) {
        queue = changes[K.QUEUE].newValue || [];
        renderQueue();
      }
      if (changes[K.SENT_LOG]) {
        sentLog = changes[K.SENT_LOG].newValue || [];
        renderSent();
      }
      if (changes[K.USAGE]) {
        usage = changes[K.USAGE].newValue || null;
        renderUsage();
      }
      if (changes[K.SETTINGS]) {
        const ns = changes[K.SETTINGS].newValue || {};
        document.getElementById('autoSendWarning').hidden = !ns.autoSend;
        autoReset = !!ns.autoReset;
        if (sentHistory !== !!ns.sentHistory) {
          sentHistory = !!ns.sentHistory;
          renderSent();
        }
        const nextStale = CQ.settings.normalize(ns).staleDays;
        if (autoSend !== !!ns.autoSend || staleDays !== nextStale) {
          autoSend = !!ns.autoSend;
          staleDays = nextStale;
          renderQueue();
        }
        if (ns.pollMinutes) pollMs = ns.pollMinutes * 60 * 1000;
        loadAlarm().then(renderKeepalive);
      }
      if (changes[K.KEEPALIVE]) {
        keepalive = changes[K.KEEPALIVE].newValue || null;
        loadAlarm().then(renderKeepalive);
      }
      if (changes[K.UPDATE]) {
        update = changes[K.UPDATE].newValue || null;
        renderUpdate();
      }
    });

    document.getElementById('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
    const refreshBtn = document.getElementById('refresh');
    refreshBtn.addEventListener('click', async () => {
      refreshBtn.disabled = true;
      try {
        const res = await send(MSG.USAGE_REFRESH_REQUEST, { openIfMissing: true });
        sourceNote = res && res.noTab ? t('usageNeedTab') : '';
        renderUsage();
      } finally {
        refreshBtn.disabled = false;
      }
    });
  }

  init();
})();
