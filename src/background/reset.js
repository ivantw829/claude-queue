/*
 * 重置排程：等到重置時間、向分頁確認用量、把等待中的項目標成可送出。
 * 由 service-worker.js 用 importScripts 載入。頂層宣告在各檔之間共用（classic script 同一個全域範圍）。
 */

// ─────────────────────────── alarms ───────────────────────────

async function scheduleResetAlarm() {
  const queue = await getQueue();
  const waiting = queue.filter((i) => i.status === STATUS.WAITING && !i.checkGaveUp);
  if (!waiting.length) {
    await chrome.alarms.clear(ALARMS.RESET_CHECK);
    await chrome.storage.local.set({ [K.RESET_CHECK]: { attempt: 0, nextAt: null } });
    return;
  }
  const rc = await getVal(K.RESET_CHECK, { attempt: 0, nextAt: null });
  const earliest = Math.min(...waiting.map((i) => i.resetAt)) + TIMING.RESET_BUFFER_MS;
  const when = Math.max(rc.nextAt || earliest, Date.now() + 1000);
  const existing = await chrome.alarms.get(ALARMS.RESET_CHECK);
  if (!existing || Math.abs(existing.scheduledTime - when) > 1000) {
    await chrome.alarms.create(ALARMS.RESET_CHECK, { when });
    log.info('reset alarm scheduled', { when: new Date(when).toISOString(), attempt: rc.attempt });
  }
}

async function requestUsageFromTab() {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: CLAUDE_MATCH });
  } catch (e) {
    log.warn('tabs.query failed', { error: e.message });
  }
  tabs = tabs.filter((tb) => !tb.discarded).sort((a, b) => Number(b.active) - Number(a.active));
  for (const tab of tabs.slice(0, 3)) {
    try {
      const res = await Promise.race([
        chrome.tabs.sendMessage(tab.id, { type: MSG.USAGE_REFRESH }),
        new Promise((r) => setTimeout(() => r(null), 12000))
      ]);
      if (res && res.snapshot) return res.snapshot;
    } catch (_) {
      // 該分頁的 content script 尚未載入（例如擴充功能剛更新），換下一個
    }
  }
  return null;
}

async function openClaudeForUsage() {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: CLAUDE_MATCH });
  } catch (e) {
    log.warn('tabs.query failed', { error: e.message });
  }
  if (!tabs.length) {
    await chrome.storage.local.set({ [K.USAGE_REFRESH_AT]: Date.now() });
    await chrome.tabs.create({ url: NEW_CHAT_URL, active: true });
    log.info('opened claude.ai tab for usage refresh');
    return true;
  }
  if (tabs.every((tb) => tb.discarded)) {
    await chrome.storage.local.set({ [K.USAGE_REFRESH_AT]: Date.now() });
    await focusTab(tabs[0]);
    log.info('focused discarded claude.ai tab for usage refresh');
    return true;
  }
  return false;
}

async function handleResetCheck() {
  const now = Date.now();
  const queue = await getQueue();
  const due = queue.filter(
    (i) => i.status === STATUS.WAITING && !i.checkGaveUp && i.resetAt <= now + 60 * 1000
  );
  if (!due.length) {
    await scheduleResetAlarm();
    return;
  }
  const rc = await getVal(K.RESET_CHECK, { attempt: 0, nextAt: null });
  const snap = await requestUsageFromTab();
  log.info('reset check', { due: due.length, attempt: rc.attempt, full: snap ? snap.full : 'no-tab' });

  if (!snap) {
    // 沒有開著的 claude.ai 分頁可以確認；先通知，開啟對話時頁面會再確認一次
    await markReady(due.map((i) => i.id), { unverified: true });
    return;
  }
  if (snap.full === false) {
    await markReady(due.map((i) => i.id), { unverified: false });
    return;
  }
  if (snap.full === null || CQ.session.isDomOnly(snap)) {
    // 用量端點失敗、頁面上也沒有上限提示 → 很可能已重置，但無法確認
    // API 說還有額度、只有頁面提示說已滿 → 多半是沒重新整理的舊提示，由還原流程重新整理後再確認
    await markReady(due.map((i) => i.id), { unverified: true });
    return;
  }
  // 仍然已滿
  if (snap.full === true && snap.resetAt && snap.resetAt > now + 3 * 60 * 1000) {
    // 拿到更晚的重置時間（例如同時碰到每週上限）→ 改排到新時間
    await locked(async () => {
      const q = await getQueue();
      for (const it of q) {
        if (due.some((d) => d.id === it.id)) {
          it.resetAt = snap.resetAt;
          it.resetEstimated = !!snap.estimated;
        }
      }
      await saveQueue(q);
      await chrome.storage.local.set({ [K.RESET_CHECK]: { attempt: 0, nextAt: null } });
    });
    await scheduleResetAlarm();
    return;
  }
  if (rc.attempt < TIMING.MAX_RETRIES) {
    const next = { attempt: rc.attempt + 1, nextAt: now + TIMING.RETRY_INTERVAL_MS };
    await chrome.storage.local.set({ [K.RESET_CHECK]: next });
    log.info('not reset yet, retry scheduled', next);
    await scheduleResetAlarm();
    return;
  }
  // 重試用盡
  log.warn('reset check gave up', { attempts: rc.attempt });
  await locked(async () => {
    const q = await getQueue();
    for (const it of q) if (due.some((d) => d.id === it.id)) it.checkGaveUp = true;
    await saveQueue(q);
    await chrome.storage.local.set({ [K.RESET_CHECK]: { attempt: 0, nextAt: null } });
  });
  await notify(NOTIFY_FAILED, t('notifyCheckFailedTitle'), t('notifyCheckFailedBody'));
  await scheduleResetAlarm();
}

async function markReady(ids, { unverified }) {
  const settings = await CQ.settings.load();
  const changed = await locked(async () => {
    const q = await getQueue();
    let n = 0;
    for (const it of q) {
      if (ids.includes(it.id) && it.status === STATUS.WAITING) {
        it.status = STATUS.READY;
        it.readyAt = Date.now();
        it.unverified = !!unverified;
        it.checkGaveUp = false;
        it.autoOwed = settings.autoSend;
        n++;
      }
    }
    if (n) await saveQueue(q);
    await chrome.storage.local.set({ [K.RESET_CHECK]: { attempt: 0, nextAt: null } });
    return n;
  });
  await scheduleResetAlarm();
  if (!changed) return;
  log.info('items ready', { count: changed, unverified });

  const body = t(unverified ? 'notifyReadyBodyUnverified' : 'notifyReadyBody', { count: changed });
  if (settings.autoSend) {
    // 被標成「要我確認」等不會自動送出的項目不算進「將自動送出」的則數
    const q = await getQueue();
    const now = Date.now();
    const auto = q.filter((i) => ids.includes(i.id) && isAutoEligible({ ...i, restoring: null }, q, now)).length;
    await notify(
      NOTIFY_READY,
      t('notifyReadyTitle'),
      auto ? t('notifyAutoSendBody', { count: auto }) : body
    );
    await openNext('auto');
  } else {
    await notify(NOTIFY_READY, t('notifyReadyTitle'), body);
  }
}
