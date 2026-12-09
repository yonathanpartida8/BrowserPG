// Envoltura mínima de IndexedDB con promesas.
const DB_NAME = 'moka';
const DB_VERSION = 1;
let dbPromise;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('history')) {
        const s = db.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
        s.createIndex('visitedAt', 'visitedAt');
        s.createIndex('url', 'url');
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        const s = db.createObjectStore('bookmarks', { keyPath: 'id', autoIncrement: true });
        s.createIndex('url', 'url', { unique: false });
        s.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('downloads')) {
        const s = db.createObjectStore('downloads', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
      }
      // Los archivos descargados se guardan aparte para que listar no cargue blobs.
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('tabs')) db.createObjectStore('tabs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB bloqueada por otra pestaña.'));
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  const db = await openDB();
  return db.transaction(name, mode).objectStore(name);
}

export const db = {
  async get(name, key) { return wrap((await store(name)).get(key)); },
  async getAll(name) { return wrap((await store(name)).getAll()); },
  async put(name, value) { return wrap((await store(name, 'readwrite')).put(value)); },
  async add(name, value) { return wrap((await store(name, 'readwrite')).add(value)); },
  async del(name, key) { return wrap((await store(name, 'readwrite')).delete(key)); },
  async clear(name) { return wrap((await store(name, 'readwrite')).clear()); },
  async count(name) { return wrap((await store(name)).count()); },
  async byIndex(name, index, query) { return wrap((await store(name)).index(index).getAll(query)); },

  // Recorre un índice en orden descendente con límite opcional.
  async recent(name, index, limit = Infinity, filter = null) {
    const s = await store(name);
    return new Promise((resolve, reject) => {
      const out = [];
      const req = s.index(index).openCursor(null, 'prev');
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur || out.length >= limit) return resolve(out);
        if (!filter || filter(cur.value)) out.push(cur.value);
        cur.continue();
      };
      req.onerror = () => reject(req.error);
    });
  },

  async kvGet(key, fallback) {
    const row = await this.get('kv', key);
    return row ? row.value : fallback;
  },
  async kvSet(key, value) { return this.put('kv', { key, value }); }
};
