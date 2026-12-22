/*
 * 自動重設（keepalive）：工作階段結束後送出一則短訊息。
 * 要不要送由 CQ.session.keepaliveCheck() 判斷（src/shared/session.js）。
 *
 * 由 service-worker.js 用 importScripts 載入。頂層宣告在各檔之間共用（classic script 同一個全域範圍）。
 */

// ─────────────────────────── 自動重設（keepalive） ───────────────────────────
//
// claude.ai 的 5 小時工作階段在送出第一則訊息時才開始倒數。工作階段結束後如果沒人送訊息，
// 就會一直停在「歸零」。開啟「自動重設」後，工作階段一結束就送出一則短訊息（預設 Hello World!）
// 到一個固定的專用對話，讓下一個工作階段馬上開始倒數。
// 送出本身沿用佇列的自動送出流程（keepalive 項目），所以一樣有 claim、對話確認、用量再確認等保護。

let kaChain = Promise.resolve();
async function getKeepaliveState() {
  return {
    conversationUrl: null,
    lastAttemptAt: 0,
    lastSentAt: 0,
    lastError: null,
    failCount: 0,
    ...((await getVal(K.KEEPALIVE, null)) || {})
  };
}
function setKeepaliveState(patch) {
  const p = kaChain.then(async () => {
    const next = { ...(await getKeepaliveState()), ...patch };
    await chrome.storage.local.set({ [K.KEEPALIVE]: next });
    return next;
  });
  kaChain = p.catch(() => {});
  return p;
}

/**
 * 自動重設的狀態判斷（CQ.session.keepaliveCheck，只看 API，不看頁面上的上限提示）。
 * 結果寫進 keepalive.lastCheck，就算沒開 debug log，也能在設定頁看到最後一次檢查的結論。
 */
function keepaliveOpts() {
  return CQ.session.keepaliveOptions(CQ.settings.get());
}
function checkKeepalive(snap, state, now = Date.now()) {
  return CQ.session.keepaliveCheck(snap, state, now, keepaliveOpts());
}

async function recordCheck(why, result, extra = {}) {
  await setKeepaliveState({ lastCheck: { at: Date.now(), why, result, ...extra } });
  log.info('keepalive check', { why, result, ...extra });
}

async function scheduleKeepaliveAlarm(snap) {
  const settings = await CQ.settings.load();
  if (!settings.autoReset) {
    await chrome.alarms.clear(ALARMS.KEEPALIVE);
    return;
  }
  const state = await getKeepaliveState();
  const now = Date.now();
  const c = checkKeepalive(snap, state, now);
  let when = null;
  if (c.result === 'session-active' || c.result === 'recently-sent') {
    when = c.endAt + TIMING.KEEPALIVE_BUFFER_MS;
  } else if (c.result === 'weekly-full' || c.result === 'weekly-threshold') {
    // 每週上限已滿（或超過設定的門檻）→ 等它重置後再看（不知道時間就每小時看一次）
    when = c.endAt ? c.endAt + TIMING.KEEPALIVE_BUFFER_MS : now + 60 * 60 * 1000;
  } else if (c.result === 'outside-window') {
    when = c.endAt;
  } else if (c.result === 'no-usage-data' && state.lastKnownEnd > now) {
    // 讀不到用量，但知道上一個工作階段何時結束 → 到時候再看
    when = state.lastKnownEnd + TIMING.KEEPALIVE_BUFFER_MS;
  } else if (state.failCount < KEEPALIVE_MAX_FAILS) {
    // 已歸零但這次還不能送（冷卻中、佇列正在送…），或讀不到用量 → 稍後再檢查
    when = Math.max(state.lastAttemptAt + TIMING.KEEPALIVE_COOLDOWN_MS, now + 60 * 1000);
  }
  if (!when) {
    await chrome.alarms.clear(ALARMS.KEEPALIVE);
    return;
  }
  // 排到的時間不在設定的時段內 → 改排到時段開始（時段外不需要一直醒來檢查）
  const win = CQ.session.windowState(keepaliveOpts(), when);
  if (!win.inside) when = win.nextStart;
  const existing = await chrome.alarms.get(ALARMS.KEEPALIVE);
  if (!existing || Math.abs(existing.scheduledTime - when) > 1000) {
    await chrome.alarms.create(ALARMS.KEEPALIVE, { when });
    log.info('keepalive alarm scheduled', { when: new Date(when).toISOString(), result: c.result });
  }
}

