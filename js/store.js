// Ajustes y bus de eventos.
import { db } from './db.js';

export const DEFAULT_SHORTCUTS = [
  { title: 'Google', url: 'https://www.google.com' },
  { title: 'YouTube', url: 'https://m.youtube.com' },
  { title: 'Wikipedia', url: 'https://es.wikipedia.org' },
  { title: 'Gmail', url: 'https://mail.google.com' },
  { title: 'Maps', url: 'https://maps.google.com' },
  { title: 'Noticias', url: 'https://news.google.com' },
  { title: 'Traductor', url: 'https://translate.google.com' }
];

export const DEFAULTS = {
  theme: 'system',            // light | dark | system
  engine: 'google',           // google | duckduckgo | bing | ecosia
  onlineSuggestions: true,
  openMode: 'external',       // external | embedded  (modo predeterminado para sitios nuevos)
  externalTarget: 'tab',      // tab (pestaña del sistema / Custom Tab) | chrome (intent a Chrome)
  autoOpen: true,             // abrir la página al navegar sin pasar por la tarjeta
  wallpaper: 'seda',
  userName: '',
  showShortcuts: true,
  showRecent: true,
  showBookmarks: true,
  showClock: true,
  shortcuts: DEFAULT_SHORTCUTS,
  helperServer: '',           // URL del servidor de apoyo opcional (inspector)
  motion: 'full',             // full | reduced
  haptics: true,
  siteModes: {}               // { host: 'embedded' | 'external' }
};

class Bus extends EventTarget {
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  on(type, fn) { const h = (e) => fn(e.detail); this.addEventListener(type, h); return () => this.removeEventListener(type, h); }
}
export const bus = new Bus();

export const settings = { ...DEFAULTS };

export async function loadSettings() {
  const saved = await db.kvGet('settings', {});
  Object.assign(settings, DEFAULTS, saved);
  return settings;
}

export async function setSetting(key, value) {
  settings[key] = value;
  // Copias rápidas en localStorage para aplicar antes del primer pintado.
  if (key === 'theme') localStorage.setItem('moka.theme', value);
  if (key === 'motion') localStorage.setItem('moka.motion', value);
  await db.kvSet('settings', { ...settings });
  bus.emit('settings', { key, value });
}

// Estado de instalación de la PWA (lo rellena app.js).
export const pwa = { prompt: null, standalone: false };
