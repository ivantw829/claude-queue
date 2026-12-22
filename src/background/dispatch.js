/*
 * 還原工作的指派：挑選下一則、開啟或切換分頁、交給分頁還原、沒人領取時補做。
 * 自動模式一次只處理一則（openNext 在同一個鎖裡挑選並標記）。
 *
 * 由 service-worker.js 用 importScripts 載入。頂層宣告在各檔之間共用（classic script 同一個全域範圍）。
 */

// ─────────────────────────── 自動送出的項目選擇 ───────────────────────────

/** 已交給某個分頁還原，而且還在時限內 */
function isRestoring(item, now = Date.now()) {
  const r = item.restoring;
  // waitUntil：同一個分頁正在等上一則的回應生成完，才輪到這一則
  return !!r && now < (r.waitUntil || r.at + RESTORING_TTL_MS);
}

/** 自動送出一次只處理一則：有任何項目正在還原或送出時，先不開下一則 */
function isRestoreBusy(queue, now = Date.now()) {
  return queue.some((i) => (i.claim && now - i.claim.at < TIMING.CLAIM_TTL_MS) || isRestoring(i, now));
}

/**
 * 可以被「自動」開啟還原的項目：
 *  - ready、沒有送出鎖定、不是草稿、沒有被使用者標成「這則要我確認」（manualOnly）
 *  - 沒有放太久（額度重置後超過設定的天數還沒送出 → 內容可能過時，要使用者確認）
 *  - 沒有正在某個分頁還原中（倒數中等，避免同一則被開兩次）
 *  - 不在等待新對話網址（新對話群組的後續項目要等第一則建立對話後才知道要送去哪）
 *  - 同一個新對話群組中，前面沒有尚未送出的項目（確保依序送進同一個對話）
 */
function isAutoEligible(item, queue, now = Date.now()) {
  if (item.status !== STATUS.READY || item.claim || item.draft || item.manualOnly) return false;
  if (CQ.session.isStale(item, CQ.settings.get().staleDays, now)) return false;
  if (isRestoring(item, now)) return false;
  if (item.awaitRebind) return false;
  if (item.newChatGroup) {
    const earlier = queue.some(
      (o) =>
        o.id !== item.id &&
        o.newChatGroup === item.newChatGroup &&
        o.status !== STATUS.SENT &&
        o.createdAt < item.createdAt
    );
    if (earlier) return false;
  }
  return true;
}

/** 標記失敗＋通知（自動送出無法完成時使用）；token 不符代表別的分頁正在送，不動它 */
async function giveUp(id, token, reason) {
  const item = await locked(async () => {
    const q = await getQueue();
    const it = q.find((i) => i.id === id);
    if (!it) return null;
    if (it.claim && token && it.claim.token !== token) return null;
    if (it.claim && !token && Date.now() - it.claim.at < TIMING.CLAIM_TTL_MS) return null;
    if (it.keepalive) {
      // 自動重設不留下失敗項目，直接移除
      await saveQueue(q.filter((i) => i.id !== id));
      return it;
    }
    it.claim = null;
    it.restoring = null;
    it.autoOwed = false;
    it.status = STATUS.FAILED;
    it.lastError = String(reason || 'unknown');
    await saveQueue(q);
    // 已經通知使用者失敗了 → 之後才載入的分頁不能再領取它
    const pending = await getVal(K.PENDING_RESTORE, null);
    if (pending && pending.itemId === id) await chrome.storage.local.remove(K.PENDING_RESTORE);
    return it;
  });
  if (!item) return { ok: false };
  log.warn('auto send gave up', { id, reason, keepalive: !!item.keepalive });
  if (item.keepalive) await keepaliveFailed(item, reason, { notify: true });
  else await notifyAutoFailed(item, reason);
  return { ok: true };
}

/** 自動模式下，這次還原結束後繼續處理其他可送的項目 */
async function continueAuto() {
  const settings = await CQ.settings.load();
  if (!settings.autoSend) return;
  await openNext('auto');
}

