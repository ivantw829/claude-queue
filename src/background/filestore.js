/*
 * 佇列附件的檔案存放（只有 service worker 使用）。
 *
 * 為什麼用 IndexedDB：chrome.storage.local 沒有 unlimitedStorage 權限時只有 10MB，
 * 放不下圖片或 PDF。擴充功能自己的 IndexedDB 不需要額外權限，資料只在這台電腦上。
 *
 * 流程：
 *   1. content script 逐一把檔案送來（FILE_STAGE）→ stage()，先存成「暫存」（itemId = null）
 *   2. QUEUE_ADD 成功建立項目時 link()，把暫存檔案指向該項目
 *   3. 每次寫入佇列後 gc()：刪掉項目已不在佇列的檔案，以及太久沒被連結的暫存
 *
 * 檔案內容以 base64 字串保存（content script 與 SW 之間只能傳 JSON），
 * 讀取時原樣交回，由 content script 還原成 File。
 *
 * 內容和中繼資料分開放：files 放完整紀錄，meta 只放檔名、大小、屬於哪個項目。
 * 清理與計算總量每次寫入佇列都會跑，只讀 meta，不必把幾十 MB 的內容讀進記憶體。
 * itemId 以 meta 為準（連結時只改 meta）。第 1 版沒有 meta，升級時從 files 補建。
 */
(function (root) {
  const CQ = (root.CQ = root.CQ || {});

  const DB_NAME = 'cq-files';
  const DB_VERSION = 2;
  const DATA = 'files';
  const META = 'meta';
  const STAGE_TTL_MS = 60 * 60 * 1000; // 暫存超過 1 小時沒被連結就刪除

  const metaOf = ({ data, ...meta }) => meta;

  // ─────────── 後端：IndexedDB ───────────
  function idbBackend(dbName = DB_NAME) {
    let dbp = null;
    function upgrade(req, oldVersion) {
      const db = req.result;
      if (!db.objectStoreNames.contains(DATA)) db.createObjectStore(DATA, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
      if (oldVersion !== 1) return;
      const meta = req.transaction.objectStore(META);
      const cursor = req.transaction.objectStore(DATA).openCursor();
      cursor.onsuccess = () => {
        const cur = cursor.result;
        if (!cur) return;
        meta.put(metaOf(cur.value));
        cur.continue();
      };
    }
    function open() {
      if (dbp) return dbp;
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName, DB_VERSION);
        req.onupgradeneeded = (e) => upgrade(req, e.oldVersion);
        req.onsuccess = () => {
          const db = req.result;
          // 之後的版本要升級資料庫時，不擋住它
          db.onversionchange = () => {
            db.close();
            dbp = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          dbp = null;
          reject(req.error);
        };
      });
      return dbp;
    }
    /** 在一個 transaction 裡執行 fn({ files, meta })，完成後回傳 fn 的結果 */
    function run(mode, names, fn) {
      return open().then(
        (db) =>
          new Promise((resolve, reject) => {
            const tx = db.transaction(names, mode);
            const stores = {};
            for (const n of names) stores[n] = tx.objectStore(n);
            let result;
            Promise.resolve(fn(stores)).then((v) => (result = v), reject);
            tx.oncomplete = () => resolve(result);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
          })
      );
    }
    const reqP = (req) => new Promise((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    return {
      put: (rec) =>
        run('readwrite', [DATA, META], (s) => {
          s[DATA].put(rec);
          s[META].put(metaOf(rec));
        }),
      get: (id) =>
        run('readonly', [DATA, META], async (s) => {
          const [rec, meta] = await Promise.all([reqP(s[DATA].get(id)), reqP(s[META].get(id))]);
          return rec && meta ? { ...rec, ...meta } : null;
        }),
      link: (ids, itemId) =>
        run('readwrite', [META], async (s) => {
          const metas = await Promise.all(ids.map((id) => reqP(s[META].get(id))));
          if (metas.some((m) => !m || m.itemId)) return null;
          return metas.map((m) => {
            const linked = { ...m, itemId };
            s[META].put(linked);
            return linked;
          });
        }),
      delete: (ids) =>
        run('readwrite', [DATA, META], (s) => {
          for (const id of ids) {
            s[DATA].delete(id);
            s[META].delete(id);
          }
        }),
      clear: () =>
        run('readwrite', [DATA, META], (s) => {
          s[DATA].clear();
          s[META].clear();
        }),
      listMeta: () => run('readonly', [META], (s) => reqP(s[META].getAll()))
    };
  }

  // ─────────── 後端：記憶體（Node 測試環境沒有 indexedDB） ───────────
  function memoryBackend() {
    const m = new Map();
    const copy = (v) => (v ? { ...v } : null);
    return {
      _map: m,
      async put(rec) {
        m.set(rec.id, copy(rec));
      },
      async get(id) {
        return copy(m.get(id));
      },
      async link(ids, itemId) {
        const recs = ids.map((id) => m.get(id));
        if (recs.some((r) => !r || r.itemId)) return null;
        for (const r of recs) r.itemId = itemId;
        return recs.map(metaOf);
      },
      async delete(ids) {
        ids.forEach((id) => m.delete(id));
      },
      async clear() {
        m.clear();
      },
      async listMeta() {
        return Array.from(m.values()).map(metaOf);
      }
    };
  }

  let backend = typeof indexedDB === 'undefined' ? memoryBackend() : idbBackend();

  function newId() {
    return CQ.text && CQ.text.uuid ? CQ.text.uuid() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  /** 存一個暫存檔案，回傳 id */
  async function stage(meta, data, now = Date.now()) {
    const rec = {
      id: newId(),
      itemId: null,
      stagedAt: now,
      name: String(meta.name || 'file').slice(0, 255),
      type: String(meta.type || 'application/octet-stream').slice(0, 128),
      size: Number(meta.size) || 0,
      lastModified: Number(meta.lastModified) || now,
      data
    };
    await backend.put(rec);
    return rec.id;
  }

  /**
   * 把暫存檔案連結到佇列項目。任何一個不存在或已被連結 → 全部不動，回傳 null。
   * @returns {Promise<Array<{fileId,name,type,size}>|null>}
   */
  async function link(stageIds, itemId) {
    const recs = await backend.link(stageIds, itemId);
    return recs && recs.map((r) => ({ fileId: r.id, name: r.name, type: r.type, size: r.size }));
  }

  async function get(id) {
    return backend.get(id);
  }

  async function totalSize() {
    return (await backend.listMeta()).reduce((s, r) => s + (r.size || 0), 0);
  }

  /** 刪除不屬於 keepItemIds 的檔案，以及逾時的暫存。回傳刪除的數量 */
  async function gc(keepItemIds, now = Date.now()) {
    const keep = new Set(keepItemIds);
    const drop = (await backend.listMeta())
      .filter((r) => (r.itemId ? !keep.has(r.itemId) : now - (r.stagedAt || 0) > STAGE_TTL_MS))
      .map((r) => r.id);
    if (drop.length) await backend.delete(drop);
    return drop.length;
  }

  async function clear() {
    await backend.clear();
  }

  CQ.fileStore = {
    stage,
    link,
    get,
    gc,
    totalSize,
    clear,
    STAGE_TTL_MS,
    memoryBackend,
    idbBackend,
    useBackend(b) {
      backend = b;
    },
    _backend: () => backend
  };
})(globalThis);