/**
 * 把自動重設訊息加進佇列並開啟專用對話。回傳結果字串（寫進 lastCheck）。
 * unverified：沒有 API 用量資料可以確認（沒有開著的分頁，或端點讀取失敗）→ 交給頁面再確認
 * force：略過冷卻（專用對話被刪除、改開新對話時）
 */
async function triggerKeepalive(why, { unverified = false, force = false } = {}) {
  const settings = await CQ.settings.load();
  if (!settings.autoReset) return 'disabled';
  const state = await getKeepaliveState();
  const now = Date.now();
  if (state.failCount >= KEEPALIVE_MAX_FAILS) return 'paused';
  // 沒有 API 資料時不會經過 keepaliveCheck 的時段判斷，在這裡再擋一次
  if (!CQ.session.windowState(keepaliveOpts(), now).inside) return 'outside-window';
  if (!force && now - state.lastAttemptAt < TIMING.KEEPALIVE_COOLDOWN_MS) return 'cooldown';

  const item = await locked(async () => {
    const q = await getQueue();
    if (q.some((i) => i.keepalive)) return 'already-queued';
    // 佇列的訊息正在送（或開著自動送出且有可送的訊息）→ 那則訊息本身就會開始新的工作階段
    if (q.some((i) => i.claim || isRestoring(i, now))) return 'queue-busy';
    if (settings.autoSend && q.some((i) => isAutoEligible(i, q, now))) return 'queue-busy';
    const it = {
      id: CQ.text.uuid(),
      text: settings.autoResetText,
      url: state.conversationUrl || NEW_CHAT_URL,
      createdAt: now,
      resetAt: now,
      resetEstimated: false,
      reasons: [],
      keepalive: true,
      draft: false,
      newChatGroup: null,
      status: STATUS.READY,
      attempts: 0,
      lastError: null,
      claim: null,
      restoring: { tabId: null, at: now, mode: 'auto' }
    };
    q.push(it);
    await saveQueue(q);
    return it;
  });
  if (typeof item === 'string') return item;
  await setKeepaliveState({ lastAttemptAt: now });
  log.info('keepalive triggered', { why, unverified, newChat: !state.conversationUrl });
  await openItem(item, 'auto');
  return 'triggered';
}

/** 沒有 API 資料時，只有在「知道上一個工作階段已經結束、而且之後沒送過」時才送 */
function knownEndedWithoutApi(state, now) {
  if (state.lastKnownEnd && state.lastKnownEnd > now) return false; // 工作階段還在進行
  if (state.lastSentAt && state.lastSentAt + TIMING.SESSION_LENGTH_MS > now) return false; // 剛送過
  return true;
}

async function evaluateKeepalive(snap, why) {
  const settings = await CQ.settings.load();
  if (!settings.autoReset) return;
  const now = Date.now();
  let state = await getKeepaliveState();
  const c = checkKeepalive(snap, state, now);

  if (c.result === 'session-active') {
    // 記下工作階段結束時間（之後讀不到用量時用來判斷）；你自己用了 Claude → 清掉連續失敗次數
    const patch = {};
    if (state.lastKnownEnd !== c.endAt) patch.lastKnownEnd = c.endAt;
    if (state.failCount) patch.failCount = 0;
    if (Object.keys(patch).length) state = await setKeepaliveState(patch);
  }

  let result = c.result;
  if (c.idle) {
    result = await triggerKeepalive(why);
  } else if (c.result === 'no-usage-data' && state.lastKnownEnd && knownEndedWithoutApi(state, now)) {
    // 用量端點讀取失敗，但上一個工作階段確定已經結束 → 開啟對話，由頁面再確認
    result = await triggerKeepalive(why, { unverified: true });
  }
  await recordCheck(why, result, c.endAt ? { endAt: c.endAt } : {});
  await scheduleKeepaliveAlarm(snap);
}

