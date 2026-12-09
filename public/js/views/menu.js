// Menú principal (hoja inferior).
import { openSheet } from '../layers.js';
import { icon } from '../icons.js';
import { esc, faviconHtml, haptic, toast, copyText, shareLink } from '../ui.js';
import { settings, setSetting, pwa } from '../store.js';
import { Tabs } from '../tabs.js';
import { Bookmarks } from '../data.js';
import { hostOf } from '../url.js';
import { openExternal } from './page.js';

export function openMenu({ applyTheme }) {
  const tab = Tabs.active;
  const url = Tabs.url(tab);
  const marked = url && Bookmarks.has(url);
  const embedded = url && Tabs.modeFor(url) === 'embedded';
  const dark = document.documentElement.dataset.theme === 'dark';
  const actions = [
    ['new', 'plus', 'Nueva'],
    ['private', 'mask', 'Privada'],
    ['bookmarks', 'star', 'Favoritos'],
    ['history', 'history', 'Historial'],
    ['downloads', 'download', 'Descargas'],
    ['share', 'share', 'Compartir'],
    ['theme', dark ? 'sun' : 'moon', dark ? 'Claro' : 'Oscuro'],
    ['settings', 'settings', 'Ajustes']
  ];

  const layer = openSheet({
    body: `${url ? `<div class="menu-head">
        <span class="row__icon">${faviconHtml(url)}</span>
        <span class="row__main"><div class="row__title">${esc(Tabs.title(tab))}</div><div class="row__sub">${esc(hostOf(url))}</div></span>
        <button class="icon-btn ${marked ? '' : ''}" data-act="star" aria-label="Favorito" style="color:${marked ? 'var(--gold)' : ''}">${icon('star', marked ? 'filled' : '')}</button>
      </div>` : ''}
      <div class="menu-grid">
        ${actions.map(([k, ic, label], i) => `<button class="action" data-act="${k}" style="animation-delay:${i * 25}ms">${icon(ic)}${label}</button>`).join('')}
      </div>
      <div class="menu-list">
        ${url ? `<button class="menu-item" data-act="copy">${icon('link')}Copiar enlace</button>
        <button class="menu-item" data-act="mode">${icon(embedded ? 'external' : 'frame')}${embedded ? 'Usar pestaña del sistema' : 'Probar vista integrada'}<span class="end">${esc(hostOf(url))}</span></button>
        ${/Android/i.test(navigator.userAgent) ? `<button class="menu-item" data-act="chrome">${icon('chrome')}Abrir en Chrome</button>` : ''}
        <button class="menu-item" data-act="download">${icon('download')}Descargar este enlace</button>` : ''}
        ${document.fullscreenEnabled ? `<button class="menu-item" data-act="fullscreen">${icon('fullscreen')}${document.fullscreenElement ? 'Salir de pantalla completa' : 'Pantalla completa'}</button>` : ''}
        ${!pwa.standalone ? `<button class="menu-item" data-act="install">${icon('install')}Instalar Moka</button>` : ''}
      </div>`
  });

  layer.node.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    haptic();
    const act = b.dataset.act;
    const go = (fn) => { layer.close(); setTimeout(fn, 60); };
    switch (act) {
      case 'new': go(() => Tabs.create()); break;
      case 'private': go(() => Tabs.create({ isPrivate: true })); break;
      case 'bookmarks': go(() => import('./bookmarks.js').then((m) => m.openBookmarks())); break;
      case 'history': go(() => import('./history.js').then((m) => m.openHistory())); break;
      case 'downloads': go(() => import('./downloads.js').then((m) => m.openDownloads())); break;
      case 'settings': go(() => import('./settings.js').then((m) => m.openSettings())); break;
      case 'share': layer.close(); shareLink(url || location.href, url ? Tabs.title(tab) : 'Moka'); break;
      case 'copy': layer.close(); copyText(url); break;
      case 'theme': layer.close(); setSetting('theme', dark ? 'light' : 'dark').then(applyTheme); break;
      case 'star': {
        const on = await Bookmarks.toggle({ url, title: Tabs.title(tab) });
        layer.close();
        toast(on ? 'Añadido a favoritos' : 'Quitado de favoritos', { iconName: 'star' });
        break;
      }
      case 'mode': layer.close(); Tabs.rememberMode(url, embedded ? 'external' : 'embedded'); break;
      case 'chrome': layer.close(); openExternal(url, { forceChrome: true }); break;
      case 'download': go(() => import('./downloads.js').then((m) => m.startDownload(url))); break;
      case 'fullscreen':
        layer.close();
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => toast('Pantalla completa no disponible', { iconName: 'alert' }));
        break;
      case 'install': go(() => import('./home.js').then((m) => m.promptInstall())); break;
    }
  });
  return layer;
}

export { settings };
