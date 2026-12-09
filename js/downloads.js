// Gestor de descargas propio.
// Usa fetch + streams para mostrar progreso real y guarda el archivo en IndexedDB.
// Límite real de una PWA: solo puede leer archivos cuyo servidor permita CORS.
// Si no lo permite, se delega la descarga al gestor de descargas del sistema
// (Chrome), sin progreso dentro de la app, y así se indica.
import { db } from './db.js';
import { bus } from './store.js';
import { hostOf } from './url.js';
import { native, send, onNative } from './native.js';

const active = new Map();     // id -> AbortController
const memory = new Map();     // descargas privadas (no se guardan)
const memoryFiles = new Map();

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

const EXT_MIME = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4',
  txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html', md: 'text/markdown',
  zip: 'application/zip', apk: 'application/vnd.android.package-archive', epub: 'application/epub+zip',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

export function extOf(name) { const m = /\.([a-z0-9]{1,6})$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; }

export function kindOf(mime = '', name = '') {
  const m = mime || EXT_MIME[extOf(name)] || '';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('text/') || m === 'application/json') return 'text';
  if (/zip|rar|7z|tar|gzip|compressed|package-archive/.test(m)) return 'archive';
  if (/word|excel|sheet|document|presentation|epub/.test(m)) return 'doc';
  return 'file';
}

function nameFrom(url, res) {
  const cd = res && res.headers.get('content-disposition');
  if (cd) {
    const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(cd);
    if (star) try { return decodeURIComponent(star[1].trim().replace(/"/g, '')); } catch { /* sigue */ }
    const plain = /filename\s*=\s*"?([^";]+)"?/.exec(cd);
    if (plain) return plain[1].trim();
  }
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop();
    if (last) return decodeURIComponent(last);
  } catch { /* sigue */ }
  return `descarga-${hostOf(url) || 'archivo'}`;
}

function withExtension(name, mime) {
  if (extOf(name) || !mime) return name;
  const ext = Object.entries(EXT_MIME).find(([, m]) => m === mime.split(';')[0]);
  return ext ? `${name}.${ext[0]}` : name;
}

async function save(rec) {
  if (rec.private) memory.set(rec.id, rec);
  else await db.put('downloads', rec);
  bus.emit('downloads', rec);
}

let lastEmit = 0;
function progress(rec) {
  const now = performance.now();
  if (now - lastEmit > 120) { lastEmit = now; bus.emit('downloads', rec); }
}

