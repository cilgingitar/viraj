// IndexedDB: sürüşler ve GPS noktaları. Her nokta geldiği anda yazılır,
// böylece uygulama kapansa / iOS sayfayı yeniden yüklese bile veri kaybolmaz.

const DB_NAME = 'viraj';
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('rides')) db.createObjectStore('rides', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('points')) {
          const pts = db.createObjectStore('points', { autoIncrement: true });
          pts.createIndex('rideId', 'rideId');
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // Bağlantı beklenmedik şekilde kapanırsa bir sonraki çağrıda yeniden aç.
        db.onclose = () => { dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}

function run(storeName, mode, work) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    work(store, (v) => { result = v; });
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const putRide = (ride) => run('rides', 'readwrite', (s) => s.put(ride));

export const getRide = (id) => run('rides', 'readonly', (s, done) => {
  s.get(id).onsuccess = (e) => done(e.target.result);
});

export const allRides = () => run('rides', 'readonly', (s, done) => {
  s.getAll().onsuccess = (e) => done(e.target.result.sort((a, b) => b.start - a.start));
});

export const addPoint = (p) => run('points', 'readwrite', (s) => s.add(p));

export const getPoints = (rideId) => run('points', 'readonly', (s, done) => {
  s.index('rideId').getAll(IDBKeyRange.only(rideId)).onsuccess = (e) => done(e.target.result);
});

export async function deleteRide(id) {
  await run('points', 'readwrite', (s) => {
    s.index('rideId').openKeyCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
      const cur = e.target.result;
      if (cur) { s.delete(cur.primaryKey); cur.continue(); }
    };
  });
  await run('rides', 'readwrite', (s) => s.delete(id));
}
