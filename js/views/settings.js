// Configuración.
import { openPanel, confirmDialog, formDialog } from '../layers.js';
import { icon } from '../icons.js';
import { esc, haptic, toast, formatBytes, transition } from '../ui.js';
import { settings, setSetting, bus, DEFAULT_SHORTCUTS, pwa } from '../store.js';
import { History, Bookmarks } from '../data.js';
import { Downloads } from '../downloads.js';
import { openDB } from '../db.js';
import { native, send } from '../native.js';
import { ENGINES } from '../url.js';
import { invalidateLocal } from '../search.js';

const VERSION = '1.1.0';

const sw = (key, on) => `<label class="switch"><input type="checkbox" data-switch="${key}" ${on ? 'checked' : ''}><span></span></label>`;
const opts = (key, list, cur) => `<div class="opts">${list.map(([v, l]) => `<button class="opt ${String(cur) === String(v) ? 'is-active' : ''}" data-opt="${key}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>`;
const item = (ic, title, desc, end = '') => `<div class="setting"><span class="setting__icon">${icon(ic)}</span><span class="setting__main"><div class="setting__title">${title}</div>${desc ? `<div class="setting__desc">${desc}</div>` : ''}</span>${end}</div>`;
const stack = (ic, title, desc, body) => `<div class="setting setting--stack"><span class="setting__icon">${icon(ic)}</span><span class="setting__main"><div class="setting__title">${title}</div>${desc ? `<div class="setting__desc">${desc}</div>` : ''}</span>${body}</div>`;
const action = (ic, title, desc, act, danger) => `<button class="setting" data-act="${act}"><span class="setting__icon" ${danger ? 'style="color:var(--danger)"' : ''}>${icon(ic)}</span><span class="setting__main"><div class="setting__title" ${danger ? 'style="color:var(--danger)"' : ''}>${title}</div>${desc ? `<div class="setting__desc">${desc}</div>` : ''}</span>${icon('forward')}</button>`;
const group = (title, body, id = '') => `<section class="settings-group" ${id ? `id="set-${id}"` : ''}><h2 class="settings-group__title">${title}</h2><div class="card settings-card">${body}</div></section>`;

