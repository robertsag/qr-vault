// Tiny IndexedDB wrapper. One object store, "scans", keyed by id.
// Record shape:
// { id, content, kind, image (data URL), scannedAt (ISO), place, note,
//   lat, lng, accuracy, createdAt, updatedAt }
const DB = (() => {
  const NAME = 'qr-vault', VERSION = 1, STORE = 'scans';
  let dbp;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const s = db.createObjectStore(STORE, { keyPath: 'id' });
          s.createIndex('scannedAt', 'scannedAt');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let result;
      Promise.resolve(fn(store)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  return {
    all: () => tx('readonly', s => reqP(s.getAll())).then(rows => rows.sort((a, b) => b.scannedAt.localeCompare(a.scannedAt))),
    put: rec => tx('readwrite', s => reqP(s.put(rec))),
    del: id => tx('readwrite', s => reqP(s.delete(id))),
    clear: () => tx('readwrite', s => reqP(s.clear())),
  };
})();
