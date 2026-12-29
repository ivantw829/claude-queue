/*
 * 攔截送出：監聽輸入框的 Enter（不含 Shift+Enter、不含輸入法選字中的 Enter）與送出按鈕點擊。
 *
 * 判斷是否攔截必須是「同步」的（preventDefault 只能在事件當下呼叫），所以：
 *   1. 同步依據：模擬狀態 → 頁面上的上限提示 → 最近一次的用量快照（每 2 分鐘輪詢，
 *      且在你聚焦輸入框時會額外刷新，讓快照在送出前盡量是新的）
 *   2. 若同步判斷為「已滿」，先擋下，再非同步重新查一次用量（最多 3 秒）：
 *      - 其實已恢復 → 不排隊，提示你再按一次送出（文字仍在輸入框）
 *      - 仍然已滿 → 存入佇列，確認存檔成功後才清空輸入框
 *   3. 用量未滿 → 完全不干涉
 *
 * 附件：輸入區有附件時，用 CQ.attachments.collect() 取得你加入的檔案，連同文字一起排隊。
 * 對不上（例如 Google Drive 附件）或超過大小限制 → 照原本行為放行並提示。沒有文字只有附件 → 不排隊。
 */
(function (root) {
  const CQ = (root.CQ = root.CQ || {});
  const log = CQ.logger.createLogger('interceptor');
  const { MSG, TIMING, STATUS } = CQ;
  const t = CQ.t;

  let allowUntil = 0;
  let handling = false;
  // 新對話群組：同一次停留在新對話頁時排入的訊息共用一個 id，之後依序送進同一個新對話
  let newChatGroup = null;

  function onNavigate() {
    newChatGroup = null;
  }

  function currentNewChatGroup() {
    if (!CQ.text.isNewChatUrl(location.href)) return null;
    if (!newChatGroup) newChatGroup = CQ.text.uuid();
    return newChatGroup;
  }

  function allowNextSend() {
    allowUntil = Date.now() + 2000;
  }

  function stop(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  /** 同步判斷：目前是否應攔截 */
  function decideSync(now = Date.now()) {
    const sim = CQ.usage.simulatedStatus(now);
    if (sim) return sim.full ? { block: true, ...pickReset(sim) } : { block: false };

    const dom = CQ.usage.detectLimitFromDom(now);
    if (dom.limited) {
      return { block: true, resetAt: dom.resetAt, estimated: dom.estimated, reasons: ['dom'] };
    }
    // 快照是所有分頁共用的：API 說還有額度、只有別的分頁上有提示時，不擋這個分頁
    // （這個分頁自己的提示上面已經看過了）
    const snap = CQ.usageState.current();
    if (snap && snap.full === true && !CQ.session.isDomOnly(snap) && (!snap.resetAt || snap.resetAt > now)) {
      return { block: true, ...pickReset(snap) };
    }
    return { block: false };
  }

  function pickReset(snap) {
    return { resetAt: snap.resetAt, estimated: !!snap.estimated, reasons: snap.fullReasons || [] };
  }

  function onKeydown(e) {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    if (!e.isTrusted) return;
    if (!CQ.selectors.closestEditor(e.target)) return;
    handleSendAttempt(e, 'enter');
  }

  function onClick(e) {
    if (!e.isTrusted) return;
    const btn = CQ.selectors.closestSendButton(e.target);
    if (!btn) return;
    handleSendAttempt(e, 'click');
  }

  // 用量已滿時 claude.ai 可能把送出按鈕設為 disabled，disabled 按鈕不會觸發 click，
  // 所以在 pointerdown 階段處理「disabled 的送出按鈕」
  function onPointerDown(e) {
    if (!e.isTrusted || e.button !== 0) return;
    const btn = CQ.selectors.closestSendButton(e.target);
    if (!btn || !(btn.disabled || btn.getAttribute('aria-disabled') === 'true')) return;
    handleSendAttempt(e, 'pointerdown-disabled');
  }

  function handleSendAttempt(e, via) {
    if (Date.now() < allowUntil) return; // 我們自己觸發的送出
    if (handling) {
      stop(e);
      return;
    }
    const decision = decideSync();
    const text = CQ.editor.getText();

    if (!decision.block) {
      if (text) trackManualSend(text);
      return; // 不干涉
    }
    if (!text) return; // 沒有文字可保存，維持原本行為

    let files = [];
    if (CQ.editor.hasAttachments()) {
      const got = CQ.attachments.collect();
      // 看得到附件卻一張卡片都數不到（選擇器對不上）→ 也當作無法保存，不排一則少了附件的訊息
      if (got.ok && !got.files.length) Object.assign(got, { ok: false, reason: 'untracked' });
      if (!got.ok) {
        log.info('attachments not queueable, letting through', { via, reason: got.reason });
        CQ.ui.toast(t(ATTACH_REASON_TOAST[got.reason] || 'toastHasAttachment'), { kind: 'warn', duration: 8000 });
        return; // 放行原本行為
      }
      files = got.files;
    }

    stop(e);
    handling = true;
    log.info('send blocked (usage full)', {
      via,
      length: text.length,
      files: files.length,
      reasons: decision.reasons
    });
    queueMessage(text, decision, files)
      .catch((err) => {
        log.error('queue message failed', err);
        CQ.ui.toast(t('toastSaveFailed'), { kind: 'error' });
      })
      .finally(() => {
        handling = false;
      });
  }

  const ATTACH_REASON_TOAST = {
    untracked: 'toastHasAttachment',
    'too-large': 'toastAttachmentTooLarge',
    'too-many': 'toastAttachmentTooMany'
  };
  const STAGE_ERROR_TOAST = { 'storage-full': 'toastAttachmentStorageFull' };

  async function queueMessage(text, decision, files = []) {
    // 送出前再查一次
    const fresh = await CQ.usageState.refresh({ timeout: TIMING.PRE_SEND_RECHECK_TIMEOUT_MS });
    if (fresh && fresh.full === false) {
      log.info('usage recovered on re-check, not queueing');
      CQ.ui.toast(t('toastUsageRecovered'), { kind: 'success' });
      return;
    }
    const d = fresh && fresh.full === true ? { ...pickReset(fresh) } : decision;
    let resetAt = d.resetAt;
    let estimated = d.estimated;
    if (!resetAt) {
      resetAt = Date.now() + TIMING.FALLBACK_RESET_MS;
      estimated = true;
    }

    const saved = await saveAndClear(text, files, { resetAt, resetEstimated: !!estimated, reasons: d.reasons || [] });
    if (!saved) return;
    const clock = CQ.i18n.formatClock(saved.resetAt);
    CQ.ui.toast(
      (files.length
        ? t('toastQueuedWithFiles', { time: clock, count: files.length })
        : t('toastQueued', { time: clock })) + (saved.resetEstimated ? t('estimatedSuffix') : ''),
      { kind: 'info', duration: 8000 }
    );
  }

  /**
   * 把文字（與附件）存進佇列，確認存檔成功後才清空輸入框。失敗時自己顯示提示並回傳 null。
   * fields：QUEUE_ADD 的其他欄位（resetAt、reasons、scheduledAt…）
   * @returns {Promise<object|null>} 存好的佇列項目
   */
  async function saveAndClear(text, files, fields) {
    // 附件先交給 SW 暫存（失敗就不排隊，輸入框與附件都保持原樣）
    let stageIds = [];
    if (files.length) {
      const staged = await CQ.attachments.stageAll(files);
      if (staged.error) {
        log.warn('stage attachments failed', { error: staged.error });
        CQ.ui.toast(t(STAGE_ERROR_TOAST[staged.error] || 'toastAttachmentSaveFailed'), {
          kind: 'error',
          duration: 8000
        });
        return null;
      }
      stageIds = staged.ids;
    }

    const res = await CQ.bg.send(MSG.QUEUE_ADD, {
      item: {
        text,
        url: location.href,
        title: CQ.text.conversationTitle(document.title),
        newChatGroup: currentNewChatGroup(),
        attachments: stageIds,
        // 排隊當下選的模型（讀不到就不記）；還原時切回去
        model: CQ.settings.get().restoreModel ? CQ.model.current() : null,
        ...fields
      }
    });
    if (!res || !res.ok || !res.item) {
      CQ.ui.toast(t('toastSaveFailed'), { kind: 'error' });
      return null;
    }

    // 已確認存檔成功，才清空輸入框；若等待期間內容被改過，就不清空
    if (CQ.text.sameText(CQ.editor.getText(), text)) {
      const cleared = await CQ.editor.clear();
      if (!cleared) CQ.ui.toast(t('toastClearFailed'), { kind: 'warn' });
    } else {
      CQ.ui.toast(t('toastEditorChangedNotCleared'), { kind: 'warn' });
    }
    // 附件也移除（等待期間附件數被改過就不動）
    if (files.length) {
      const removed = CQ.attachments.count() === files.length && (await CQ.attachments.removeAll());
      if (!removed) CQ.ui.toast(t('toastAttachmentsNotRemoved'), { kind: 'warn', duration: 8000 });
    }
    return res.item;
  }

  /**
   * 定時送出（由 popup 觸發）：把輸入框裡的訊息排到指定時間，用量沒滿也可以用。
   * 到時間後走的流程和額度重置後一樣（再確認用量 → 確認列或自動送出），不會提早送，也不會繞過上限。
   * @returns {Promise<{ok: boolean, error?: 'busy'|'empty'|'attachments'|'save-failed', resetAt?: number}>}
   */
  async function scheduleFromEditor(at) {
    if (handling) return { ok: false, error: 'busy' };
    const text = CQ.editor.getText();
    if (!text) return { ok: false, error: 'empty' };
    let files = [];
    if (CQ.editor.hasAttachments()) {
      const got = CQ.attachments.collect();
      if (!got.ok || !got.files.length) return { ok: false, error: 'attachments' };
      files = got.files;
    }
    handling = true;
    try {
      const saved = await saveAndClear(text, files, {
        scheduledAt: Number(at),
        resetAt: Number(at),
        resetEstimated: false,
        reasons: ['scheduled']
      });
      if (!saved) return { ok: false, error: 'save-failed' };
      log.info('scheduled', { length: text.length, files: files.length });
      CQ.ui.toast(t('toastScheduled', { time: CQ.i18n.formatClock(saved.resetAt) }), { kind: 'info', duration: 8000 });
      return { ok: true, resetAt: saved.resetAt };
    } catch (err) {
      log.error('schedule failed', err);
      return { ok: false, error: 'save-failed' };
    } finally {
      handling = false;
    }
  }

  /** 你在額度可用時手動送出了與佇列中相同的內容 → 確認送出後將該項目標記為已送出 */
  function trackManualSend(text) {
    const key = CQ.text.conversationKey(location.href);
    const match = CQ.queueCache
      .get()
      .find(
        (it) =>
          it.status !== STATUS.SENT &&
          !it.claim &&
          CQ.text.conversationKey(it.url) === key &&
          CQ.text.sameText(it.text, text)
      );
    if (!match) return;
    const before = CQ.sender.snapshotMessages();
    CQ.sender.detectSent(text, before).then((r) => {
      if (!r.ok) return;
      log.info('manual send of queued text detected', { id: match.id });
      CQ.bg
        .send(MSG.QUEUE_MARK_SENT_BY_TEXT, { id: match.id, by: 'manual' })
        .then(() => CQ.ui.toast(t('toastManualSendDetected'), { kind: 'success' }))
        .catch(() => {});
    });
  }

  function install() {
    // capture 階段掛在 window：會在 claude.ai（React 掛在 root）處理之前執行
    window.addEventListener('keydown', onKeydown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick, true);
    log.debug('interceptor installed');
  }

  // _handleSendAttempt：測試頁用（合成的鍵盤事件不是 isTrusted）
  CQ.interceptor = { install, allowNextSend, decideSync, onNavigate, scheduleFromEditor, _handleSendAttempt: handleSendAttempt };
})(globalThis);
