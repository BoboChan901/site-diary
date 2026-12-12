// IndexedDB 儲存層（之後改接主機時，只要換掉這一層）
const DB_NAME = 'site-diary';
const DB_VER = 1;
const STORES = ['cases', 'versions', 'changes', 'meta'];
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
    };
    req.onsuccess = () => resolve(req.result);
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
  async dumpAll() {
    const out = {};
    for (const s of STORES) out[s] = await this.all(s);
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