export const Downloads = {
  async init() {
    const rows = await db.getAll('downloads');
    if (native) {
      // El gestor de descargas de Android sigue aunque la app se cierre.
      for (const r of rows) if (r.nativeId && (r.status === 'downloading' || r.status === 'queued')) send({ type: 'dlWatch', id: r.id, nativeId: r.nativeId });
      return;
    }
    // Descargas interrumpidas por cierre de la app: se marcan para reintentar.
    for (const r of rows) if (r.status === 'downloading' || r.status === 'queued') {
      r.status = 'error'; r.error = 'Interrumpida al cerrar la app.'; await db.put('downloads', r);
    }
  },

  async list() {
    const rows = await db.getAll('downloads');
    return [...memory.values(), ...rows].sort((a, b) => b.createdAt - a.createdAt);
  },

  async get(id) { return memory.get(id) || db.get('downloads', id); },

  async file(id) {
    if (memoryFiles.has(id)) return memoryFiles.get(id);
    const row = await db.get('files', id);
    return row ? row.blob : null;
  },

  isActive(id) { return active.has(id); },

  async start(url, { name = '', isPrivate = false, reuseId = null } = {}) {
    if (reuseId) url = (await this.get(reuseId))?.url || url;
    let u;
    try { u = new URL(url); } catch { throw new Error('La dirección no es válida.'); }
    if (!/^(https?|data|blob):$/.test(u.protocol)) throw new Error('Solo se pueden descargar direcciones http(s).');
    if (u.protocol === 'http:' && location.protocol === 'https:') throw new Error('Por seguridad, una app HTTPS no puede descargar desde http://. Usa la versión https del enlace.');

    const rec = reuseId ? await this.get(reuseId) : {
      id: uid(), url: u.href, name: name || nameFrom(u.href), mime: '', size: null,
      received: 0, status: 'queued', error: '', createdAt: Date.now(), private: isPrivate
    };
    Object.assign(rec, { status: 'downloading', received: 0, error: '', createdAt: reuseId ? Date.now() : rec.createdAt });
    await save(rec);

    if (native) {
      // App nativa: descarga real con el gestor de Android (sin límites de CORS).
      send({ type: 'download', id: rec.id, url: rec.url, name: name || '' });
      return rec;
    }

    const ctrl = new AbortController();
    active.set(rec.id, ctrl);

    try {
      let res;
      try {
        res = await fetch(rec.url, { signal: ctrl.signal, mode: 'cors', credentials: 'omit', cache: 'no-store' });
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        const err = new Error(navigator.onLine
          ? 'El servidor no permite que otras apps web lean este archivo (CORS). Puedes descargarlo con el gestor del sistema.'
          : 'Sin conexión a Internet.');
        err.code = navigator.onLine ? 'cors' : 'offline';
        throw err;
      }
      if (!res.ok) { const err = new Error(`El servidor respondió ${res.status} ${res.statusText || ''}`.trim()); err.code = 'http'; throw err; }

      const mime = (res.headers.get('content-type') || '').split(';')[0].trim();
      const encoded = res.headers.get('content-encoding');
      const len = Number(res.headers.get('content-length'));
      rec.mime = mime || EXT_MIME[extOf(rec.name)] || 'application/octet-stream';
      if (!name && !reuseId) rec.name = withExtension(nameFrom(rec.url, res), mime);
      rec.size = len > 0 && !encoded ? len : null;

      if (rec.size && navigator.storage?.estimate) {
        const { quota = 0, usage = 0 } = await navigator.storage.estimate();
        if (quota && rec.size > quota - usage) { const err = new Error(`No hay espacio suficiente (${Math.round((quota - usage) / 1048576)} MB libres para la app).`); err.code = 'quota'; throw err; }
      }
      await save(rec);

      let blob;
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader();
        const chunks = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          rec.received += value.byteLength;
          if (rec.size && rec.received > rec.size) rec.size = null;
          progress(rec);
        }
        blob = new Blob(chunks, { type: rec.mime });
      } else {
        blob = await res.blob();
        rec.received = blob.size;
      }

      rec.size = blob.size;
      rec.received = blob.size;
      if (rec.private) memoryFiles.set(rec.id, blob);
      else {
        try { await db.put('files', { id: rec.id, blob }); }
        catch (e) { const err = new Error('No hay espacio suficiente para guardar el archivo.'); err.code = 'quota'; throw err; }
      }
      rec.status = 'done';
      rec.finishedAt = Date.now();
      await save(rec);
      bus.emit('download-done', rec);
      return rec;
    } catch (e) {
      if (e.name === 'AbortError') { rec.status = 'canceled'; rec.error = 'Cancelada.'; }
      else { rec.status = 'error'; rec.error = e.message || 'Error desconocido.'; rec.code = e.code || 'unknown'; }
      await save(rec);
      return rec;
    } finally {
      active.delete(rec.id);
    }
  },

  async cancel(id) {
    if (native) { const r = await this.get(id); if (r?.nativeId) send({ type: 'dlRemove', nativeId: r.nativeId }); return; }
    active.get(id)?.abort();
  },
  retry(id) { return this.start('', { reuseId: id }).catch(() => {}); },

  // Delegar en el gestor de descargas del sistema (sin progreso en la app).
  async delegate(id) {
    const rec = await this.get(id);
    if (!rec) return;
    const a = document.createElement('a');
    a.href = rec.url; a.target = '_blank'; a.rel = 'noopener'; a.download = rec.name;
    document.body.appendChild(a); a.click(); a.remove();
    rec.status = 'external';
    rec.error = '';
    await save(rec);
  },

  async remove(id) {
    const r = await this.get(id);
    if (native) { if (r?.nativeId && r.status === 'downloading') send({ type: 'dlRemove', nativeId: r.nativeId }); }
    else this.cancel(id);
    memory.delete(id); memoryFiles.delete(id);
    await db.del('downloads', id);
    await db.del('files', id);
    bus.emit('downloads', null);
  },

  async clearFinished() {
    for (const r of await this.list()) if (!active.has(r.id)) await this.remove(r.id);
  },

  // Guardar en la carpeta de descargas del dispositivo.
  async saveToDevice(id) {
    const rec = await this.get(id);
    if (native) { send({ type: 'dlOpen', nativeId: rec?.nativeId }); return 'native'; }
    const blob = await this.file(id);
    if (!rec || !blob) throw new Error('El archivo ya no está disponible.');
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: rec.name });
        const w = await handle.createWritable(); await w.write(blob); await w.close();
        return 'picker';
      } catch (e) { if (e.name === 'AbortError') return 'canceled'; }
    }
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href; a.download = rec.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
    return 'anchor';
  },

  async share(id) {
    const rec = await this.get(id);
    if (native) { send({ type: 'dlShare', nativeId: rec?.nativeId }); return true; }
    const blob = await this.file(id);
    if (!rec || !blob) throw new Error('El archivo ya no está disponible.');
    const file = new File([blob], rec.name, { type: rec.mime || blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: rec.name }); return true; }
      catch (e) { if (e.name === 'AbortError') return false; throw e; }
    }
    if (navigator.share) { await navigator.share({ url: rec.url, title: rec.name }); return true; }
    throw new Error('Este dispositivo no permite compartir este tipo de archivo.');
  },

  async usage() {
    if (!navigator.storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    return { usage, quota, persisted };
  }
};

// Eventos del gestor de descargas nativo.
onNative('dl', async (m) => {
  let rec = await Downloads.get(m.id);
  if (!rec) {
    if (!m.created) return;
    rec = { id: m.id, url: m.url, name: m.name, mime: m.mime || '', size: null, received: 0, status: 'downloading', error: '', createdAt: Date.now(), private: false };
    bus.emit('download-started', rec);
  }
  const wasDone = rec.status === 'done';
  Object.assign(rec, {
    nativeId: m.nativeId ?? rec.nativeId,
    name: m.name || rec.name,
    mime: m.mime || rec.mime,
    size: m.size > 0 ? m.size : rec.size,
    received: m.received ?? rec.received,
    status: m.status || rec.status,
    error: m.error || ''
  });
  if (rec.status === 'done' && !rec.finishedAt) rec.finishedAt = Date.now();
  if (rec.status === 'done' || rec.status === 'error' || rec.status === 'canceled' || m.created) await save(rec);
  else { if (rec.private) memory.set(rec.id, rec); progress(rec); }
  if (rec.status === 'done' && !wasDone) bus.emit('download-done', rec);
});
