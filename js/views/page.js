// Vista de una página web.
//
// Dos motores, elegidos por sitio:
//  · Pestaña del sistema (predeterminado): la página se abre en el motor real
//    de Chrome (Custom Tab sobre la PWA instalada, o pestaña de Chrome). Funciona
//    con cualquier sitio, con sesión, cookies, pagos y descargas reales.
//  · Vista integrada (iframe): solo para sitios que permiten incrustarse.
//    Muchos sitios lo bloquean (X-Frame-Options / CSP frame-ancestors); por eso
//    nunca es el motor universal y siempre hay salida a la pestaña del sistema.
import { icon } from '../icons.js';
import { esc, el, faviconHtml, haptic, toast, copyText, shareLink, timeAgo, formatBytes } from '../ui.js';
import { settings, bus } from '../store.js';
import { Tabs } from '../tabs.js';
import { Bookmarks } from '../data.js';
import { chromeIntent, hostOf, hostTint, isSecure, searchQueryOf } from '../url.js';
import { native, send } from '../native.js';

// ---------- Servidor de apoyo opcional (inspector) ----------
const inspected = new Map();
export async function inspect(url) {
  const base = settings.helperServer.trim().replace(/\/$/, '');
  if (!base || !navigator.onLine) return null;
  if (inspected.has(url)) return inspected.get(url);
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(`${base}/api/inspect?url=${encodeURIComponent(url)}`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const info = await res.json();
    inspected.set(url, info);
    return info;
  } catch { return null; }
}

// ---------- Abrir fuera de la app ----------
export function openExternal(url, { forceChrome = false } = {}) {
  if (native) { send({ type: 'external', url }); return; }
  const android = /Android/i.test(navigator.userAgent);
  const useChrome = (forceChrome || settings.externalTarget === 'chrome') && android;
  const a = document.createElement('a');
  a.href = useChrome ? chromeIntent(url) : url;
  if (!useChrome) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  document.body.appendChild(a);
  a.click();
  a.remove();
  Tabs.active.openedAt = Date.now();
}

// ---------- Render ----------
export function renderPage(stage, tab, { reason } = {}) {
  const url = Tabs.url(tab);
  if (native) return renderNative(stage, tab, url, reason);
  const mode = Tabs.modeFor(url);
  return mode === 'embedded' ? renderFrame(stage, tab, url) : renderCard(stage, tab, url, reason);
}

// App nativa: la página la dibuja un WebView propio de Moka bajo esta capa transparente.
function renderNative(stage, tab, url, reason) {
  const screen = el(`<div class="screen page page--native" data-screen="page"></div>`);
  stage.appendChild(screen);
  if (reason === 'reload') send({ type: 'reload', tabId: tab.id });
  else send({ type: reason === 'navigate' ? 'navigate' : 'show', tabId: tab.id, url, private: !!tab.private, desktop: !!tab.desktop });
  return screen;
}

