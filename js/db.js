// IndexedDB 儲存層（之後改接主機時，只要換掉這一層）
const DB_NAME = 'site-diary';
const DB_VER = 3; // v2：新增照片；v3：新增監造報表
const STORES = ['cases', 'versions', 'changes', 'meta', 'photos', 'reports'];
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cases')) db.createObjectStore('cases', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('versions')) {
        const s = db.createObjectStore('versions', { keyPath: 'id' });
        s.createIndex('caseId', 'caseId');
      }
      if (!db.objectStoreNames.contains('changes')) {
        const s = db.createObjectStore('changes', { keyPath: 'id' });
        s.createIndex('caseId', 'caseId');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      // 照片：id＝照片內容的 SHA-256，{ id, caseId, bytes(ArrayBuffer), type, w, h, createdAt }
      if (!db.objectStoreNames.contains('photos')) {
        const s = db.createObjectStore('photos', { keyPath: 'id' });
        s.createIndex('caseId', 'caseId');
        s.createIndex('createdAt', 'createdAt');
      }
      // 監造報表（只存在監造手機）：id＝caseId|date|version
      if (!db.objectStoreNames.contains('reports')) {
        const s = db.createObjectStore('reports', { keyPath: 'id' });
        s.createIndex('caseId', 'caseId');
      }
    };
    req.onblocked = () => reject(new Error('資料庫需要升級，請關閉其他開著的施工日誌分頁後重新開啟'));
    req.onsuccess = () => {
      const d = req.result;
      d.onversionchange = () => d.close(); // 讓新版 App 能升級
      resolve(d);
    };
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve(fn(t)).then((r) => { result = r; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const db = {
  async get(store, key) {
    return tx([store], 'readonly', (t) => wrap(t.objectStore(store).get(key)));
  },
  async all(store) {
    return tx([store], 'readonly', (t) => wrap(t.objectStore(store).getAll()));
  },
  async byCase(store, caseId) {
    return tx([store], 'readonly', (t) => wrap(t.objectStore(store).index('caseId').getAll(caseId)));
  },
  async put(store, value) {
    return tx([store], 'readwrite', (t) => wrap(t.objectStore(store).put(value)));
  },
  // 多筆一次寫入（同一交易，全有或全無）
  async putMany(entries) {
    const stores = [...new Set(entries.map((e) => e[0]))];
    if (!stores.length) return;
    return tx(stores, 'readwrite', (t) => {
      for (const [store, value] of entries) t.objectStore(store).put(value);
    });
  },
  async keys(store) {
    return tx([store], 'readonly', (t) => wrap(t.objectStore(store).getAllKeys()));
  },
  // 建立時間早於 iso 的照片 id（只取 key，不載入照片內容）
  async photoKeysBefore(iso) {
    return tx(['photos'], 'readonly', (t) => wrap(t.objectStore('photos').index('createdAt').getAllKeys(IDBKeyRange.upperBound(iso, true))));
  },
  async delMany(store, keys) {
    if (!keys.length) return;
    return tx([store], 'readwrite', (t) => { for (const k of keys) t.objectStore(store).delete(k); });
  },
  async del(store, key) {
    return tx([store], 'readwrite', (t) => wrap(t.objectStore(store).delete(key)));
  },
  async getMeta(key, fallback = null) {
    const r = await this.get('meta', key);
    return r ? r.value : fallback;
  },
  async setMeta(key, value) {
    return this.put('meta', { key, value });
  },
  // 文字資料（不含照片，照片另外處理）
  async dumpAll() {
    const out = {};
    for (const s of STORES) if (s !== 'photos') out[s] = await this.all(s);
    return out;
  },
  async replaceAll(dump) {
    return tx(STORES, 'readwrite', (t) => {
      for (const s of STORES) {
        const os = t.objectStore(s);
        os.clear();
        for (const v of dump[s] || []) os.put(v);
      }
    });
  },
};
