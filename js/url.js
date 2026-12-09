// Utilidades de URL y búsqueda.
import { settings } from './store.js';

export const ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s' }
};

// Atajos de búsqueda: "yt gatos", "w Madrid", "maps café"...
export const BANGS = {
  yt: { name: 'YouTube', url: 'https://m.youtube.com/results?search_query=%s' },
  w: { name: 'Wikipedia', url: 'https://es.wikipedia.org/w/index.php?search=%s' },
  maps: { name: 'Maps', url: 'https://www.google.com/maps/search/%s' },
  img: { name: 'Imágenes', url: 'https://www.google.com/search?tbm=isch&q=%s' },
  tr: { name: 'Traductor', url: 'https://translate.google.com/?sl=auto&tl=es&text=%s' },
  gh: { name: 'GitHub', url: 'https://github.com/search?q=%s' },
  ddg: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' }
};

const TLD_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/i;
const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/;

export function searchUrl(q, engine = settings.engine) {
  const e = ENGINES[engine] || ENGINES.google;
  return e.url.replace('%s', encodeURIComponent(q.trim()));
}

export function parseBang(text) {
  const m = /^(\S+)\s+(.+)$/.exec(text.trim());
  if (!m) return null;
  const key = m[1].replace(/^!/, '').toLowerCase();
  const b = BANGS[key];
  return b ? { key, ...b, query: m[2], href: b.url.replace('%s', encodeURIComponent(m[2])) } : null;
}

// Decide si el texto escrito es una dirección o una búsqueda.
export function resolveInput(raw) {
  const text = raw.trim();
  if (!text) return null;
  if (/^(https?:\/\/|about:|data:|blob:)/i.test(text)) {
    try { return { type: 'url', url: new URL(text).href }; } catch { /* cae a búsqueda */ }
  }
  const bang = parseBang(text);
  if (bang) return { type: 'search', url: bang.href, query: bang.query, bang: bang.name };
  if (!/\s/.test(text)) {
    const hostPart = text.split(/[/?#]/)[0].replace(/:\d+$/, '');
    if (TLD_RE.test(hostPart) || IPV4_RE.test(hostPart) || hostPart === 'localhost') {
      const scheme = hostPart === 'localhost' || IPV4_RE.test(hostPart) ? 'http://' : 'https://';
      try { return { type: 'url', url: new URL(scheme + text).href }; } catch { /* búsqueda */ }
    }
  }
  return { type: 'search', url: searchUrl(text), query: text };
}

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function isHttp(url) { return /^https?:\/\//i.test(url || ''); }
export function isSecure(url) { return /^https:\/\//i.test(url || ''); }

export function prettyUrl(url) {
  try {
    const u = new URL(url);
    const path = (u.pathname === '/' ? '' : u.pathname) + u.search;
    return { host: u.hostname.replace(/^www\./, ''), rest: decodeURI(path) };
  } catch { return { host: url, rest: '' }; }
}

// Si la URL es una búsqueda conocida, devuelve el término buscado.
export function searchQueryOf(url) {
  try {
    const u = new URL(url);
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/search') return u.searchParams.get('q');
    if (u.hostname.endsWith('duckduckgo.com')) return u.searchParams.get('q');
    if (u.hostname.endsWith('bing.com') && u.pathname === '/search') return u.searchParams.get('q');
    if (u.hostname.endsWith('ecosia.org') && u.pathname === '/search') return u.searchParams.get('q');
  } catch { /* nada */ }
  return null;
}

export function titleFromUrl(url) {
  const q = searchQueryOf(url);
  if (q) return `${q} — búsqueda`;
  const { host, rest } = prettyUrl(url);
  const last = rest.split(/[?#]/)[0].split('/').filter(Boolean).pop();
  if (last && last.length < 60) {
    const clean = decodeURIComponent(last).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').trim();
    if (clean && !/^\d+$/.test(clean)) return clean.charAt(0).toUpperCase() + clean.slice(1);
  }
  return host;
}

export function faviconUrl(url, size = 64) {
  const host = hostOf(url);
  return host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=${size}` : '';
}

// Color estable y cálido derivado del dominio (para miniaturas de pestañas).
export function hostTint(url) {
  const h = hostOf(url) || 'moka';
  let n = 0;
  for (let i = 0; i < h.length; i++) n = (n * 31 + h.charCodeAt(i)) >>> 0;
  const tones = [
    ['#B99A78', '#80634E'], ['#C5A46D', '#8A6A44'], ['#A88468', '#5E4636'],
    ['#9C8068', '#4A3A2E'], ['#C9AE8C', '#7C5F48'], ['#8E7460', '#3A2F27'],
    ['#B5927A', '#6B4E3D'], ['#A99272', '#5A4A3A']
  ];
  const [a, b] = tones[n % tones.length];
  return `linear-gradient(150deg, ${a}, ${b})`;
}

export function chromeIntent(url) {
  try {
    const u = new URL(url);
    return `intent://${u.host}${u.pathname}${u.search}${u.hash}#Intent;scheme=${u.protocol.replace(':', '')};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
  } catch { return url; }
}
