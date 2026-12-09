/* Moka — Service Worker
 * - Precarga la interfaz (app shell) para que funcione sin conexión.
 * - Navegaciones: red primero, con respaldo a la interfaz en caché.
 * - Recursos propios: caché primero.
 * - Favicons de terceros: stale-while-revalidate en una caché limitada.
 * No intercepta ni modifica páginas de terceros: no puede (ni debe) hacerlo.
 */
const VERSION = 'moka-v1.2.0';
const SHELL = `${VERSION}-shell`;
const RUNTIME = `${VERSION}-runtime`;
const FAVICONS = 'moka-favicons';
const FAVICON_LIMIT = 200;

const SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './js/app.js',
  './js/theme-boot.js',
  './share/index.html',
  './share/share.js',
  './js/db.js',
  './js/native.js',
  './js/store.js',
  './js/url.js',
  './js/ui.js',
  './js/icons.js',
  './js/tabs.js',
  './js/search.js',
  './js/data.js',
  './js/downloads.js',
  './js/layers.js',
  './js/views/home.js',
  './js/views/page.js',
  './js/views/tabs.js',
  './js/views/omnibox.js',
  './js/views/menu.js',
  './js/views/history.js',
  './js/views/bookmarks.js',
  './js/views/downloads.js',
  './js/views/settings.js',
  './fonts/manrope.woff2',
  './fonts/cormorant-500.woff2',
  './fonts/cormorant-600.woff2',
  './fonts/cormorant-500-italic.woff2',
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((c) => c.addAll(SHELL_FILES.map((u) => new Request(u, { cache: 'reload' }))))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('moka-v') && !k.startsWith(VERSION)).map((k) => caches.delete(k)));
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

async function trimCache(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Navegaciones dentro del alcance (incluye ./share del share_target y atajos).
  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith((async () => {
      try {
        const preload = await event.preloadResponse;
        if (preload) return preload;
        const res = await fetch(req);
        if (res.ok) return res;
        throw new Error('HTTP ' + res.status);
      } catch {
        const cache = await caches.open(SHELL);
        return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  // API opcional del servidor de apoyo: nunca en caché.
  if (url.origin === self.location.origin && url.pathname.includes('/api/')) return;

  // Recursos propios: caché primero, luego red (y se guarda).
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      const res = await fetch(req);
      if (res.ok) (await caches.open(RUNTIME)).put(req, res.clone());
      return res;
    })());
    return;
  }

  // Favicons (Google S2): respuesta rápida desde caché y actualización en segundo plano.
  if (url.hostname === 'www.google.com' && url.pathname.startsWith('/s2/favicons')) {
    event.respondWith((async () => {
      const cache = await caches.open(FAVICONS);
      const cached = await cache.match(req);
      const network = fetch(req, { mode: 'no-cors' }).then(async (res) => {
        await cache.put(req, res.clone());
        trimCache(FAVICONS, FAVICON_LIMIT);
        return res;
      }).catch(() => cached);
      return cached || network;
    })());
  }
  // Todo lo demás (descargas, sugerencias, servidor externo) pasa directo a la red.
});