function body() {
  const s = settings;
  return `<div class="wrap">
    ${group('Apariencia', `
      ${stack('palette', 'Tema', 'Claro marfil, oscuro chocolate o según el sistema.', opts('theme', [['light', 'Claro'], ['dark', 'Oscuro'], ['system', 'Sistema']], s.theme))}
      ${item('motion', 'Animaciones reducidas', 'Menos movimiento en toda la interfaz.', sw('motionReduced', s.motion === 'reduced'))}
      ${item('vibrate', 'Respuesta háptica', 'Vibración suave al tocar.', sw('haptics', s.haptics))}
    `)}
    ${group('Página de inicio', `
      ${stack('image', 'Fondo', '', `<div class="opts">${['seda', 'crema', 'canela', 'noche', 'liso'].map((w) => `<button class="swatch ${s.wallpaper === w ? 'is-active' : ''}" data-opt="wallpaper" data-v="${w}" data-wall="${w}" aria-label="${w}"></button>`).join('')}</div>`)}
      ${action('user', 'Tu nombre', s.userName ? esc(s.userName) : 'Para el saludo de la página de inicio', 'name')}
      ${item('sparkle', 'Reloj', '', sw('showClock', s.showClock))}
      ${item('grid', 'Accesos directos', '', sw('showShortcuts', s.showShortcuts))}
      ${item('history', 'Visitas recientes', '', sw('showRecent', s.showRecent))}
      ${item('star', 'Favoritos', '', sw('showBookmarks', s.showBookmarks))}
      ${action('retry', 'Restablecer accesos', 'Vuelve a los accesos directos iniciales', 'resetShortcuts')}
    `, 'home')}
    ${group('Búsqueda', `
      ${stack('search', 'Motor de búsqueda', '', opts('engine', Object.entries(ENGINES).map(([k, e]) => [k, e.name]), s.engine))}
      ${item('sparkle', 'Sugerencias en línea', 'Envía lo que escribes a Google para sugerir búsquedas. Nunca en modo privado.', sw('onlineSuggestions', s.onlineSuggestions))}
      <div class="setting"><span class="setting__icon">${icon('info')}</span><span class="setting__main"><div class="setting__desc">Atajos: <b>yt</b> YouTube · <b>w</b> Wikipedia · <b>maps</b> Mapas · <b>img</b> Imágenes · <b>tr</b> Traductor · <b>gh</b> GitHub. Escribe operaciones como <b>12*3+4</b> para calcular.</div></span></div>
    `)}
    ${native ? group('Navegador', `
      ${action('globe', 'Navegador predeterminado', 'Abre los enlaces de otras apps con Moka', 'defaultBrowser')}
      ${action('trash', 'Borrar cookies y caché de sitios', 'Cierra sesión en las páginas web', 'clearCookies', true)}
    `) : group('Navegación', `
      ${action('download', 'App para Android', 'Páginas dentro de Moka, sin barra de Chrome (APK)', 'apk')}
      ${stack('external', 'Modo de apertura para sitios nuevos', 'La pestaña del sistema funciona con cualquier sitio. La vista integrada solo con los que permiten incrustarse.', opts('openMode', [['external', 'Pestaña del sistema'], ['embedded', 'Vista integrada']], s.openMode))}
      ${stack('chrome', 'Abrir páginas en', 'Pestaña sobre Moka (vuelves con «atrás») o la app completa de Chrome.', opts('externalTarget', [['tab', 'Pestaña sobre Moka'], ['chrome', 'App de Chrome']], s.externalTarget))}
      ${item('forward', 'Abrir al navegar', 'Abre la página directamente al pulsar Ir, sin pasar por la tarjeta.', sw('autoOpen', s.autoOpen))}
      ${action('frame', 'Preferencias por sitio', `${Object.keys(s.siteModes).length} sitios con modo guardado`, 'siteModes')}
      ${action('server', 'Servidor de apoyo', s.helperServer ? esc(s.helperServer) : 'Opcional: títulos reales y detección de vista integrada', 'server')}
    `)}
    ${group('Datos y privacidad', `
      <div class="setting"><span class="setting__icon">${icon('database')}</span><span class="setting__main"><div class="setting__title">Almacenamiento</div><div class="setting__desc" data-usage>Calculando…</div></span></div>
      ${action('lock', 'Proteger datos', 'Pide al sistema que no borre los datos de Moka', 'persist')}
      ${action('upload', 'Exportar favoritos', 'Archivo JSON', 'export')}
      ${action('download', 'Importar favoritos', 'Desde un archivo JSON de Moka', 'import')}
      ${action('history', 'Borrar historial', '', 'clearHistory', true)}
      ${action('trash', 'Borrar todos los datos', 'Historial, favoritos, descargas, pestañas y ajustes', 'clearAll', true)}
    `)}
    ${group('Acerca de Moka', `<div class="about">
      <div class="brand" style="font-size:26px">Moka <span style="font-family:var(--font-ui);font-size:12px;color:var(--text-3);font-weight:600">v${VERSION}${pwa.standalone ? ' · instalada' : ''}</span></div>
      ${native ? `<h4>App nativa</h4>
      <ul>
        <li>Las páginas se muestran dentro de Moka con el motor web de Android (Chromium), sin barra de Chrome.</li>
        <li>URL, título y progreso reales; atrás y adelante de verdad en cada pestaña.</li>
        <li>Descargas con el gestor de Android, en la carpeta Descargas.</li>
        <li>Puede ser tu navegador predeterminado.</li>
      </ul>
      <h4>Límites</h4>
      <ul>
        <li>Algunos inicios de sesión (p. ej. Google en ciertas apps) pueden rechazar navegadores basados en WebView.</li>
        <li>Las pestañas privadas comparten cookies con las normales mientras la app está abierta.</li>
      </ul>` : `<h4>Lo que hace como PWA</h4>
      <ul>
        <li>Pestañas, favoritos, historial y descargas propios, guardados en tu dispositivo (IndexedDB).</li>
        <li>Abre las páginas con el motor real de Chrome, por lo que cualquier sitio funciona.</li>
        <li>Vista integrada para sitios que lo permiten.</li>
        <li>Recibe enlaces compartidos desde otras apps (menú Compartir › Moka).</li>
        <li>Interfaz disponible sin conexión.</li>
      </ul>
      <h4>Lo que una PWA no puede hacer</h4>
      <ul>
        <li>Mostrar dentro de sí cualquier sitio: muchos bloquean la incrustación.</li>
        <li>Leer el contenido o la URL de las páginas abiertas en Chrome, ni bloquear anuncios en ellas.</li>
        <li>Ser el navegador predeterminado de Android.</li>
        <li>Descargar archivos de servidores sin CORS con progreso propio (se delega en el sistema).</li>
      </ul>`}
    </div>`)}
  </div>`;
}

