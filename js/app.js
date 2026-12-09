// Moka — arranque y orquestación.
import { icon, brandMark } from './icons.js';
import { $, esc, haptic, toast, transition } from './ui.js';
import { bus, loadSettings, settings, pwa } from './store.js';
import { Tabs } from './tabs.js';
import { Bookmarks } from './data.js';
import { Downloads } from './downloads.js';
import { initBackHandling, ensureGuard, closeAll, layerCount, topLayer } from './layers.js';
import { native, send, onNative, pageState } from './native.js';
import { faviconUrl, prettyUrl, resolveInput, isSecure, searchQueryOf } from './url.js';
import { renderHome } from './views/home.js';
import { renderPage, openExternal } from './views/page.js';
import { openSearch } from './views/omnibox.js';
import { openTabs } from './views/tabs.js';
import { openMenu } from './views/menu.js';
import { invalidateLocal } from './search.js';
import './views/downloads.js'; // registra el aviso global de descarga terminada

const app = $('#app');
const stage = $('#stage');
const progress = $('#progress');

// ---------- Tema ----------
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && darkMq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const color = Tabs.active?.private ? '#241C17' : dark ? '#1C1612' : '#F5EFE6';
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.setAttribute('content', color); m.removeAttribute('media'); });
  send({ type: 'theme', bg: color, dark: dark || !!Tabs.active?.private });
}
darkMq.addEventListener('change', () => settings.theme === 'system' && transition(applyTheme));
bus.on('apply-theme', applyTheme);

// ---------- Indicador de carga ----------
let progressTimer;
function setLoading({ active, pulse } = {}) {
  const bar = progress.firstElementChild;
  clearTimeout(progressTimer);
  if (active || pulse) {
    progress.classList.add('is-active');
    bar.style.transition = 'none';
    bar.style.transform = 'scaleX(0)';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      bar.style.transition = pulse ? 'transform 700ms cubic-bezier(.22,1,.36,1)' : 'transform 8s cubic-bezier(.1,.7,.2,1)';
      bar.style.transform = pulse ? 'scaleX(1)' : 'scaleX(.85)';
    }));
    if (pulse) progressTimer = setTimeout(() => progress.classList.remove('is-active'), 800);
  } else {
    bar.style.transition = 'transform 300ms cubic-bezier(.22,1,.36,1)';
    bar.style.transform = 'scaleX(1)';
    progressTimer = setTimeout(() => progress.classList.remove('is-active'), 380);
  }
}
bus.on('loading', setLoading);

// Progreso real (app nativa).
function setProgress(p) {
  const bar = progress.firstElementChild;
  clearTimeout(progressTimer);
  progress.classList.add('is-active');
  bar.style.transition = 'transform 260ms cubic-bezier(.22,1,.36,1)';
  bar.style.transform = `scaleX(${Math.max(.05, p / 100)})`;
  if (p >= 100) progressTimer = setTimeout(() => progress.classList.remove('is-active'), 420);
}

// ---------- Escenario ----------
let renderToken = 0;
async function renderStage(reason) {
  const my = ++renderToken;
  const tab = Tabs.active;
  const old = [...stage.children];
  setLoading({ active: false });
  old.forEach((n) => {
    n.classList.add('is-leaving');
    setTimeout(() => n.remove(), 300);
  });
  if (Tabs.url(tab)) renderPage(stage, tab, { reason });
  else { send({ type: 'hidePages' }); syncNativeLayout(); await renderHome(stage, tab); }
  syncNativeLayout();
  if (my !== renderToken) return;
}

// ---------- Dock ----------
const omniText = $('#omniText');
const omniLead = $('#omniLead');
const omniAction = $('#omniAction');
const tabsBtn = $('#btnTabs');
let lastCount = 0;

$('#btnHome').innerHTML = icon('home');
$('#btnMenu').innerHTML = icon('menu');
$('#dockBrand').innerHTML = `${brandMark}<span>Moka</span>`;
$('#immersiveExit').innerHTML = icon('chevronDown');

