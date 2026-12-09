// Historial y favoritos en IndexedDB.
import { db } from './db.js';
import { bus } from './store.js';
import { hostOf, isHttp } from './url.js';

// ---------- Historial ----------
export const History = {
  async add({ url, title }) {
    if (!isHttp(url)) return;
    // Agrupa visitas repetidas a la misma URL en menos de 30 min.
    const last = (await db.recent('history', 'visitedAt', 1))[0];
    const now = Date.now();
    if (last && last.url === url && now - last.visitedAt < 30 * 60 * 1000) {
      last.visitedAt = now;
      last.visits = (last.visits || 1) + 1;
      if (title) last.title = title;
      await db.put('history', last);
    } else {
      await db.add('history', { url, title: title || hostOf(url), host: hostOf(url), visitedAt: now, visits: 1 });
    }
    bus.emit('history');
  },
  async updateTitle(url, title) {
    const rows = await db.byIndex('history', 'url', url);
    for (const r of rows) if (r.title !== title) { r.title = title; await db.put('history', r); }
    if (rows.length) bus.emit('history');
  },
  recent(limit = 200, query = '') {
    const q = query.trim().toLowerCase();
    return db.recent('history', 'visitedAt', limit, q ? (r) => (r.title || '').toLowerCase().includes(q) || r.url.toLowerCase().includes(q) : null);
  },
  async remove(id) { await db.del('history', id); bus.emit('history'); },
  async update(row) { await db.put('history', row); bus.emit('history'); },
  async clear(sinceMs = null) {
    if (sinceMs == null) await db.clear('history');
    else {
      const rows = await db.recent('history', 'visitedAt', Infinity, (r) => r.visitedAt >= sinceMs);
      for (const r of rows) await db.del('history', r.id);
    }
    bus.emit('history');
  }
};

// ---------- Favoritos ----------
let bookmarkUrls = new Set();

export const Bookmarks = {
  async init() {
    const all = await db.getAll('bookmarks');
    bookmarkUrls = new Set(all.map((b) => b.url));
  },
  has(url) { return bookmarkUrls.has(url); },
  async all(query = '') {
    const q = query.trim().toLowerCase();
    const rows = (await db.getAll('bookmarks')).sort((a, b) => b.createdAt - a.createdAt);
    return q ? rows.filter((r) => (r.title || '').toLowerCase().includes(q) || r.url.toLowerCase().includes(q) || (r.folder || '').toLowerCase().includes(q)) : rows;
  },
  async add({ url, title, folder = '' }) {
    if (bookmarkUrls.has(url)) return;
    await db.add('bookmarks', { url, title: title || hostOf(url), folder, createdAt: Date.now() });
    bookmarkUrls.add(url);
    bus.emit('bookmarks');
  },
  async toggle({ url, title }) {
    if (bookmarkUrls.has(url)) { await this.removeByUrl(url); return false; }
    await this.add({ url, title });
    return true;
  },
  async update(row) {
    const old = await db.get('bookmarks', row.id);
    await db.put('bookmarks', row);
    if (old && old.url !== row.url) bookmarkUrls.delete(old.url);
    bookmarkUrls.add(row.url);
    bus.emit('bookmarks');
  },
  async remove(id) {
    const row = await db.get('bookmarks', id);
    await db.del('bookmarks', id);
    if (row) bookmarkUrls.delete(row.url);
    bus.emit('bookmarks');
    return row;
  },
  async restore(row) { await db.put('bookmarks', row); bookmarkUrls.add(row.url); bus.emit('bookmarks'); },
  async removeByUrl(url) {
    const rows = await db.byIndex('bookmarks', 'url', url);
    for (const r of rows) await db.del('bookmarks', r.id);
    bookmarkUrls.delete(url);
    bus.emit('bookmarks');
  },
  async exportJSON() {
    const rows = await db.getAll('bookmarks');
    return JSON.stringify({ app: 'moka', version: 1, exportedAt: new Date().toISOString(), bookmarks: rows.map(({ id, ...r }) => r) }, null, 2);
  },
  async importJSON(text) {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : data.bookmarks;
    if (!Array.isArray(list)) throw new Error('Formato no válido');
    let n = 0;
    for (const b of list) {
      if (b && isHttp(b.url) && !bookmarkUrls.has(b.url)) {
        await db.add('bookmarks', { url: b.url, title: b.title || hostOf(b.url), folder: b.folder || '', createdAt: b.createdAt || Date.now() });
        bookmarkUrls.add(b.url); n++;
      }
    }
    bus.emit('bookmarks');
    return n;
  }
};
