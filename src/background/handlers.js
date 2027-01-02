/*
 * 訊息處理：content script、popup 與設定頁送來的每一種訊息（CQ.MSG.*）。
 * 由 service-worker.js 用 importScripts 載入。頂層宣告在各檔之間共用（classic script 同一個全域範圍）。
 */

// ─────────────────────────── 訊息處理 ───────────────────────────

const handlers = {
  async [MSG.QUEUE_ADD]({ item }) {
    const text = typeof item?.text === 'string' ? item.text : '';
    if (!text.trim()) return { ok: false, error: 'empty text' };
    if (text.length > 200000) return { ok: false, error: 'text too long' };
    const now = Date.now();
    // 定時送出：使用者指定的送出時間。到時間後仍照一般流程再確認用量，不會提早放行
    let scheduledAt = null;
    if (item.scheduledAt !== undefined && item.scheduledAt !== null) {
      scheduledAt = Number(item.scheduledAt);
      if (!(scheduledAt > now) || scheduledAt > now + LIMITS.MAX_SCHEDULE_AHEAD_MS) {
        return { ok: false, error: 'bad schedule time' };
      }
    }
    const newItem = newQueueItem({
      text,
      url: String(item.url || NEW_CHAT_URL),
      title: cleanTitle(item.title, item.url || NEW_CHAT_URL),
      createdAt: now,
      scheduledAt,
      resetAt: scheduledAt || (Number(item.resetAt) > now ? Number(item.resetAt) : now + TIMING.FALLBACK_RESET_MS),
      resetEstimated: scheduledAt ? false : !!item.resetEstimated || !(Number(item.resetAt) > now),
      reasons: scheduledAt ? ['scheduled'] : Array.isArray(item.reasons) ? item.reasons.slice(0, 5) : [],
      draft: !!item.draft,
      newChatGroup: typeof item.newChatGroup === 'string' ? item.newChatGroup.slice(0, 64) : null,
      model: knownModel(item.model),
      status: item.draft ? STATUS.READY : STATUS.WAITING
    });
    const stageIds = Array.isArray(item.attachments) ? item.attachments.filter((x) => typeof x === 'string') : [];
    if (stageIds.length > LIMITS.MAX_FILES_PER_ITEM) return { ok: false, error: 'too many attachments' };
    const saved = await locked(async () => {
      if (stageIds.length) {
        // 先把暫存的附件指向這個項目；任何一個不見了就整則不排隊（輸入框不會被清空）
        const linked = await CQ.fileStore.link(stageIds, newItem.id);
        if (!linked) return 'attachment-missing';
        newItem.attachments = linked;
      }
      const q = await getQueue();
      q.push(newItem);
      await saveQueue(q);
      // 讀回確認真的寫入成功，content script 收到 ok 才會清空輸入框
      const verify = await getQueue();
      return verify.some((i) => i.id === newItem.id && i.text === text);
    });
    if (saved === 'attachment-missing') return { ok: false, error: 'attachment-missing' };
    if (!saved) return { ok: false, error: 'storage verify failed' };
    log.info('queued', {
      id: newItem.id,
      length: text.length,
      files: newItem.attachments.length,
      bytes: newItem.attachments.reduce((n, a) => n + a.size, 0),
      resetAt: newItem.resetAt,
      draft: newItem.draft,
      group: !!newItem.newChatGroup
    });
    await scheduleResetAlarm();
    return { ok: true, item: newItem };
  },

  // 附件暫存：每次一個檔案（訊息大小有上限，不一次全部送）
  async [MSG.FILE_STAGE]({ file }) {
    const meta = file && typeof file === 'object' ? file : {};
    const data = typeof meta.data === 'string' ? meta.data : '';
    const size = Number(meta.size) || 0;
    if (!data) return { ok: false, error: 'empty' };
    if (size > LIMITS.MAX_FILE_BYTES || data.length > Math.ceil(LIMITS.MAX_FILE_BYTES / 3) * 4 + 4) {
      return { ok: false, error: 'file-too-large' };
    }
    return locked(async () => {
      if ((await CQ.fileStore.totalSize()) + size > LIMITS.MAX_TOTAL_FILE_BYTES) {
        return { ok: false, error: 'storage-full' };
      }
      const id = await CQ.fileStore.stage(
        { name: meta.name, type: meta.type, size, lastModified: meta.lastModified },
        data
      );
      return { ok: true, id };
    });
  },

  async [MSG.FILE_GET]({ id, fileId }) {
    const q = await getQueue();
    const it = q.find((i) => i.id === id);
    if (!it || !(it.attachments || []).some((a) => a.fileId === fileId)) return { ok: false, error: 'not found' };
    const rec = await CQ.fileStore.get(fileId);
    if (!rec || rec.itemId !== id) return { ok: false, error: 'missing' };
    return {
      ok: true,
      file: { name: rec.name, type: rec.type, size: rec.size, lastModified: rec.lastModified, data: rec.data }
    };
  },

  /**
   * 修改項目：text（文字）、manualOnly（這則要我確認，不自動送出）。兩個都是選填，至少要有一個。
   * manualOnly 套用到整個新對話群組（它們要依序送進同一個對話，不能一半自動一半手動）。
   */
  async [MSG.QUEUE_UPDATE]({ id, text, manualOnly }) {
    const hasText = text !== undefined;
    const hasFlag = typeof manualOnly === 'boolean';
    if (!hasText && !hasFlag) return { ok: false, error: 'nothing to update' };
    if (hasText && (typeof text !== 'string' || !text.trim())) return { ok: false, error: 'empty text' };
    if (hasText && text.length > 200000) return { ok: false, error: 'text too long' };
    return locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it) return { ok: false, error: 'not found' };
      if (it.claim) return { ok: false, error: 'sending' };
      if (hasFlag && it.keepalive) return { ok: false, error: 'not allowed' };
      if (hasText) it.text = text;
      if (hasFlag) {
        const group = it.newChatGroup ? q.filter((o) => o.newChatGroup === it.newChatGroup) : [it];
        if (group.some((o) => o.claim)) return { ok: false, error: 'sending' };
        for (const o of group) o.manualOnly = manualOnly;
      }
      await saveQueue(q);
      return { ok: true };
    }).then(async (res) => {
      // 改回自動送出、而且已經可以送 → 不用等下一次重置檢查
      if (res.ok && manualOnly === false) await continueAuto();
      return res;
    });
  },

  async [MSG.QUEUE_DELETE]({ id }) {
    await locked(async () => {
      const q = await getQueue();
      await saveQueue(q.filter((i) => i.id !== id));
    });
    log.info('deleted', { id });
    await scheduleResetAlarm();
    return { ok: true };
  },

  /** 調整順序：和相鄰的區塊交換位置（新對話群組整組一起移動）。送出中或還原中的項目不能動 */
  async [MSG.QUEUE_MOVE]({ id, dir }) {
    if (dir !== 'up' && dir !== 'down') return { ok: false, error: 'bad direction' };
    return locked(async () => {
      const q = await getQueue();
      const now = Date.now();
      const blocks = CQ.text.queueBlocks(q);
      const from = blocks.findIndex((b) => b.some((i) => i.id === id));
      if (from < 0) return { ok: false, error: 'not found' };
      const to = from + (dir === 'up' ? -1 : 1);
      if (to < 0 || to >= blocks.length) return { ok: false, error: 'edge' };
      const busy = (i) => i.claim || isRestoring(i, now) || i.awaitRebind;
      if (blocks[from].some(busy) || blocks[to].some(busy)) return { ok: false, error: 'busy' };
      [blocks[from], blocks[to]] = [blocks[to], blocks[from]];
      blocks.flat().forEach((it, idx) => (it.order = idx));
      await saveQueue(q);
      return { ok: true };
    });
  },

  /**
   * 批次操作。送出中的項目與自動重設項目一律不動。
   *   retryFailed：失敗的項目改回可送出（略過可能已送出的），然後開啟第一則
   *   deleteFailed：刪除失敗的項目
   *   clear：清空佇列
   */
  async [MSG.QUEUE_BULK]({ action }) {
    if (!['retryFailed', 'deleteFailed', 'clear'].includes(action)) return { ok: false, error: 'bad action' };
    const settings = await CQ.settings.load();
    const res = await locked(async () => {
      const q = await getQueue();
      const mine = (i) => !i.keepalive && !i.claim;
      let count = 0;
      let skipped = 0;
      if (action === 'retryFailed') {
        for (const it of q) {
          if (!mine(it) || it.status !== STATUS.FAILED) continue;
          if (UNCERTAIN_ERRORS.includes(it.lastError)) {
            skipped++;
            continue;
          }
          it.status = STATUS.READY;
          it.lastError = null;
          it.checkGaveUp = false;
          it.restoring = null;
          it.autoOwed = settings.autoSend;
          count++;
        }
        if (count) await saveQueue(q);
      } else {
        const drop = (i) => mine(i) && (action === 'clear' || i.status === STATUS.FAILED);
        const kept = q.filter((i) => !drop(i));
        count = q.length - kept.length;
        if (count) await saveQueue(kept);
      }
      return { ok: true, count, skipped };
    });
    log.info('bulk', { action, count: res.count, skipped: res.skipped });
    await scheduleResetAlarm();
    if (action === 'retryFailed' && res.count) {
      await openNext(settings.autoSend ? 'auto' : 'manual');
    }
    return res;
  },

  async [MSG.QUEUE_TRY_NOW]({ id }) {
    const item = await locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it || it.claim) return null;
      it.status = STATUS.READY;
      it.lastError = null;
      it.checkGaveUp = false;
      await saveQueue(q);
      return it;
    });
    if (!item) return { ok: false, error: 'not available' };
    await scheduleResetAlarm();
    await openItem(item, 'manual');
    return { ok: true };
  },

  async [MSG.QUEUE_CLAIM]({ id }, sender) {
    return locked(async () => {
      const sentIds = await getVal(K.SENT_IDS, []);
      if (sentIds.includes(id)) return { ok: false, reason: 'sent' };
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it) return { ok: false, reason: 'not-found' };
      if (it.status === STATUS.SENT) return { ok: false, reason: 'sent' };
      if (it.claim && Date.now() - it.claim.at < TIMING.CLAIM_TTL_MS) return { ok: false, reason: 'claimed' };
      const token = CQ.text.uuid();
      it.claim = { token, tabId: sender.tab ? sender.tab.id : null, at: Date.now() };
      it.attempts = (it.attempts || 0) + 1;
      await saveQueue(q);
      log.info('claimed', { id, attempt: it.attempts });
      return { ok: true, token };
    });
  },

  /**
   * 按下送出前的最後確認：鎖定還是這個分頁的，就延長時間。
   * 鎖定已經逾時被標成中斷、或被別的分頁取走 → 不能送。
   */
  async [MSG.QUEUE_CLAIM_RENEW]({ id, token }) {
    return locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it || !token || !it.claim || it.claim.token !== token) return { ok: false, reason: 'lost' };
      it.claim.at = Date.now();
      await saveQueue(q);
      return { ok: true };
    });
  },

  async [MSG.QUEUE_MARK_SENT]({ id, token, confidence, edited, auto }) {
    return locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (it && it.claim && it.claim.token !== token) return { ok: false, error: 'token mismatch' };
      if (it) it.status = STATUS.SENT;
      if (it && it.newChatGroup) {
        // 新對話群組的後續項目要等這一則建立的對話網址（QUEUE_REBIND）才能送
        for (const o of q) {
          if (o.id !== id && o.newChatGroup === it.newChatGroup && o.status !== STATUS.SENT) {
            o.awaitRebind = Date.now();
          }
        }
      }
      await addSentId(id);
      await saveQueue(q.filter((i) => i.id !== id)); // 送出成功才移除
      if (it) await addSentLog(it).catch((e) => log.warn('sent log failed', { error: e.message }));
      log.info('marked sent', { id, confidence, edited: !!edited, keepalive: !!(it && it.keepalive) });
      return { ok: true, keepalive: !!(it && it.keepalive), url: it ? it.url : null };
    }).then(async (res) => {
      if (res && res.keepalive) await keepaliveSent();
      else if (res && res.ok && auto) await notifySent(res.url).catch((e) => log.warn('sent notice failed', { error: e.message }));
      return res && res.ok ? { ok: true, keepalive: res.keepalive } : res;
    });
  },

  async [MSG.QUEUE_MARK_SENT_BY_TEXT]({ id, by }) {
    return locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it) return { ok: true };
      if (it.claim) return { ok: false, error: 'sending' };
      await addSentId(id);
      await saveQueue(q.filter((i) => i.id !== id));
      log.info('marked sent (manual)', { id, by });
      return { ok: true };
    });
  },

  async [MSG.QUEUE_MARK_FAILED]({ id, token, error }) {
    return locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it) return { ok: false, error: 'not found' };
      if (it.claim && it.claim.token !== token) return { ok: false, error: 'token mismatch' };
      if (it.keepalive) {
        await saveQueue(q.filter((i) => i.id !== id));
        return { ok: true, keepalive: it };
      }
      it.claim = null;
      it.restoring = null;
      it.status = STATUS.FAILED;
      it.lastError = String(error || 'unknown');
      await saveQueue(q);
      log.warn('marked failed', { id, error: it.lastError });
      return { ok: true };
    }).then(async (res) => {
      if (res && res.keepalive) {
        await keepaliveFailed(res.keepalive, error || 'unknown', { notify: true });
        return { ok: true };
      }
      return res;
    });
  },

  async [MSG.QUEUE_RELEASE]({ id, token, status, resetAt, resetEstimated }) {
    const res = await locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it) return { ok: false, error: 'not found' };
      if (it.claim && it.claim.token !== token) return { ok: false, error: 'claimed by another' };
      if (it.keepalive && status === STATUS.WAITING) {
        // 仍然已滿（例如每週上限）→ 不送，移除；等上限重置後由 alarm 再處理
        await saveQueue(q.filter((i) => i.id !== id));
        log.info('keepalive skipped: still full', { resetAt });
        return { ok: true };
      }
      it.claim = null;
      it.restoring = null;
      it.autoOwed = false;
      it.status = status === STATUS.WAITING ? STATUS.WAITING : STATUS.READY;
      if (it.status === STATUS.WAITING && Number(resetAt) > Date.now()) {
        it.resetAt = Number(resetAt);
        it.resetEstimated = !!resetEstimated;
      }
      await saveQueue(q);
      return { ok: true };
    });
    await scheduleResetAlarm();
    return res;
  },

  async [MSG.RESTORE_CHECK](_msg, sender) {
    const tabId = sender.tab && sender.tab.id;
    return locked(async () => {
      const pending = await getVal(K.PENDING_RESTORE, null);
      if (!pending || pending.tabId !== tabId) return { item: null };
      if (Date.now() - pending.at > TIMING.PENDING_RESTORE_TTL_MS) {
        await chrome.storage.local.remove(K.PENDING_RESTORE);
        return { item: null };
      }
      const q = await getQueue();
      const item = q.find((i) => i.id === pending.itemId && !i.claim && i.status !== STATUS.SENT);
      await chrome.storage.local.remove(K.PENDING_RESTORE); // 只領取一次，重新整理不會重複填入
      if (item) {
        item.restoring = { ...item.restoring, tabId, at: Date.now(), startedAt: Date.now() };
        await saveQueue(q);
      }
      return item
        ? { item, mode: pending.mode, attempt: { retries: pending.retries || 0, reopened: pending.reopened || 0 } }
        : { item: null };
    });
  },

  /**
   * 同一對話的下一則。
   * peek：只看有沒有，並替這個分頁保留到上一則的回應生成完（期間不會被補做機制或別的觸發打開）。
   * 否則直接交給這個分頁（標記還原中）。
   */
  async [MSG.RESTORE_NEXT]({ url, peek }, sender) {
    const tabId = sender.tab ? sender.tab.id : null;
    const key = CQ.text.conversationKey(url);
    const settings = await CQ.settings.load();
    const mode = settings.autoSend ? 'auto' : 'manual';
    return locked(async () => {
      const q = await getQueue();
      const now = Date.now();
      // 「還原中」標記是這個分頁自己留下的話不算
      const own = (i) => (i.restoring && i.restoring.tabId === tabId ? { ...i, restoring: null } : i);
      const item = q.find((i) => CQ.text.conversationKey(i.url) === key && isAutoEligible(own(i), q, now));
      if (!item) {
        // 保留的項目在等待期間變成不能自動送（例如改成要我確認）→ 解除保留，不擋住其他項目
        const held = q.filter((i) => i.restoring && i.restoring.waitUntil && i.restoring.tabId === tabId);
        for (const i of held) i.restoring = null;
        if (held.length) await saveQueue(q);
        return { item: null };
      }
      if (peek) {
        item.restoring = { tabId, at: now, mode, startedAt: now, waitUntil: now + TIMING.GENERATION_WAIT_MS + TIMING.GENERATION_HOLD_MARGIN_MS };
        await saveQueue(q);
        return { item: { id: item.id } };
      }
      item.restoring = { tabId, at: now, mode, startedAt: now };
      item.autoOwed = false;
      await saveQueue(q);
      return { item, mode };
    });
  },

  /** 確定還沒送出、但頁面狀態不對 → 重新整理分頁後重試（有上限） */
  async [MSG.RESTORE_RETRY]({ id, token, reason, mode, attempt }, sender) {
    const tabId = sender.tab && sender.tab.id;
    const retries = ((attempt && attempt.retries) || 0) + 1;
    if (retries > LIMITS.MAX_RESTORE_RETRIES || tabId == null) {
      const r = await giveUp(id, token, reason);
      await continueAuto();
      return { ok: false, gaveUp: r.ok };
    }
    const ok = await locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it || it.status === STATUS.SENT) return false;
      if (it.claim && it.claim.token !== token) return false;
      it.claim = null;
      it.status = STATUS.READY;
      it.restoring = { tabId, at: Date.now(), mode: mode || 'auto' };
      await saveQueue(q);
      await chrome.storage.local.set({
        [K.PENDING_RESTORE]: {
          itemId: id,
          tabId,
          mode: mode || 'auto',
          at: Date.now(),
          retries,
          reopened: (attempt && attempt.reopened) || 0
        }
      });
      return true;
    });
    if (!ok) return { ok: false };
    log.info('restore retry: reloading tab', { id, reason, retries });
    await chrome.tabs.reload(tabId);
    return { ok: true };
  },

  /** 目前分頁不是項目的原對話 → 重新開啟正確的對話（只試一次，仍不符就放棄，絕不送到別的對話） */
  async [MSG.RESTORE_REOPEN]({ id, token, mode, attempt }) {
    const reopened = ((attempt && attempt.reopened) || 0) + 1;
    if (reopened > 1) {
      const r = await giveUp(id, token, 'conversation-missing');
      await continueAuto();
      return { ok: false, gaveUp: r.ok };
    }
    const item = await locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it || it.status === STATUS.SENT) return null;
      if (it.claim && it.claim.token !== token) return null;
      it.claim = null;
      it.restoring = { tabId: null, at: Date.now(), mode: mode || 'auto' };
      it.status = STATUS.READY;
      await saveQueue(q);
      return it;
    });
    if (!item) return { ok: false };
    log.info('restore reopen in correct conversation', { id });
    await openItem(item, mode || 'auto', { retries: (attempt && attempt.retries) || 0, reopened });
    return { ok: true };
  },

  /** wholeConversation：同一對話其他可自動送的項目也一起放棄（回應一直沒生成完，換下一則也不能送） */
  async [MSG.RESTORE_GIVE_UP]({ id, token, reason, wholeConversation }) {
    if (wholeConversation) {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      const key = it && CQ.text.conversationKey(it.url);
      const now = Date.now();
      const rest = q.filter(
        (i) => i.id !== id && key && CQ.text.conversationKey(i.url) === key && isAutoEligible({ ...i, restoring: null }, q, now)
      );
      for (const i of rest) await giveUp(i.id, null, reason);
    }
    const r = await giveUp(id, token, reason);
    await continueAuto();
    return r;
  },

  /** 這個分頁的還原工作告一段落 → 自動模式繼續處理其他對話的項目 */
  async [MSG.RESTORE_DONE]() {
    await continueAuto();
    return { ok: true };
  },

  /** 新對話群組：第一則送出後建立的對話網址；url 為 null 代表沒取得 → 後續項目標失敗 */
  async [MSG.QUEUE_REBIND]({ group, url }) {
    if (!group) return { ok: false };
    const valid = typeof url === 'string' && /^https:\/\/claude\.ai\//.test(url) && !CQ.text.isNewChatUrl(url);
    const failed = await locked(async () => {
      const q = await getQueue();
      const out = [];
      for (const it of q) {
        if (it.newChatGroup !== group || it.status === STATUS.SENT) continue;
        it.awaitRebind = null;
        if (valid) {
          it.url = url;
        } else {
          it.status = STATUS.FAILED;
          it.lastError = 'new-chat-url-unknown';
          out.push(it);
        }
      }
      await saveQueue(q);
      return out;
    });
    log.info('new chat group rebound', { valid, failed: failed.length });
    for (const it of failed) await notifyAutoFailed(it, 'new-chat-url-unknown');
    return { ok: valid };
  },

  async [MSG.USAGE_SNAPSHOT]({ snapshot }) {
    if (!snapshot || typeof snapshot !== 'object') return { ok: false };
    await chrome.storage.local.set({ [K.USAGE]: snapshot });
    refreshBadge().catch(() => {});
    await recordUsageStats(snapshot).catch((e) => log.warn('usage stats failed', { error: e.message }));
    await scheduleWeeklySnapshot(snapshot).catch((e) => log.warn('weekly snapshot scheduling failed', { error: e.message }));
    await checkUsageWarning(snapshot).catch((e) => log.warn('usage warning failed', { error: e.message }));
    // 輪詢時發現已恢復 → 提早把等待中的項目標為 ready
    const trusted = ['api', 'simulated'].includes(snapshot.source);
    if (snapshot.full === false && trusted) {
      const now = Date.now();
      const q = await getQueue();
      const ids = q
        .filter((i) => i.status === STATUS.WAITING)
        // 定時送出的項目要等到指定時間，用量沒滿也不提早送
        .filter((i) => !(i.scheduledAt && i.scheduledAt > now))
        // 只因頁面提示（DOM）被擋的項目，API 未滿不代表能送（可能是模型別上限），等到預估時間再說
        .filter((i) => !(i.reasons && i.reasons.length === 1 && i.reasons[0] === 'dom') || i.resetAt <= now)
        .map((i) => i.id);
      if (ids.length) await markReady(ids, { unverified: false });
    }
    // 自動重設只看 API 的用量資料（頁面殘留的上限提示不算），讀不到 API 時也要評估（記錄原因、排程）
    await evaluateKeepalive(snapshot, 'snapshot');
    return { ok: true };
  },

  /** 自動重設：第一次在新對話送出後，記下專用對話的網址 */
  async [MSG.KEEPALIVE_BOUND]({ url }) {
    const valid = typeof url === 'string' && /^https:\/\/claude\.ai\//.test(url) && !CQ.text.isNewChatUrl(url);
    if (!valid) return { ok: false };
    await setKeepaliveState({ conversationUrl: url });
    log.info('keepalive conversation bound');
    return { ok: true };
  },

  /** 自動重設：送出前發現不用送 → 移除項目並記下原因（不算失敗，不通知） */
  async [MSG.KEEPALIVE_SKIPPED]({ id, token, reason }) {
    if (reason !== 'session-active' && reason !== 'weekly-full') return { ok: false };
    const removed = await locked(async () => {
      const q = await getQueue();
      const it = q.find((i) => i.id === id);
      if (!it || !it.keepalive || (it.claim && it.claim.token !== token)) return false;
      await saveQueue(q.filter((i) => i.id !== id));
      return true;
    });
    if (!removed) return { ok: false };
    await setKeepaliveState({ lastResult: { at: Date.now(), result: reason } });
    log.info('keepalive skipped', { reason });
    await scheduleKeepaliveAlarm(await getVal(K.USAGE, null));
    return { ok: true };
  },

  async [MSG.KEEPALIVE_MODEL_RESULT]({ ok, reason, model }) {
    const lastModelSwitch = {
      at: Date.now(),
      ok: !!ok,
      reason: typeof reason === 'string' ? reason.slice(0, 40) : null,
      model: typeof model === 'string' ? model.slice(0, 60) : null
    };
    await setKeepaliveState({ lastModelSwitch });
    log.info('keepalive model result', { ok: lastModelSwitch.ok, reason: lastModelSwitch.reason });
    return { ok: true };
  },

  async [MSG.USAGE_REFRESH_REQUEST]({ openIfMissing } = {}) {
    const snapshot = await requestUsageFromTab();
    if (snapshot) return { snapshot, noTab: false };
    if (openIfMissing) {
      const opened = await openClaudeForUsage();
      if (opened) return { snapshot: null, noTab: false, openedTab: true };
    }
    return { snapshot: null, noTab: true };
  },

  async [MSG.CLEAR_ALL]() {
    await locked(async () => {
      await chrome.storage.local.clear();
      await CQ.fileStore.clear().catch((e) => log.warn('clear attachments failed', { error: e.message }));
    });
    await chrome.alarms.clearAll();
    updateBadge([]);
    await CQ.settings.load();
    await scheduleUpdateCheck('cleared').catch(() => {});
    return { ok: true };
  },

  /** 已送出紀錄：重新排進佇列。一律是草稿（不會自動送出），紀錄本身保留 */
  async [MSG.SENT_LOG_REQUEUE]({ id }) {
    return locked(async () => {
      const entry = (await getVal(K.SENT_LOG, [])).find((e) => e.id === id);
      if (!entry) return { ok: false, error: 'not found' };
      const q = await getQueue();
      q.push(
        newQueueItem({
          text: entry.text,
          url: claudeUrlOr(entry.url),
          title: cleanTitle(entry.title, claudeUrlOr(entry.url)),
          reasons: ['requeued'],
          draft: true,
          model: knownModel(entry.model)
        })
      );
      await saveQueue(q);
      return { ok: true };
    });
  },

  async [MSG.SENT_LOG_CLEAR]() {
    await locked(() => chrome.storage.local.remove(K.SENT_LOG));
    return { ok: true };
  },

  /**
   * 匯入備份檔。
   *  - 設定：只接受認得的項目；「自動送出」「自動重設」與模擬用量維持目前的值
   *    （這兩個開關會讓擴充功能自己送出訊息，一定要使用者在設定頁親手打開並確認）。
   *  - 佇列：每則都給新的 id、設成草稿（不會自動送出）、不含附件，加在現有佇列後面。
   */
  async [MSG.DATA_IMPORT]({ data }) {
    if (!data || typeof data !== 'object' || data.app !== 'claude-queue') return { ok: false, error: 'bad-file' };
    let settingsCount = 0;
    if (data.settings && typeof data.settings === 'object') {
      const skip = ['autoSend', 'autoReset', 'debugSimulate', 'debugSimulateMinutes', 'debugSimulateUntil'];
      const patch = {};
      for (const k of Object.keys(CQ.settings.DEFAULTS)) {
        if (!skip.includes(k) && Object.prototype.hasOwnProperty.call(data.settings, k)) patch[k] = data.settings[k];
      }
      settingsCount = Object.keys(patch).length;
      if (settingsCount) await CQ.settings.update(patch);
    }
    const raw = Array.isArray(data.queue) ? data.queue.slice(0, LIMITS.MAX_IMPORT_ITEMS) : [];
    const now = Date.now();
    const items = [];
    for (const r of raw) {
      const text = r && typeof r.text === 'string' ? r.text : '';
      if (!text.trim() || text.length > 200000) continue;
      items.push(
        newQueueItem({
          text,
          url: claudeUrlOr(r.url),
          createdAt: now + items.length, // 保持檔案裡的順序
          reasons: ['imported'],
          draft: true,
          model: knownModel(r.model)
        })
      );
    }
    if (items.length) {
      await locked(async () => {
        const q = await getQueue();
        await saveQueue(q.concat(items));
      });
    }
    log.info('imported', { settings: settingsCount, items: items.length, skipped: raw.length - items.length });
    return { ok: true, settings: settingsCount, items: items.length };
  },

  /** popup 關掉提示：newer＝這個新版本不再提示；updated＝清掉「已更新到 vX」 */
  async [MSG.UPDATE_DISMISS]({ kind }) {
    if (kind === 'newer') {
      const st = await getUpdateState();
      if (st.latest) await setUpdateState({ dismissedVersion: st.latest });
    } else if (kind === 'updated') {
      await setUpdateState({ updatedFrom: null });
    }
    return { ok: true };
  },

  async [MSG.LOG]({ entry }) {
    if (entry && typeof entry === 'object') {
      logBuffer.push(entry);
      if (!logFlushTimer) logFlushTimer = setTimeout(flushLogs, 500);
    }
    return { ok: true };
  }
};