export function openSettings(section) {
  const layer = openPanel({ title: 'Ajustes', body: body() });

  const refreshUsage = async () => {
    const u = await Downloads.usage();
    const el = layer.node.querySelector('[data-usage]');
    if (!el) return;
    el.textContent = u && u.quota ? `${formatBytes(u.usage)} usados de ${formatBytes(u.quota)} disponibles${u.persisted ? ' · protegido' : ''}` : 'No disponible en este navegador';
  };

  const rerender = () => {
    const y = layer.body.scrollTop;
    layer.body.innerHTML = body();
    layer.body.scrollTop = y;
    refreshUsage();
  };

  layer.node.addEventListener('change', async (e) => {
    const key = e.target.dataset.switch;
    if (!key) return;
    haptic();
    if (key === 'motionReduced') {
      await setSetting('motion', e.target.checked ? 'reduced' : 'full');
      document.documentElement.dataset.motion = e.target.checked ? 'reduced' : '';
    } else await setSetting(key, e.target.checked);
  });

  layer.node.addEventListener('click', async (e) => {
    const opt = e.target.closest('[data-opt]');
    if (opt) {
      haptic();
      const key = opt.dataset.opt;
      await setSetting(key, opt.dataset.v);
      if (key === 'theme') transition(() => { bus.emit('apply-theme'); rerender(); });
      else rerender();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    haptic();
    switch (act) {
      case 'name': {
        const d = await formDialog({ title: 'Tu nombre', fields: [{ name: 'n', label: 'Nombre', value: settings.userName, placeholder: 'Opcional' }] });
        if (d) { await setSetting('userName', d.n.trim().slice(0, 30)); rerender(); }
        break;
      }
      case 'resetShortcuts':
        await setSetting('shortcuts', DEFAULT_SHORTCUTS);
        toast('Accesos restablecidos');
        break;
      case 'siteModes': {
        const entries = Object.entries(settings.siteModes);
        if (!entries.length) { toast('No hay preferencias guardadas', { iconName: 'info' }); break; }
        if (await confirmDialog({ title: 'Preferencias por sitio', text: entries.map(([h, m]) => `${h}: ${m === 'embedded' ? 'integrada' : 'sistema'}`).join(' · '), ok: 'Olvidarlas todas', danger: true })) {
          await setSetting('siteModes', {}); rerender();
        }
        break;
      }
      case 'server': {
        const d = await formDialog({
          title: 'Servidor de apoyo',
          text: 'Moka funciona sin él. Si despliegas el servidor incluido (carpeta server/), Moka podrá mostrar títulos reales y saber qué sitios admiten la vista integrada.',
          fields: [{ name: 's', label: 'URL del servidor', type: 'url', value: settings.helperServer, placeholder: 'https://moka.ejemplo.com' }]
        });
        if (!d) break;
        const url = d.s.trim().replace(/\/$/, '');
        if (url) {
          try {
            const r = await fetch(`${url}/api/health`, { cache: 'no-store' });
            if (!r.ok) throw new Error();
            toast('Servidor conectado', { iconName: 'server' });
          } catch { toast('No responde; se guarda igualmente', { iconName: 'alert' }); }
        }
        await setSetting('helperServer', url);
        rerender();
        break;
      }
      case 'persist': {
        if (!navigator.storage?.persist) { toast('No disponible en este navegador', { iconName: 'alert' }); break; }
        const ok = await navigator.storage.persist();
        toast(ok ? 'Datos protegidos' : 'El sistema no lo concedió (suele concederse a apps instaladas)', { iconName: ok ? 'lock' : 'alert', duration: 4500 });
        refreshUsage();
        break;
      }
      case 'defaultBrowser': send({ type: 'defaultBrowser' }); break;
      case 'apk': location.href = 'https://github.com/yonathanpartida8/BrowserPG/releases/download/apk/Moka.apk'; break;
      case 'clearCookies':
        if (await confirmDialog({ title: '¿Borrar cookies y caché?', text: 'Se cerrará la sesión en los sitios web. Tus favoritos, historial y descargas no se tocan.', ok: 'Borrar', danger: true })) {
          send({ type: 'clearCookies' });
          toast('Cookies y caché borradas', { iconName: 'trash' });
        }
        break;
      case 'export': {
        const json = await Bookmarks.exportJSON();
        if (native) { send({ type: 'share', text: json, title: 'Favoritos de Moka' }); break; }
        const file = new File([json], `moka-favoritos-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: 'Favoritos de Moka' }); } catch { /* cancelado */ }
        } else {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(file); a.download = file.name; a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        }
        break;
      }
      case 'import': {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'application/json,.json';
        input.onchange = async () => {
          try {
            const n = await Bookmarks.importJSON(await input.files[0].text());
            invalidateLocal();
            toast(`${n} favoritos importados`, { iconName: 'star' });
          } catch { toast('El archivo no es válido', { iconName: 'alert' }); }
        };
        input.click();
        break;
      }
      case 'clearHistory':
        if (await confirmDialog({ title: '¿Borrar todo el historial?', ok: 'Borrar', danger: true })) { await History.clear(); invalidateLocal(); toast('Historial borrado', { iconName: 'trash' }); }
        break;
      case 'clearAll':
        if (await confirmDialog({ title: '¿Borrar todos los datos?', text: 'Se eliminarán historial, favoritos, descargas, pestañas y ajustes de este dispositivo. No se puede deshacer.', ok: 'Borrar todo', danger: true })) {
          (await openDB()).close();
          send({ type: 'clearCookies' });
          await new Promise((r) => { const q = indexedDB.deleteDatabase('moka'); q.onsuccess = q.onerror = q.onblocked = r; });
          localStorage.clear();
          const keys = await caches.keys();
          await Promise.all(keys.filter((k) => k.startsWith('moka-favicons')).map((k) => caches.delete(k)));
          location.replace('./');
        }
        break;
    }
  });

  refreshUsage();
  if (section) setTimeout(() => layer.node.querySelector(`#set-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 380);
  return layer;
}