function updateDock() {
  const tab = Tabs.active;
  const url = Tabs.url(tab);
  app.classList.toggle('is-private', !!tab.private);
  app.classList.toggle('is-home', !url);
  if (url) app.classList.remove('show-omni');
  const count = Tabs.ofKind(tab.private).length;
  tabsBtn.querySelector('.tabs-count').textContent = count > 99 ? ':)' : count;
  if (count !== lastCount && lastCount) { tabsBtn.classList.remove('bump'); void tabsBtn.offsetWidth; tabsBtn.classList.add('bump'); }
  lastCount = count;

  if (url) {
    const q = searchQueryOf(url);
    const { host, rest } = prettyUrl(url);
    omniText.classList.add('has-url');
    omniText.innerHTML = q ? `<span class="host">${esc(q)}</span>` : `<span class="host">${esc(host)}</span><span class="rest">${esc(rest)}</span>`;
    omniLead.innerHTML = q ? icon('search') : tab.private ? icon('mask') : isSecure(url) ? `<img src="${esc(faviconUrl(url, 32))}" alt="" data-letter="${esc(host[0] || '·')}" referrerpolicy="no-referrer">` : icon('unlock');
    omniAction.style.visibility = '';
    omniAction.innerHTML = icon('reload');
    omniAction.setAttribute('aria-label', 'Recargar');
  } else {
    omniText.classList.remove('has-url');
    omniText.textContent = tab.private ? 'Búsqueda privada' : 'Buscar o escribir dirección';
    omniLead.innerHTML = icon(tab.private ? 'mask' : 'search');
    omniAction.style.visibility = 'hidden';
  }
  applyTheme();
}

bus.on('tabs', updateDock);
bus.on('tab', ({ reason }) => {
  if (reason === 'title') { updateDock(); return; }
  renderStage(reason);
  updateDock();
  if (reason === 'navigate' || reason === 'back' || reason === 'forward') ensureGuard();
});
bus.on('history', invalidateLocal);
bus.on('bookmarks', invalidateLocal);
bus.on('settings', ({ key }) => {
  if (['wallpaper', 'showShortcuts', 'showRecent', 'showBookmarks', 'showClock', 'shortcuts', 'userName'].includes(key) && !Tabs.url()) renderStage('settings');
});

// ---------- Controles ----------
const omnibox = $('#omnibox');
let swipe = null;
omnibox.addEventListener('pointerdown', (e) => { if (!e.target.closest('#omniAction')) swipe = { x: e.clientX, y: e.clientY, moved: false }; });
omnibox.addEventListener('pointermove', (e) => {
  if (!swipe) return;
  if (Math.abs(e.clientX - swipe.x) > 10) swipe.moved = true;
});
omnibox.addEventListener('pointerup', (e) => {
  if (!swipe) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  const moved = swipe.moved;
  swipe = null;
  if (moved && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    // Deslizar la barra cambia de pestaña.
    const dir = dx < 0 ? 1 : -1;
    if (Tabs.step(dir)) { haptic(10); omnibox.classList.remove('swipe-left', 'swipe-right'); void omnibox.offsetWidth; omnibox.classList.add(dir > 0 ? 'swipe-left' : 'swipe-right'); }
    return;
  }
  if (!moved && !e.target.closest('#omniAction')) { haptic(); openSearch(); }
});
omnibox.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSearch(); } });

omniAction.addEventListener('click', () => {
  haptic();
  const url = Tabs.url();
  if (!url) return;
  omniAction.classList.remove('is-spinning'); void omniAction.offsetWidth; omniAction.classList.add('is-spinning');
  if (native) send({ type: 'reload', tabId: Tabs.activeId });
  else if (Tabs.modeFor(url) === 'embedded') renderStage('reload');
  else { openExternal(url); setLoading({ pulse: true }); }
});
$('#btnHome').addEventListener('click', () => { haptic(); if (Tabs.url()) Tabs.navigate(''); });
tabsBtn.addEventListener('click', () => { haptic(); openTabs(); });
$('#btnMenu').addEventListener('click', () => { haptic(); openMenu({ applyTheme, setImmersive }); });