async function handleKeepaliveAlarm() {
  const settings = await CQ.settings.load();
  if (!settings.autoReset) return;
  // 分頁查詢用量時也會回報 USAGE_SNAPSHOT（同樣會評估）；重複觸發由「佇列中已有自動重設項目」擋下
  const snap = await requestUsageFromTab();
  log.info('keepalive alarm', { hasTab: !!snap });
  if (snap) {
    await evaluateKeepalive(snap, 'alarm');
    return;
  }
  // 沒有可以查詢的 claude.ai 分頁（沒開、被凍結或被 Chrome 的記憶體節省功能丟棄）
  // → 直接開啟專用對話，頁面載入後會再確認工作階段是否真的歸零
  const state = await getKeepaliveState();
  const result = knownEndedWithoutApi(state, Date.now())
    ? await triggerKeepalive('alarm-no-tab', { unverified: true })
    : 'session-active';
  await recordCheck('alarm-no-tab', result);
  await scheduleKeepaliveAlarm(await getVal(K.USAGE, null));
}

async function keepaliveSent() {
  await setKeepaliveState({ lastSentAt: Date.now(), lastError: null, failCount: 0 });
  log.info('keepalive sent');
  await scheduleKeepaliveAlarm(await getVal(K.USAGE, null));
}

async function keepaliveFailed(item, reason, { notify: shouldNotify }) {
  reason = String(reason || 'unknown');
  if (reason === 'conversation-missing') {
    // 專用對話不見了（被刪除）→ 忘記它，改開新對話再試一次
    await setKeepaliveState({ conversationUrl: null, lastError: reason });
    log.warn('keepalive conversation missing, retrying in a new chat');
    if (!CQ.text.isNewChatUrl(item.url)) {
      await triggerKeepalive('conversation-missing', { unverified: true, force: true });
      return;
    }
  }
  const st = await setKeepaliveState({
    lastError: reason,
    failCount: (await getKeepaliveState()).failCount + 1
  });
  log.warn('keepalive failed', { reason, failCount: st.failCount });
  if (shouldNotify || st.failCount >= KEEPALIVE_MAX_FAILS) {
    const key = FAIL_REASON_KEYS[reason] || 'reasonGeneric';
    await notify(
      NOTIFY_KEEPALIVE_FAILED,
      t('notifyKeepaliveFailedTitle'),
      t(st.failCount >= KEEPALIVE_MAX_FAILS ? 'notifyKeepalivePausedBody' : 'notifyKeepaliveFailedBody', {
        reason: t(key)
      })
    );
  }
  await scheduleKeepaliveAlarm(await getVal(K.USAGE, null));
}

async function onKeepaliveToggled(enabled) {
  if (!enabled) {
    await chrome.alarms.clear(ALARMS.KEEPALIVE);
    await locked(async () => {
      const q = await getQueue();
      const kept = q.filter((i) => !i.keepalive || i.claim);
      if (kept.length !== q.length) await saveQueue(kept);
    });
    log.info('keepalive disabled');
    return;
  }
  await setKeepaliveState({ failCount: 0, lastError: null });
  log.info('keepalive enabled');
  const snap = await requestUsageFromTab();
  if (snap) await evaluateKeepalive(snap, 'enabled');
  else await scheduleKeepaliveAlarm(await getVal(K.USAGE, null));
}
