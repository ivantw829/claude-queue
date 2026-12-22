/*
 * 桌面通知、用量統計與用量預警、已送出紀錄。
 * 由 service-worker.js 用 importScripts 載入。頂層宣告在各檔之間共用（classic script 同一個全域範圍）。
 */

// ─────────────────────────── notifications ───────────────────────────

async function notify(id, title, message) {
  const settings = await CQ.settings.load();
  if (!settings.notifications) return;
  try {
    await chrome.notifications.clear(id);
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title,
      message,
      priority: 2,
      requireInteraction: id === NOTIFY_READY
    });
  } catch (e) {
    log.error('notification failed', e);
  }
}

async function handleNotificationClick(id) {
  if (id === NOTIFY_READY) await openNext('manual');
  else if (id === NOTIFY_FAILED) await focusOrOpen(NEW_CHAT_URL);
  else if (id === NOTIFY_KEEPALIVE_FAILED) {
    const st = await getKeepaliveState();
    await focusOrOpen(st.conversationUrl || NEW_CHAT_URL);
  }
  else if (id === NOTIFY_SENT) {
    const st = await getVal(K.SENT_NOTICE, null);
    await focusOrOpen((st && st.url) || NEW_CHAT_URL);
  }
  else if (id === NOTIFY_UPDATE) await chrome.tabs.create({ url: CQ.version.UPDATE_GUIDE_URL });
  else if (id.startsWith(NOTIFY_AUTO_FAILED_PREFIX)) {
    const itemId = id.slice(NOTIFY_AUTO_FAILED_PREFIX.length);
    const it = (await getQueue()).find((i) => i.id === itemId);
    await focusOrOpen(it ? it.url : 'https://claude.ai/new');
  }
}

/** 用量統計：每個工作階段與每週各記一筆最高用量與碰到上限的時間（只有數字）。有變動才寫入 */
async function recordUsageStats(snap) {
  await locked(async () => {
    const now = Date.now();
    const patch = {};
    const next = CQ.session.recordUsage(await getVal(K.USAGE_STATS, []), snap, now, LIMITS.MAX_USAGE_STATS);
    if (next) patch[K.USAGE_STATS] = next;
    const weekly = CQ.session.recordWeekly(await getVal(K.USAGE_WEEKLY, []), snap, now, LIMITS.MAX_USAGE_WEEKLY);
    if (weekly) patch[K.USAGE_WEEKLY] = weekly;
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  });
}

/** 每週重置前補抓一次用量：把 alarm 設在每週重置時間前 WEEKLY_SNAPSHOT_LEAD_MS */
async function scheduleWeeklySnapshot(snap) {
  if (!snap || (snap.source !== 'api' && snap.source !== 'api+dom')) return;
  const end = snap.weekly ? Number(snap.weekly.resetsAt) || 0 : 0;
  const when = end - TIMING.WEEKLY_SNAPSHOT_LEAD_MS;
  if (!end || when <= Date.now()) return;
  const existing = await chrome.alarms.get(ALARMS.WEEKLY_SNAPSHOT);
  // resets_at 偶爾飄動幾秒，差一分鐘以內就不重設
  if (existing && Math.abs(existing.scheduledTime - when) < 60 * 1000) return;
  await chrome.alarms.create(ALARMS.WEEKLY_SNAPSHOT, { when });
  log.debug('weekly snapshot alarm scheduled', { when: new Date(when).toISOString() });
}

/**
 * 每週重置前的 alarm：向開著的 claude.ai 分頁要一次最新用量。
 * 分頁查完會自己送 USAGE_SNAPSHOT 過來，記錄由那邊處理；沒有分頁就略過，不另外開分頁。
 */
async function handleWeeklySnapshot() {
  const snap = await requestUsageFromTab();
  log.debug(snap ? 'weekly snapshot refreshed' : 'weekly snapshot skipped: no claude.ai tab answered');
}

/** 用量預警：超過門檻時通知一次（同一個重置週期內每個門檻只通知一次） */
async function checkUsageWarning(snap) {
  const settings = await CQ.settings.load();
  if (!settings.usageWarn || !settings.notifications || !settings.usageWarnLevels.length) return;
  const fire = await locked(async () => {
    const state = await getVal(K.USAGE_WARN, {});
    const r = CQ.session.warnCheck(snap, state, settings.usageWarnLevels);
    if (JSON.stringify(r.state) !== JSON.stringify(state)) await chrome.storage.local.set({ [K.USAGE_WARN]: r.state });
    return r.fire;
  });
  for (const f of fire) {
    log.info('usage warning', { bucket: f.bucket, level: f.level, pct: f.pct });
    await notify(
      NOTIFY_USAGE_WARN_PREFIX + f.bucket,
      t('notifyUsageWarnTitle', { pct: f.pct }),
      t(f.bucket === 'weekly' ? 'notifyUsageWarnWeekly' : 'notifyUsageWarnSession', {
        pct: f.pct,
        time: CQ.i18n.formatClock(f.resetsAt)
      })
    );
  }
}

/**
 * 已送出紀錄（選用，預設關閉）：送出成功後保留文字，方便之後複製或重新排隊。
 * 只在使用者打開設定時才寫入；關掉設定時整份刪除。自動重設的訊息不記。呼叫端要在 locked() 裡。
 */
async function addSentLog(item) {
  const settings = await CQ.settings.load();
  if (!settings.sentHistory || !item || item.keepalive) return;
  const text = String(item.text || '');
  const entry = {
    id: CQ.text.uuid(),
    text: text.slice(0, LIMITS.MAX_SENT_LOG_CHARS),
    truncated: text.length > LIMITS.MAX_SENT_LOG_CHARS,
    url: item.url,
    title: item.title || null,
    model: item.model || null,
    sentAt: Date.now()
  };
  const list = (await getVal(K.SENT_LOG, [])).concat(entry).slice(-LIMITS.MAX_SENT_LOG);
  await chrome.storage.local.set({ [K.SENT_LOG]: list });
}

/** 送出結果通知（選用）：自動送出成功後告訴使用者送了幾則；點通知開啟最後送出的那個對話 */
async function notifySent(url) {
  const settings = await CQ.settings.load();
  if (!settings.notifySent || !settings.notifications) return;
  const now = Date.now();
  const state = await locked(async () => {
    const prev = await getVal(K.SENT_NOTICE, null);
    const count = prev && now - prev.at < SENT_NOTICE_WINDOW_MS ? prev.count + 1 : 1;
    const next = { count, at: now, url: url || null };
    await chrome.storage.local.set({ [K.SENT_NOTICE]: next });
    return next;
  });
  await notify(NOTIFY_SENT, t('notifySentTitle'), t('notifySentBody', { count: state.count }));
}

/** 自動送出無法完成時的通知（使用者可能不在電腦前） */
async function notifyAutoFailed(item, reason) {
  const key = FAIL_REASON_KEYS[reason] || 'reasonGeneric';
  await notify(
    NOTIFY_AUTO_FAILED_PREFIX + item.id,
    t('notifyAutoFailedTitle'),
    t('notifyAutoFailedBody', { reason: t(key) })
  );
}