// 補做機制。自動送出一次只處理一則，所以可能留下兩種沒人處理的項目：
//  1. 變成可送出時剛好有別的項目在處理（autoOwed），而那一則最後沒有送出，不會觸發下一則
//  2. 已經開了分頁，但分頁一直沒來領取（載入失敗、被另一個還原工作蓋掉、瀏覽器重開）
// 只要還有這種項目，就用 alarm 每分鐘檢查一次；使用者按過「保留在佇列」的兩種都不是，不會被重開。

function needsPickup(item, queue, now) {
  const r = item.restoring;
  return !!r && r.mode === 'auto' && !r.startedAt && !item.keepalive && isAutoEligible({ ...item, restoring: null }, queue, now);
}

function isOwed(item, queue, now) {
  return !!item.autoOwed && isAutoEligible({ ...item, restoring: null }, queue, now);
}

async function scheduleAutoNext() {
  const settings = await CQ.settings.load();
  const q = await getQueue();
  const now = Date.now();
  if (!settings.autoSend || !q.some((i) => isOwed(i, q, now) || needsPickup(i, q, now))) {
    await chrome.alarms.clear(ALARMS.AUTO_NEXT);
    return;
  }
  if (!(await chrome.alarms.get(ALARMS.AUTO_NEXT))) {
    await chrome.alarms.create(ALARMS.AUTO_NEXT, { when: now + TIMING.AUTO_NEXT_DELAY_MS });
  }
}

async function handleAutoNext() {
  await chrome.alarms.clear(ALARMS.AUTO_NEXT);
  const settings = await CQ.settings.load();
  if (settings.autoSend) {
    const lost = await locked(async () => {
      const q = await getQueue();
      const now = Date.now();
      if (isRestoreBusy(q, now)) return null;
      const it = q.find((i) => needsPickup(i, q, now));
      if (!it) return null;
      const pickups = (it.restoring.pickups || 0) + 1;
      if (pickups <= MAX_PICKUP_RETRIES) {
        it.restoring = { tabId: it.restoring.tabId, at: now, mode: 'auto', pickups };
        await saveQueue(q);
      }
      return { item: it, pickups };
    });
    if (lost && lost.pickups > MAX_PICKUP_RETRIES) {
      await giveUp(lost.item.id, null, 'not-picked-up');
    } else if (lost) {
      log.warn('restore was not picked up, opening again', { id: lost.item.id });
      await openItem(lost.item, 'auto', { pickups: lost.pickups });
    } else {
      await openNext('auto', { owedOnly: true });
    }
  }
  await scheduleAutoNext();
}

// ─────────────────────────── tabs ───────────────────────────

async function findTabFor(url) {
  const key = CQ.text.conversationKey(url);
  try {
    const tabs = await chrome.tabs.query({ url: CLAUDE_MATCH });
    return tabs.find((tb) => tb.url && CQ.text.conversationKey(tb.url) === key) || null;
  } catch (_) {
    return null;
  }
}

async function focusTab(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  try {
    // 視窗最小化時先還原，否則頁面在背景、輸入框拿不到焦點，填入可能失敗
    const win = await chrome.windows.get(tab.windowId);
    const opts = { focused: true };
    if (win && win.state === 'minimized') opts.state = 'normal';
    await chrome.windows.update(tab.windowId, opts);
  } catch (_) {}
}

async function focusOrOpen(url) {
  const tab = await findTabFor(url);
  if (tab) await focusTab(tab);
  else await chrome.tabs.create({ url, active: true });
}

async function setRestoring(id, tabId, mode, pickups = 0) {
  await locked(async () => {
    const q = await getQueue();
    const it = q.find((i) => i.id === id);
    if (!it) return;
    it.restoring = { tabId, at: Date.now(), mode, pickups };
    it.autoOwed = false;
    await saveQueue(q);
  });
}

/** 分頁已經開始處理這一則（之後由分頁負責到底，補做機制不再碰它） */
async function markRestoreStarted(id, tabId) {
  await locked(async () => {
    const q = await getQueue();
    const it = q.find((i) => i.id === id);
    if (!it || !it.restoring || it.restoring.tabId !== tabId) return;
    it.restoring.startedAt = Date.now();
    await saveQueue(q);
  });
}

/**
 * 開啟（或切換到）項目的原對話，並指派還原工作給該分頁。
 * attempt：{ retries, reopened }，由重新整理重試 / 重新開啟流程沿用，避免無限循環；
 * pickups 是補做機制重開的次數，只記在項目上。
 */