function renderCard(stage, tab, url, reason) {
  const title = Tabs.title(tab);
  const query = searchQueryOf(url);
  const marked = Bookmarks.has(url);
  const screen = el(`<div class="screen page" data-screen="page">
    <div class="sitecard">
      <div class="sitecard__halo" style="background: radial-gradient(90% 50% at 50% 0%, ${hostTint(url).replace('linear-gradient(150deg, ', '').split(',')[0]}33, transparent 70%)"></div>
      <div class="sitecard__icon">${query ? icon('search') : faviconHtml(url)}</div>
      <h1 class="sitecard__title" data-title>${esc(query ? `«${query}»` : title)}</h1>
      <div class="sitecard__url">${esc(url)}</div>
      <div class="sitecard__meta" data-meta>
        <span class="chip ${isSecure(url) ? 'chip--gold' : ''}">${icon(isSecure(url) ? 'lock' : 'unlock')}${isSecure(url) ? 'Conexión segura' : 'No segura'}</span>
        ${tab.private ? `<span class="chip">${icon('mask')}Privada</span>` : ''}
        ${tab.openedAt ? `<span class="chip" data-opened>${icon('external')}Abierta ${esc(timeAgo(tab.openedAt))}</span>` : ''}
      </div>
      <button class="btn btn--primary sitecard__open" data-open>${icon('external')}${tab.openedAt ? 'Volver a la página' : 'Abrir página'}</button>
      <div class="sitecard__actions">
        <button class="action ${marked ? 'is-on' : ''}" data-star>${icon('star')}Favorito</button>
        <button class="action" data-share>${icon('share')}Compartir</button>
        <button class="action" data-copy>${icon('copy')}Copiar</button>
        <button class="action" data-embed>${icon('frame')}Integrada</button>
      </div>
      <p class="sitecard__note">La página se abre con el motor real de Chrome sobre Moka. Al cerrarla vuelves aquí, con tus pestañas, favoritos e historial intactos.</p>
    </div>
  </div>`);
  stage.appendChild(screen);

  // Navegación directa desde la barra: abrir sin pasos extra (dentro del gesto del usuario).
  if (reason === 'navigate' && settings.autoOpen) {
    openExternal(url);
    bus.emit('loading', { pulse: true });
    const opened = screen.querySelector('[data-open]');
    opened.innerHTML = `${icon('external')}Volver a la página`;
  }

  // Datos del servidor de apoyo (título real, tipo de contenido).
  inspect(url).then((info) => {
    if (!info || !screen.isConnected) return;
    if (info.title && !query) {
      screen.querySelector('[data-title]').textContent = info.title;
      Tabs.setTitle(tab, url, info.title);
    }
    const meta = screen.querySelector('[data-meta]');
    if (info.contentType && !/html/.test(info.contentType)) {
      meta.insertAdjacentHTML('beforeend', `<span class="chip chip--gold">${icon('file')}${esc(info.contentType.split(';')[0])}${info.contentLength ? ' · ' + formatBytes(info.contentLength) : ''}</span>`);
      screen.querySelector('.sitecard__actions').insertAdjacentHTML('beforeend', `<button class="action" data-download>${icon('download')}Descargar</button>`);
      screen.querySelector('.sitecard__actions').style.gridTemplateColumns = 'repeat(5, 1fr)';
    }
    if (info.frameable === true) meta.insertAdjacentHTML('beforeend', `<span class="chip">${icon('frame')}Admite vista integrada</span>`);
  });

  screen.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    haptic();
    if (t.matches('[data-open]')) { openExternal(url); t.innerHTML = `${icon('external')}Volver a la página`; }
    else if (t.matches('[data-star]')) {
      const on = await Bookmarks.toggle({ url, title: Tabs.title(tab) });
      t.classList.toggle('is-on', on);
      toast(on ? 'Añadido a favoritos' : 'Quitado de favoritos', { iconName: 'star' });
    }
    else if (t.matches('[data-share]')) shareLink(url, Tabs.title(tab));
    else if (t.matches('[data-copy]')) copyText(url);
    else if (t.matches('[data-embed]')) {
      const info = await inspect(url);
      if (info && info.frameable === false) {
        toast('Este sitio no permite la vista integrada', { iconName: 'alert' });
        return;
      }
      Tabs.rememberMode(url, 'embedded');
    }
    else if (t.matches('[data-download]')) {
      const { startDownload } = await import('./downloads.js');
      startDownload(url);
    }
  });
  return screen;
}

function renderFrame(stage, tab, url) {
  const screen = el(`<div class="screen page page--frame" data-screen="page">
    <iframe class="page__frame" title="${esc(Tabs.title(tab))}"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-presentation"
      allow="fullscreen; clipboard-write; autoplay; encrypted-media; picture-in-picture; geolocation"
      referrerpolicy="strict-origin-when-cross-origin" loading="eager"></iframe>
  </div>`);
  const frame = screen.querySelector('iframe');
  let loaded = false;
  bus.emit('loading', { active: true });

  const showHint = (text) => {
    if (screen.querySelector('.page__hint')) return;
    screen.insertAdjacentHTML('beforeend', `<div class="page__hint">
      <p>${esc(text)}</p>
      <button class="btn btn--primary btn--sm" data-out>${icon('external')}Abrir</button>
      <button class="icon-btn" data-dismiss aria-label="Cerrar aviso" style="width:36px;height:36px">${icon('close')}</button>
    </div>`);
  };

  frame.addEventListener('load', () => {
    loaded = true;
    frame.classList.add('is-ready');
    bus.emit('loading', { active: false });
    // No es posible leer el contenido de otro origen: avisamos con discreción.
    setTimeout(() => screen.isConnected && showHint('¿Ves un error o la página en blanco? Este sitio puede bloquear la vista integrada.'), 1500);
    setTimeout(() => screen.querySelector('.page__hint')?.remove(), 9000);
  });
  setTimeout(() => {
    if (!loaded && screen.isConnected) { bus.emit('loading', { active: false }); showHint('La página tarda en responder. Puedes abrirla en la pestaña del sistema.'); }
  }, 12000);

  screen.addEventListener('click', (e) => {
    if (e.target.closest('[data-out]')) { haptic(); Tabs.rememberMode(url, 'external'); openExternal(url); }
    if (e.target.closest('[data-dismiss]')) e.target.closest('.page__hint').remove();
  });

  stage.appendChild(screen);
  inspect(url).then((info) => {
    if (info && info.frameable === false && screen.isConnected) {
      showHint('Este sitio bloquea la vista integrada.');
    }
  });
  frame.src = url;
  return screen;
}