// ---------- Modo inmersivo: oculta la barra y usa pantalla completa ----------
function setImmersive(on) {
  app.classList.toggle('is-immersive', on);
  if (native) {
    send({ type: 'immersive', on });
    setTimeout(syncNativeLayout, 40);
    if (on) toast('Pantalla completa · toca arriba o «atrás» para salir', { iconName: 'fullscreen' });
    return;
  }
  if (on && document.fullscreenEnabled && !document.fullscreenElement) {
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  }
  if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (on) toast('Pantalla completa · toca arriba para ver la barra', { iconName: 'fullscreen' });
}
$('#immersiveExit').addEventListener('click', () => { haptic(); setImmersive(false); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) app.classList.remove('is-immersive'); });
bus.on('immersive', setImmersive);

// Mantener pulsado el botón de pestañas: nueva pestaña directa.
let lpTimer;
tabsBtn.addEventListener('pointerdown', () => { lpTimer = setTimeout(() => { lpTimer = null; haptic(20); Tabs.create({ isPrivate: Tabs.active.private }); toast('Nueva pestaña', { iconName: 'plus' }); }, 550); });
['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => tabsBtn.addEventListener(t, () => clearTimeout(lpTimer)));
tabsBtn.addEventListener('contextmenu', (e) => e.preventDefault());

// Botón "atrás" del sistema sin capas abiertas: retrocede en la pestaña.
bus.on('hardware-back', (handled) => {
  if (app.classList.contains('is-immersive')) { setImmersive(false); handled.value = true; return; }
  if (Tabs.back()) handled.value = true;
});

// ---------- Teclado virtual ----------
if (window.visualViewport) {
  const vv = window.visualViewport;
  const onResize = () => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    document.documentElement.style.setProperty('--kb', `${kb > 80 ? kb : 0}px`);
  };
  vv.addEventListener('resize', onResize);
  vv.addEventListener('scroll', onResize);
}

// ---------- PWA: instalación y Service Worker ----------
const standaloneMq = matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)');
pwa.standalone = native || standaloneMq.matches || navigator.standalone === true;
standaloneMq.addEventListener('change', (e) => { pwa.standalone = e.matches; });
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  pwa.prompt = e;
  if (!Tabs.url() && !Tabs.active.private) renderStage('install');
});
window.addEventListener('appinstalled', () => {
  pwa.prompt = null;
  toast('Moka instalada en tu pantalla de inicio', { iconName: 'install' });
});