async function openItem(item, mode, attempt = {}) {
  const at = { retries: attempt.retries || 0, reopened: attempt.reopened || 0 };
  const tab = await findTabFor(item.url);
  if (tab) {
    await focusTab(tab);
    await setRestoring(item.id, tab.id, mode, attempt.pickups);
    await chrome.storage.local.set({
      [K.PENDING_RESTORE]: { itemId: item.id, tabId: tab.id, mode, at: Date.now(), ...at }
    });
    let res = null;
    try {
      res = await chrome.tabs.sendMessage(tab.id, { type: MSG.RESTORE_START, item, mode, attempt: at });
    } catch (_) {
      // content script 尚未就緒（例如擴充功能剛重新載入）→ 重新整理分頁，載入後會來領取
      log.info('content not ready, reloading tab', { id: item.id });
      await chrome.tabs.reload(tab.id);
      return;
    }
    if (res && res.ok) {
      await chrome.storage.local.remove(K.PENDING_RESTORE);
      await markRestoreStarted(item.id, tab.id);
      log.info('restore started in existing tab', { id: item.id });
    } else {
      // 分頁正在處理另一則，pendingRestore 保留，那一則結束後分頁會來領取
      log.info('tab busy, restore left pending', { id: item.id });
    }
  } else {
    const created = await chrome.tabs.create({ url: item.url, active: true });
    await setRestoring(item.id, created.id, mode, attempt.pickups);
    await chrome.storage.local.set({
      [K.PENDING_RESTORE]: { itemId: item.id, tabId: created.id, mode, at: Date.now(), ...at }
    });
    log.info('opened new tab for restore', { id: item.id });
  }
}

/**
 * 開啟下一則可送出的項目。
 * 自動模式：挑選和標記「還原中」在同一個鎖裡完成，同時有好幾個觸發來源也只會開一則；
 * 已經有項目在處理就不開，等它結束（RESTORE_DONE）或由補做機制接續。
 * owedOnly：只看還沒輪到過的項目（補做時使用）。
 */
async function openNext(mode, { owedOnly = false } = {}) {
  if (mode !== 'auto') {
    const item = (await getQueue()).find(
      (i) => i.status === STATUS.READY && !i.claim && !i.draft && !i.awaitRebind && !i.keepalive
    );
    if (item) await openItem(item, mode);
    else log.info('openNext: no ready item', { mode });
    return;
  }
  const item = await locked(async () => {
    const q = await getQueue();
    const now = Date.now();
    if (isRestoreBusy(q, now)) return null;
    const it = q.find((i) => (!owedOnly || i.autoOwed) && isAutoEligible(i, q, now));
    if (!it) return null;
    it.restoring = { tabId: null, at: now, mode };
    it.autoOwed = false;
    await saveQueue(q);
    return it;
  });
  if (item) await openItem(item, mode);
  else log.info('openNext: nothing to open', { mode });
  await scheduleAutoNext();
}

function handleTabRemoved(tabId) {
  return locked(async () => {
    const pending = await getVal(K.PENDING_RESTORE, null);
    if (pending && pending.tabId === tabId) await chrome.storage.local.remove(K.PENDING_RESTORE);
    // 送出過程中分頁被關閉 → 無法確定是否已送出，標記失敗讓使用者確認（不自動重送，避免重複）
    let q = await getQueue();
    let changed = false;
    const droppedKeepalive = [];
    for (const it of q) {
      if (it.restoring && it.restoring.tabId === tabId) {
        it.restoring = null;
        changed = true;
      }
      if (it.claim && it.claim.tabId === tabId) {
        it.claim = null;
        it.status = STATUS.FAILED;
        it.lastError = 'tab-closed-during-send';
        if (it.keepalive) droppedKeepalive.push(it);
        changed = true;
      }
    }
    if (droppedKeepalive.length) q = q.filter((i) => !droppedKeepalive.includes(i));
    if (changed) {
      log.warn('tab closed during send', { tabId });
      await saveQueue(q);
    }
    return droppedKeepalive;
  }).then((dropped) => {
    for (const it of dropped || []) keepaliveFailed(it, 'tab-closed-during-send', { notify: false });
  });
}
