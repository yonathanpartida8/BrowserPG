// Búsqueda inteligente: direcciones, historial, favoritos, atajos,
// calculadora y sugerencias de Google (opcional, nunca en modo privado).
import { db } from './db.js';
import { settings } from './store.js';
import { BANGS, ENGINES, hostOf, parseBang, resolveInput, searchUrl } from './url.js';

// ---------- Calculadora segura (sin eval) ----------
export function calculate(input) {
  const src = input.replace(/\s+/g, '').replace(/,/g, '.').replace(/[x×]/g, '*').replace(/÷/g, '/').replace(/=$/, '');
  if (!/^[\d.+\-*/^%()]+$/.test(src) || !/\d/.test(src) || !/[+\-*/^%]/.test(src.replace(/^-/, ''))) return null;
  let i = 0;
  const peek = () => src[i];
  const num = () => {
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(src.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const factor = () => {
    if (peek() === '-') { i++; return -factor(); }
    if (peek() === '+') { i++; return factor(); }
    let v;
    if (peek() === '(') { i++; v = expr(); if (src[i++] !== ')') throw 0; }
    else v = num();
    if (peek() === '%') { i++; v /= 100; }
    if (peek() === '^') { i++; v = Math.pow(v, factor()); }
    return v;
  };
  const term = () => {
    let v = factor();
    while (peek() === '*' || peek() === '/') { const op = src[i++]; const r = factor(); v = op === '*' ? v * r : v / r; }
    return v;
  };
  const expr = () => {
    let v = term();
    while (peek() === '+' || peek() === '-') { const op = src[i++]; const r = term(); v = op === '+' ? v + r : v - r; }
    return v;
  };
  try {
    const v = expr();
    if (i !== src.length || !isFinite(v)) return null;
    return Math.round(v * 1e10) / 1e10;
  } catch { return null; }
}

// ---------- Puntuación local ----------
function score(row, q) {
  const t = (row.title || '').toLowerCase();
  const u = row.url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '');
  let s = 0;
  if (u.startsWith(q)) s += 60;
  else if (hostOf(row.url).includes(q)) s += 35;
  else if (u.includes(q)) s += 15;
  if (t.startsWith(q)) s += 40;
  else if (t.includes(q)) s += 20;
  if (!s) return 0;
  const ageDays = (Date.now() - (row.visitedAt || row.createdAt || 0)) / 86400000;
  s += Math.min(row.visits || 1, 10) * 3 + Math.max(0, 20 - ageDays);
  if (row.kind === 'bookmark') s += 25;
  return s;
}

let cacheAt = 0;
let cache = [];
async function localRows() {
  if (Date.now() - cacheAt < 4000) return cache;
  const [history, bookmarks] = await Promise.all([
    db.recent('history', 'visitedAt', 1500),
    db.getAll('bookmarks')
  ]);
  const map = new Map();
  for (const h of history) {
    const prev = map.get(h.url);
    if (prev) prev.visits += h.visits || 1;
    else map.set(h.url, { ...h, kind: 'history' });
  }
  for (const b of bookmarks) map.set(b.url, { ...(map.get(b.url) || {}), ...b, kind: 'bookmark' });
  cache = [...map.values()];
  cacheAt = Date.now();
  return cache;
}
export function invalidateLocal() { cacheAt = 0; }

export async function localSuggestions(text) {
  const q = text.trim().toLowerCase();
  const out = [];
  if (!q) return out;

  const calc = calculate(text);
  if (calc != null) out.push({ kind: 'answer', title: `= ${calc.toLocaleString('es')}`, sub: text.trim(), fill: String(calc) });

  const resolved = resolveInput(text);
  const bang = parseBang(text);
  if (bang) out.push({ kind: 'bang', title: `Buscar «${bang.query}» en ${bang.name}`, sub: bang.href, url: bang.href });
  else if (resolved.type === 'url') out.push({ kind: 'url', title: resolved.url.replace(/^https?:\/\//, '').replace(/\/$/, ''), sub: 'Ir a la dirección', url: resolved.url });

  const rows = (await localRows()).map((r) => ({ r, s: score(r, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 5);
  for (const { r } of rows) out.push({ kind: r.kind, title: r.title || hostOf(r.url), sub: r.url.replace(/^https?:\/\/(www\.)?/, ''), url: r.url });

  if (!bang) {
    out.push({ kind: 'search', title: text.trim(), sub: `Buscar con ${(ENGINES[settings.engine] || ENGINES.google).name}`, url: searchUrl(text), fill: text.trim() });
  }
  // Sin duplicados por URL.
  const seen = new Set();
  return out.filter((x) => !x.url || (seen.has(x.url) ? false : seen.add(x.url)));
}

// ---------- Sugerencias de Google vía JSONP ----------
let seq = 0;
export function remoteSuggestions(text, { isPrivate = false } = {}) {
  const q = text.trim();
  if (!settings.onlineSuggestions || isPrivate || !q || q.length > 120 || !navigator.onLine) return Promise.resolve([]);
  const id = `__mokaSuggest${++seq}`;
  return new Promise((resolve) => {
    const script = document.createElement('script');
    const cleanup = () => { delete window[id]; script.remove(); clearTimeout(timer); };
    const timer = setTimeout(() => { cleanup(); resolve([]); }, 2500);
    window[id] = (data) => {
      cleanup();
      const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
      resolve(list.map((x) => (Array.isArray(x) ? x[0] : x)).filter((s) => typeof s === 'string' && s.toLowerCase() !== q.toLowerCase()).slice(0, 6));
    };
    script.onerror = () => { cleanup(); resolve([]); };
    script.src = `https://suggestqueries.google.com/complete/search?client=chrome&hl=es&q=${encodeURIComponent(q)}&callback=${id}`;
    document.head.appendChild(script);
  });
}

export const QUICK_BANGS = Object.entries(BANGS).slice(0, 6).map(([key, b]) => ({ key, name: b.name }));
