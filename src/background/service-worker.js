/*
 * Service worker：佇列的唯一寫入者、重置排程（chrome.alarms）、桌面通知、分頁協調。
 *
 * 所有佇列異動都經過這裡並用 promise 串列（mutex）序列化，
 * 避免多個 claude.ai 分頁與 popup 同時讀寫 chrome.storage 造成覆蓋或重複送出。
 *
 * 這個檔案只負責載入、啟動時重建狀態，以及註冊事件監聽；各功能在 src/background/ 的其他檔案。
 */
importScripts(
  '/src/shared/constants.js',
  '/src/shared/i18n.js',
  '/src/shared/settings.js',
  '/src/shared/logger.js',
  '/src/shared/text.js',
  '/src/shared/session.js',
  '/src/shared/version.js',
  '/src/background/filestore.js',
  '/src/background/core.js',
  '/src/background/notices.js',
  '/src/background/reset.js',
  '/src/background/dispatch.js',
  '/src/background/keepalive.js',
  '/src/background/update.js',
  '/src/background/handlers.js'
);

// ─────────────────────────── reconcile（啟動時重建） ───────────────────────────

async function reconcile() {
  await locked(async () => {
    const q = await getQueue();
    const now = Date.now();
    let changed = false;
    for (const it of q) {
      if (it.keepalive && !it.claim && now - it.createdAt > KEEPALIVE_STALE_MS) {
        // 自動重設項目一直沒被分頁領取（例如分頁載入失敗）→ 移除，之後再試
        it.status = STATUS.SENT; // 下面的過濾會移除
        changed = true;
        continue;
      }
      if (it.claim && now - it.claim.at > TIMING.CLAIM_TTL_MS) {
        it.claim = null;
        it.status = STATUS.FAILED;
        it.lastError = 'send-interrupted';
        changed = true;
      }
      if (it.awaitRebind && now - it.awaitRebind > AWAIT_REBIND_TTL_MS) {
        // 新對話群組的第一則送出後，一直沒回報新對話網址 → 不確定要送去哪，不冒險
        it.awaitRebind = null;
        it.status = STATUS.FAILED;
        it.lastError = 'new-chat-url-unknown';
        changed = true;
      }
    }
    // 自動重設項目送出中斷 → 直接移除（不留下失敗的內部訊息）
    const kept = q.filter((i) => i.status !== STATUS.SENT && !(i.keepalive && i.status === STATUS.FAILED));
    if (kept.length !== q.length) changed = true;
    if (changed) await saveQueue(kept);
    else {
      updateBadge(q);
      await gcFiles(q); // 清掉逾時的暫存附件
    }

    const pending = await getVal(K.PENDING_RESTORE, null);
    if (pending && now - pending.at > TIMING.PENDING_RESTORE_TTL_MS) {
      await chrome.storage.local.remove(K.PENDING_RESTORE);
    }
  });
  await scheduleResetAlarm();
  await scheduleAutoNext();
  const usage = await getVal(K.USAGE, null);
  await scheduleKeepaliveAlarm(usage);
  await scheduleWeeklySnapshot(usage).catch((e) => log.warn('weekly snapshot scheduling failed', { error: e.message }));
  scheduleUpdateCheck().catch((e) => log.error('update check scheduling failed', e));
}

// ─────────────────────────── 事件監聽 ───────────────────────────

chrome.runtime.onInstalled.addListener((details) => {
  handleInstalled(details).catch((e) => log.error('install handling failed', e));
  reconcile();
});
chrome.runtime.onStartup.addListener(() => reconcile()); // 瀏覽器重啟後 alarms 可能遺失 → 依佇列重建
chrome.notifications.onClicked.addListener((id) => {
  chrome.notifications.clear(id);
  handleNotificationClick(id).catch((e) => log.error('notification click failed', e));
});
chrome.tabs.onRemoved.addListener((tabId) => {
  handleTabRemoved(tabId).catch((e) => log.error('tab removed handling failed', e));
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARMS.RESET_CHECK) {
    handleResetCheck().catch((e) => log.error('reset check failed', e));
  } else if (alarm.name === ALARMS.AUTO_NEXT) {
    handleAutoNext().catch((e) => log.error('auto next failed', e));
  } else if (alarm.name === ALARMS.KEEPALIVE) {
    handleKeepaliveAlarm().catch((e) => log.error('keepalive alarm failed', e));
  } else if (alarm.name === ALARMS.UPDATE_CHECK) {
    checkForUpdate('alarm').catch((e) => log.error('update check failed', e));
  } else if (alarm.name === ALARMS.BADGE) {
    refreshBadge().catch(() => {});
  } else if (alarm.name === ALARMS.WEEKLY_SNAPSHOT) {
    handleWeeklySnapshot().catch((e) => log.error('weekly snapshot failed', e));
  }
});

// 設定頁開關「自動重設」
chrome.storage.onChanged.addListener((changes, area) => {
  const ch = area === 'local' && changes[K.SETTINGS];
  if (!ch) return;
  if ((ch.oldValue && ch.oldValue.badgeMode) !== (ch.newValue && ch.newValue.badgeMode)) {
    refreshBadge().catch(() => {});
  }
  // 設定頁開關「自動檢查新版本」：打開時馬上查一次
  const updBefore = !ch.oldValue || ch.oldValue.updateCheck !== false;
  const updAfter = !ch.newValue || ch.newValue.updateCheck !== false;
  if (updBefore !== updAfter) {
    (updAfter ? checkForUpdate('enabled').then(() => scheduleUpdateCheck('enabled')) : scheduleUpdateCheck()).catch((e) =>
      log.error('update toggle failed', e)
    );
  }
  // 關掉「保留已送出的訊息」→ 馬上刪除整份紀錄
  if (ch.oldValue && ch.oldValue.sentHistory && !(ch.newValue && ch.newValue.sentHistory)) {
    locked(() => chrome.storage.local.remove(K.SENT_LOG)).catch(() => {});
  }
  const before = !!(ch.oldValue && ch.oldValue.autoReset);
  const after = !!(ch.newValue && ch.newValue.autoReset);
  if (before === after) {
    // 改了時段或每週門檻 → 依新設定重新評估（可能現在就該送，或要改排時間）
    const keys = ['autoResetWindow', 'autoResetFrom', 'autoResetTo', 'autoResetWeeklyMax'];
    if (after && keys.some((k) => (ch.oldValue || {})[k] !== (ch.newValue || {})[k])) {
      CQ.settings
        .load()
        .then(async () => {
          const snap = await getVal(K.USAGE, null);
          if (snap) await evaluateKeepalive(snap, 'settings');
          else await scheduleKeepaliveAlarm(null);
        })
        .catch((e) => log.error('keepalive reschedule failed', e));
    }
    return;
  }
  onKeepaliveToggled(after).catch((e) => log.error('keepalive toggle failed', e));
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const handler = msg && handlers[msg.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(msg, sender))
    .then((res) => sendResponse(res))
    .catch((e) => {
      log.error(`handler ${msg.type} failed`, e);
      sendResponse({ error: e.message || String(e) });
    });
  return true; // 非同步回應
});

// SW 每次被喚醒都做一次輕量檢查（確保 alarms 存在、清掉逾時鎖定）
reconcile().catch((e) => log.error('reconcile failed', e));