function registerSW() {
  if (native || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then((reg) => {
    const offer = (w) => toast('Nueva versión de Moka disponible', {
      iconName: 'sparkle', action: 'Actualizar', duration: 15000,
      onAction: () => w.postMessage({ type: 'SKIP_WAITING' })
    });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch(() => {});
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
}

window.addEventListener('offline', () => toast('Sin conexión · la interfaz sigue disponible', { iconName: 'alert', duration: 4000 }));
window.addEventListener('online', () => toast('Conexión recuperada', { iconName: 'check' }));

// ---------- Parámetros de inicio: atajos y "Compartir" ----------
function handleLaunch(p) {
  const action = p.get('action');
  if (!action) return;
  if (action === 'new-tab') Tabs.create();
  else if (action === 'private-tab') Tabs.create({ isPrivate: true });
  else if (action === 'bookmarks') import('./views/bookmarks.js').then((m) => m.openBookmarks());
  else if (action === 'downloads') import('./views/downloads.js').then((m) => m.openDownloads());
  else if (action === 'share') {
    const text = [p.get('url'), p.get('text'), p.get('title')].filter(Boolean).join(' ');
    const found = /(https?:\/\/[^\s<>"']+)/i.exec(text);
    const r = found ? { url: found[1] } : resolveInput(text);
    // Sin gesto del usuario no se puede abrir otra ventana: se muestra la tarjeta.
    if (r) Tabs.create({ url: r.url });
  }
}

// ---------- App nativa: motor de páginas propio ----------
// Las páginas se dibujan en WebViews nativos bajo esta interfaz. La interfaz le
// dice a Android qué parte de la pantalla ocupa (solo la barra, o todo cuando hay
// un menú o panel abierto) y Android le informa de URL, título y progreso reales.
let layoutRaf = 0;
function syncNativeLayout() {
  if (!native) return;
  cancelAnimationFrame(layoutRaf);
  layoutRaf = requestAnimationFrame(() => {
    const immersive = app.classList.contains('is-immersive');
    const full = !Tabs.url() || layerCount() > 0;
    const top = immersive ? 0 : $('#dock').getBoundingClientRect().height;
    const toasts = $('#toasts');
    const toastBottom = toasts.children.length ? toasts.getBoundingClientRect().bottom + 6 : 0;
    send({ type: 'layout', mode: full ? 'full' : 'bar', top, bar: Math.max(top, toastBottom, immersive ? 46 : 0) });
  });
}

if (native) {
  Tabs.engine = {
    canBack: (tab) => !!(Tabs.url(tab) && pageState.get(tab.id)?.canBack),
    canForward: (tab) => !!(Tabs.url(tab) && pageState.get(tab.id)?.canForward),
    back(tab) { if (!this.canBack(tab)) return false; send({ type: 'back', tabId: tab.id }); return true; },
    forward(tab) { if (!this.canForward(tab)) return false; send({ type: 'forward', tabId: tab.id }); return true; },
    close(tab) { pageState.delete(tab.id); send({ type: 'close', tabId: tab.id }); }
  };
  const tabOf = (id) => Tabs.list.find((t) => t.id === id);

  onNative('page', (m) => {
    const tab = tabOf(m.tabId);
    if (!tab) return;
    pageState.set(m.tabId, { canBack: m.canBack, canForward: m.canForward, loading: m.event !== 'finish' });
    if (tab === Tabs.active && Tabs.url(tab)) {
      if (m.event === 'start') setProgress(8);
      else if (m.event === 'progress') setProgress(m.progress);
      else if (m.event === 'finish') setProgress(100);
      updateDock();
    }
  });
  onNative('url', (m) => { const tab = tabOf(m.tabId); if (tab) Tabs.updateUrl(tab, m.url, m.title); });
  onNative('title', (m) => { const tab = tabOf(m.tabId); if (tab && Tabs.url(tab)) Tabs.updateUrl(tab, Tabs.url(tab), m.title); });
  onNative('thumb', (m) => {
    const tab = tabOf(m.tabId);
    if (!tab) return;
    tab.thumb = m.data;
    bus.emit('thumb', tab);
  });
  onNative('crash', (m) => { pageState.delete(m.tabId); if (m.tabId === Tabs.activeId) renderStage('activate'); });
  // Enlaces que abren ventana nueva, o enlaces recibidos de otras apps.
  onNative('newTab', (m) => { const from = tabOf(m.tabId); Tabs.create({ url: m.url, isPrivate: !!from?.private }); });
  onNative('open', (m) => {
    const text = (m.url || m.text || '').trim();
    const found = /(https?:\/\/[^\s<>"']+)/i.exec(text);
    const r = found ? { url: found[1] } : resolveInput(text);
    if (!r) return;
    if (!Tabs.url() && !Tabs.active.private) Tabs.navigate(r.url);
    else Tabs.create({ url: r.url });
  });
  onNative('toast', (m) => toast(m.text, { iconName: m.icon || 'info' }));
  // Botón/gesto "atrás" de Android.
  onNative('back', () => {
    const top = topLayer();
    if (top) { top.close(); return; }
    if (app.classList.contains('is-immersive')) { setImmersive(false); return; }
    if (Tabs.back()) return;
    send({ type: 'exit' });
  });

  bus.on('layers', syncNativeLayout);
  new MutationObserver(syncNativeLayout).observe($('#toasts'), { childList: true });
  window.addEventListener('resize', syncNativeLayout);
}

// ---------- Arranque ----------
async function boot() {
  try {
    await loadSettings();
    await Promise.all([Tabs.init(), Bookmarks.init(), Downloads.init()]);
  } catch (e) {
    console.error(e);
    toast('No se pudo abrir el almacenamiento local. Algunas funciones no estarán disponibles.', { iconName: 'alert', duration: 6000 });
  }
  applyTheme();
  const params = new URLSearchParams(location.search);
  // URL limpia antes de crear las entradas de historial para el botón "atrás".
  history.replaceState(null, '', location.pathname.replace(/share\/?$/, ''));
  initBackHandling();
  updateDock();
  await renderStage('boot');
  handleLaunch(params);
  registerSW();
  send({ type: 'ready' });
}

boot();
// Acceso para depuración desde la consola.
window.moka = { Tabs, settings, closeAll };
