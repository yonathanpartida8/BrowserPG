// Menú principal: se despliega desde la barra superior.
import { openPopover } from '../layers.js';
import { icon } from '../icons.js';
import { esc, faviconHtml, haptic, toast, copyText, shareLink } from '../ui.js';
import { setSetting, pwa } from '../store.js';
import { Tabs } from '../tabs.js';
import { Bookmarks } from '../data.js';
import { hostOf } from '../url.js';
import { openExternal } from './page.js';
import { native, send } from '../native.js';

export function openMenu({ applyTheme, setImmersive }) {
  const tab = Tabs.active;
  const url = Tabs.url(tab);
  const marked = url && Bookmarks.has(url);
  const embedded = url && Tabs.modeFor(url) === 'embedded';
  const dark = document.documentElement.dataset.theme === 'dark';
  const android = /Android/i.test(navigator.userAgent);
  let n = 0;
  const item = (act, ic, label, end = '') =>
    `<button class="menu-item" data-act="${act}" style="animation-delay:${40 + n++ * 18}ms">${icon(ic)}${label}${end ? `<span class="end">${esc(end)}</span>` : ''}</button>`;

  const layer = openPopover({
    body: `
      <div class="menu-icons">
        <button class="icon-btn" data-act="back" aria-label="Atrás" ${Tabs.canBack() ? '' : 'disabled'}>${icon('back')}</button>
        <button class="icon-btn" data-act="forward" aria-label="Adelante" ${Tabs.canForward() ? '' : 'disabled'}>${icon('forward')}</button>
        <button class="icon-btn ${marked ? 'is-on' : ''}" data-act="star" aria-label="Favorito" ${url ? '' : 'disabled'}>${icon('star', marked ? 'filled' : '')}</button>
        <button class="icon-btn" data-act="share" aria-label="Compartir">${icon('share')}</button>
        <button class="icon-btn" data-act="reload" aria-label="Recargar" ${url ? '' : 'disabled'}>${icon('reload')}</button>
      </div>
      ${url ? `<div class="menu-head">
        <span class="row__icon">${faviconHtml(url)}</span>
        <span class="row__main"><div class="row__title">${esc(Tabs.title(tab))}</div><div class="row__sub">${esc(hostOf(url))}</div></span>
      </div>` : ''}
      ${item('new', 'plus', 'Nueva pestaña')}
      ${item('private', 'mask', 'Nueva pestaña privada')}
      <div class="menu-sep"></div>
      ${item('bookmarks', 'star', 'Favoritos')}
      ${item('history', 'history', 'Historial')}
      ${item('downloads', 'download', 'Descargas')}
      <div class="menu-sep"></div>
      ${url ? item('copy', 'link', 'Copiar enlace') : ''}
      ${url && !native ? item('mode', embedded ? 'external' : 'frame', embedded ? 'Usar pestaña del sistema' : 'Probar vista integrada') : ''}
      ${url && native ? item('desktop', 'frame', tab.desktop ? 'Versión móvil' : 'Versión de escritorio') : ''}
      ${url && (android || native) ? item('chrome', 'chrome', native ? 'Abrir con otra app' : 'Abrir en Chrome') : ''}
      ${url ? item('download', 'download', 'Descargar este enlace') : ''}
      ${item('immersive', 'fullscreen', 'Pantalla completa')}
      ${item('theme', dark ? 'sun' : 'moon', dark ? 'Tema claro' : 'Tema oscuro')}
      ${!pwa.standalone ? item('install', 'install', 'Instalar Moka') : ''}
      ${item('settings', 'settings', 'Ajustes')}`
  });

  layer.node.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    haptic();
    const act = b.dataset.act;
    const go = (fn) => { layer.close(); setTimeout(fn, 60); };
    switch (act) {
      case 'back': layer.close(); Tabs.back(); break;
      case 'forward': layer.close(); Tabs.forward(); break;
      case 'reload': layer.close(); document.getElementById('omniAction').click(); break;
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
      case 'desktop':
        layer.close();
        tab.desktop = !tab.desktop;
        send({ type: 'desktop', tabId: tab.id, on: tab.desktop });
        toast(tab.desktop ? 'Versión de escritorio' : 'Versión móvil', { iconName: 'frame' });
        break;
      case 'download': go(() => import('./downloads.js').then((m) => m.startDownload(url))); break;
      case 'immersive': layer.close(); setImmersive(true); break;
      case 'install': go(() => import('./home.js').then((m) => m.promptInstall())); break;
    }
  });
  return layer;
}
