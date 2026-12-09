// Servidor de apoyo OPCIONAL de Moka (Node 18+, sin dependencias).
//
//  · Sirve la PWA (carpeta public/) con las cabeceras correctas.
//  · GET /api/health            → { ok: true }
//  · GET /api/inspect?url=...   → { finalUrl, status, title, frameable, contentType, contentLength }
//
// No es un proxy: nunca devuelve el contenido de otras webs, solo metadatos.
// Bloquea direcciones privadas/locales (protección SSRF), limita tiempo y tamaño.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT || 8080);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const ALLOW_ORIGIN = process.env.ALLOW_ORIGIN || '*';
const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 6000;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon'
};

// ---------- Protección SSRF ----------
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function assertPublic(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Solo http(s)');
  if (u.username || u.password) throw new Error('Credenciales no permitidas');
  const addrs = await lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('Destino no permitido');
  return u;
}

// ---------- Inspección ----------
function frameableFrom(headers) {
  const xfo = (headers.get('x-frame-options') || '').toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) return false;
  const csp = headers.get('content-security-policy') || '';
  const fa = /frame-ancestors\s+([^;]+)/i.exec(csp);
  if (fa) {
    const v = fa[1].trim();
    if (v === "'none'" || v === "'self'" || !/\*(\s|$)|https?:\s*$|https:(\s|$)/.test(v)) return false;
  }
  return true;
}

function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
    const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    if (map[e.toLowerCase()]) return map[e.toLowerCase()];
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : m;
  });
}

async function inspect(target) {
  let url = (await assertPublic(target)).href;
  let res;
  // Redirecciones manuales para validar cada salto.
  for (let hops = 0; hops < 5; hops++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      res = await fetch(url, {
        redirect: 'manual', signal: ctrl.signal,
        headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) MokaInspector/1.0', accept: 'text/html,*/*;q=0.8', 'accept-language': 'es,en;q=0.8' }
      });
    } finally { clearTimeout(t); }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = (await assertPublic(new URL(res.headers.get('location'), url).href)).href;
      continue;
    }
    break;
  }
  const contentType = res.headers.get('content-type') || '';
  const contentLength = Number(res.headers.get('content-length')) || null;
  let title = '';
  if (/html/i.test(contentType) && res.body) {
    const reader = res.body.getReader();
    let received = 0;
    let html = '';
    const dec = new TextDecoder();
    while (received < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      html += dec.decode(value, { stream: true });
      if (/<\/title>/i.test(html)) break;
    }
    reader.cancel().catch(() => {});
    const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i.exec(html);
    const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    title = decodeEntities(((m && m[1]) || (og && og[1]) || '').replace(/\s+/g, ' ').trim()).slice(0, 200);
  } else res.body?.cancel().catch(() => {});
  return { finalUrl: url, status: res.status, title, frameable: frameableFrom(res.headers), contentType, contentLength };
}

// ---------- HTTP ----------
const cache = new Map();

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'access-control-allow-origin': ALLOW_ORIGIN, 'x-content-type-options': 'nosniff', ...headers });
  res.end(body);
}

async function serveStatic(req, res, pathname) {
  let p = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(ROOT, p);
  if (!file.startsWith(ROOT)) return send(res, 403, 'Prohibido');
  try {
    const s = await stat(file);
    if (s.isDirectory()) file = join(file, 'index.html');
  } catch {
    file = join(ROOT, 'index.html'); // la app maneja sus propias rutas
  }
  try {
    const data = await readFile(file);
    const ext = extname(file);
    const headers = { 'content-type': MIME[ext] || 'application/octet-stream' };
    if (file.endsWith('sw.js') || ext === '.html' || file.endsWith('manifest.json')) headers['cache-control'] = 'no-cache';
    else headers['cache-control'] = 'public, max-age=86400';
    send(res, 200, data, headers);
  } catch { send(res, 404, 'No encontrado'); }
}

http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return send(res, 204, '', { 'access-control-allow-methods': 'GET', 'access-control-max-age': '86400' });
  if (pathname.endsWith('/api/health')) return send(res, 200, JSON.stringify({ ok: true }), { 'content-type': 'application/json' });
  if (pathname.endsWith('/api/inspect')) {
    const target = searchParams.get('url') || '';
    const hit = cache.get(target);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return send(res, 200, JSON.stringify(hit.data), { 'content-type': 'application/json' });
    try {
      const data = await inspect(target);
      cache.set(target, { at: Date.now(), data });
      if (cache.size > 2000) cache.delete(cache.keys().next().value);
      return send(res, 200, JSON.stringify(data), { 'content-type': 'application/json', 'cache-control': 'max-age=600' });
    } catch (e) {
      return send(res, 400, JSON.stringify({ error: String(e.message || e) }), { 'content-type': 'application/json' });
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método no permitido');
  return serveStatic(req, res, pathname);
}).listen(PORT, () => console.log(`Moka en http://localhost:${PORT}`));
