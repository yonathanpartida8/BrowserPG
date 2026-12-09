// Utilidades de interfaz.
import { icon } from './icons.js';
import { settings } from './store.js';
import { faviconUrl, hostOf } from './url.js';
import { native, send } from './native.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function haptic(ms = 8) {
  if (settings.haptics && navigator.vibrate) try { navigator.vibrate(ms); } catch { /* sin soporte */ }
}

// Favicon con respaldo a inicial del dominio.
export function faviconHtml(url, cls = '') {
  const host = hostOf(url);
  const letter = esc((host[0] || '·').toUpperCase());
  if (!host) return `<span class="letter ${cls}">${letter}</span>`;
  return `<img class="${cls}" src="${esc(faviconUrl(url))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-letter="${letter}">`;
}

// Sustituye favicons que fallen por la inicial (delegado global).
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.dataset.letter) {
    const span = document.createElement('span');
    span.className = 'letter';
    span.textContent = img.dataset.letter;
    img.replaceWith(span);
  }
}, true);

export function formatBytes(n) {
  if (n == null || isNaN(n)) return '—';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
export function timeAgo(ts) {
  const s = Math.round((ts - Date.now()) / 1000);
  const a = Math.abs(s);
  if (a < 45) return 'ahora';
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}

export function timeOf(ts) {
  return new Date(ts).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
}

export function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((today - day) / 86400000);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  if (diff < 7) return d.toLocaleDateString('es', { weekday: 'long' }).replace(/^./, (c) => c.toUpperCase());
  return d.toLocaleDateString('es', { day: 'numeric', month: 'long', year: today.getFullYear() === d.getFullYear() ? undefined : 'numeric' });
}

// ---------- Avisos ----------
export function toast(message, { action, onAction, iconName = 'check', duration = 3200 } = {}) {
  const host = $('#toasts');
  const t = el(`<div class="toast">${icon(iconName)}<span>${esc(message)}</span>${action ? `<button>${esc(action)}</button>` : ''}</div>`);
  let timer;
  const hide = () => {
    clearTimeout(timer);
    t.classList.add('is-leaving');
    t.addEventListener('animationend', () => t.remove(), { once: true });
  };
  if (action) t.querySelector('button').onclick = () => { hide(); onAction && onAction(); };
  if (!action) t.style.paddingRight = '20px';
  host.appendChild(t);
  while (host.children.length > 3) host.firstElementChild.remove();
  timer = setTimeout(hide, duration);
  return hide;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copiado al portapapeles', { iconName: 'copy' }); }
  catch { toast('No se pudo copiar', { iconName: 'alert' }); }
}

export async function shareLink(url, title) {
  if (native) { send({ type: 'share', text: url, title: title || '' }); return; }
  if (navigator.share) {
    try { await navigator.share({ url, title }); } catch { /* cancelado */ }
  } else copyText(url);
}

// Debounce simple.
export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Transición suave entre estados (View Transitions si existe).
export function transition(fn) {
  if (document.startViewTransition && settings.motion !== 'reduced' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return document.startViewTransition(fn);
  }
  fn();
}
