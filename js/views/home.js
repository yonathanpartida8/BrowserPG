// Página de inicio (nueva pestaña), personalizable.
import { icon } from '../icons.js';
import { esc, el, faviconHtml, haptic, timeAgo, toast } from '../ui.js';
import { settings, setSetting, pwa } from '../store.js';
import { History, Bookmarks } from '../data.js';
import { Tabs } from '../tabs.js';
import { formDialog } from '../layers.js';
import { openSearch } from './omnibox.js';
import { hostOf, resolveInput } from '../url.js';
import { native } from '../native.js';

function greeting() {
  const h = new Date().getHours();
  const name = settings.userName ? `, ${settings.userName}` : '';
  if (h < 6) return `Buenas noches${name}`;
  if (h < 13) return `Buenos días${name}`;
  if (h < 20) return `Buenas tardes${name}`;
  return `Buenas noches${name}`;
}

const clock = () => new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const dateStr = () => new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });

function shortcutHtml(s, i) {
  return `<div class="shortcut-wrap"><a class="shortcut" href="${esc(s.url)}" data-sc="${i}" style="animation-delay:${80 + i * 35}ms">
    <span class="shortcut__icon">${faviconHtml(s.url)}</span>
    <span class="shortcut__label">${esc(s.title)}</span>
  </a></div>`;
}

function rowHtml(r, i, sub) {
  return `<a class="row" href="${esc(r.url)}" data-open style="animation-delay:${i * 40}ms">
    <span class="row__icon">${faviconHtml(r.url)}</span>
    <span class="row__main"><div class="row__title">${esc(r.title || hostOf(r.url))}</div><div class="row__sub">${esc(sub)}</div></span>
  </a>`;
}

export async function renderHome(stage, tab) {
  const isPrivate = tab.private;
  const screen = el(`<div class="screen home" data-screen="home"></div>`);
  const wall = isPrivate ? 'noche' : settings.wallpaper;

  if (isPrivate) {
    screen.innerHTML = `
      <div class="home__bg" data-wall="${wall}"></div>
      <div class="home__hero">
        <div class="empty__icon" style="margin:0 auto 18px;background:rgba(197,164,109,.14);color:var(--champagne)">${icon('mask')}</div>
        <div class="home__clock" style="font-size:44px">Pestaña privada</div>
        <div class="home__greet">Sin rastro en este dispositivo</div>
      </div>
      <button class="searchpill" data-search>${icon('search')}<span>Búsqueda privada</span></button>
      <div class="card about" style="margin-top:26px">
        <h4>Moka no guardará</h4>
        <ul><li>El historial de navegación de esta pestaña.</li><li>Las búsquedas ni las sugerencias en línea (se desactivan).</li><li>La pestaña al cerrar la app.</li></ul>
        <h4>Ten en cuenta</h4>
        <ul><li>${native ? 'Las páginas privadas no usan la caché, pero las cookies se comparten con las pestañas normales mientras la app está abierta.' : 'Las páginas se abren en el navegador del sistema: usa también su modo incógnito si necesitas que no guarde cookies.'}</li><li>Tu proveedor de Internet y los sitios visitados pueden ver tu actividad.</li><li>Los favoritos y descargas que crees sí se pueden guardar.</li></ul>
      </div>`;
  } else {
    const shortcuts = settings.shortcuts || [];
    screen.innerHTML = `
      <div class="home__bg" data-wall="${wall}"></div>
      <div class="home__hero">
        ${settings.showClock ? `<div class="home__clock" data-clock>${clock()}</div>` : ''}
        <div class="home__greet">${esc(greeting())}</div>
        <div class="home__date">${esc(dateStr())}</div>
      </div>
      <button class="searchpill" data-search>${icon('search')}<span>Buscar o escribir dirección</span><span class="g">G</span></button>
      ${pwa.prompt && !pwa.standalone ? `<div class="card install-banner">
        <img src="./icons/icon-96.png" alt="">
        <div class="row__main"><div class="row__title">Instala Moka</div><div class="row__sub">Pantalla completa y acceso desde el inicio</div></div>
        <button class="btn btn--primary btn--sm" data-install>Instalar</button></div>` : ''}
      ${settings.showShortcuts ? `<section class="section">
        <div class="section__head"><h2 class="section__title">Accesos</h2><button class="link-btn" data-edit>Editar</button></div>
        <div class="shortcuts">
          ${shortcuts.map(shortcutHtml).join('')}
          <div class="shortcut-wrap"><button class="shortcut shortcut--add" data-add style="animation-delay:${80 + shortcuts.length * 35}ms">
            <span class="shortcut__icon">${icon('plus')}</span><span class="shortcut__label">Añadir</span></button></div>
        </div>
      </section>` : ''}
      <section class="section" data-recent hidden>
        <div class="section__head"><h2 class="section__title">Recientes</h2><button class="link-btn" data-goto="history">Ver todo</button></div>
        <div class="card list" data-list></div>
      </section>
      <section class="section" data-bookmarks hidden>
        <div class="section__head"><h2 class="section__title">Favoritos</h2><button class="link-btn" data-goto="bookmarks">Ver todo</button></div>
        <div class="card list" data-list></div>
      </section>
      <div class="home__customize"><button class="chip" data-customize>${icon('palette')}Personalizar inicio</button></div>`;
  }
  stage.appendChild(screen);

  // Rellena secciones asíncronas.
  if (!isPrivate) {
    if (settings.showRecent) {
      const recent = await History.recent(5);
      if (recent.length) {
        const sec = screen.querySelector('[data-recent]');
        sec.hidden = false;
        sec.querySelector('[data-list]').innerHTML = recent.map((r, i) => rowHtml(r, i, `${hostOf(r.url)} · ${timeAgo(r.visitedAt)}`)).join('');
      }
    }
    if (settings.showBookmarks) {
      const marks = (await Bookmarks.all()).slice(0, 5);
      if (marks.length) {
        const sec = screen.querySelector('[data-bookmarks]');
        sec.hidden = false;
        sec.querySelector('[data-list]').innerHTML = marks.map((r, i) => rowHtml(r, i, hostOf(r.url))).join('');
      }
    }
  }

  // Al desplazar, el buscador grande sube a la barra superior.
  const pill = screen.querySelector('.searchpill');
  const app = document.getElementById('app');
  app.classList.remove('show-omni');
  if (pill && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(([entry]) => {
      if (!screen.isConnected || screen.classList.contains('is-leaving')) { io.disconnect(); return; }
      if (Tabs.active === tab && !Tabs.url(tab)) app.classList.toggle('show-omni', !entry.isIntersecting);
    }, { root: screen, rootMargin: `-${document.getElementById('dock').offsetHeight}px 0px 0px 0px`, threshold: 0 });
    io.observe(pill);
  }

  // Reloj vivo.
  const clockEl = screen.querySelector('[data-clock]');
  if (clockEl) {
    const t = setInterval(() => { if (!clockEl.isConnected) clearInterval(t); else clockEl.textContent = clock(); }, 10000);
  }

  // Interacción.
  screen.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-search]')) { haptic(); openSearch(); return; }
    if (t.closest('[data-customize]')) { haptic(); import('./settings.js').then((m) => m.openSettings('home')); return; }
    if (t.closest('[data-install]')) { haptic(); promptInstall(); return; }
    const goto = t.closest('[data-goto]');
    if (goto) { haptic(); import(`./${goto.dataset.goto}.js`).then((m) => (goto.dataset.goto === 'history' ? m.openHistory() : m.openBookmarks())); return; }
    if (t.closest('[data-edit]')) {
      haptic();
      const editing = screen.classList.toggle('is-editing');
      t.closest('[data-edit]').textContent = editing ? 'Listo' : 'Editar';
      screen.querySelectorAll('.shortcut-wrap').forEach((w) => {
        const a = w.querySelector('[data-sc]');
        if (!a) return;
        if (editing) w.insertAdjacentHTML('beforeend', `<button class="shortcut__remove" data-remove="${a.dataset.sc}" aria-label="Quitar">${icon('close')}</button>`);
        else w.querySelector('.shortcut__remove')?.remove();
      });
      return;
    }
    const rm = t.closest('[data-remove]');
    if (rm) {
      haptic(12);
      const list = [...settings.shortcuts];
      const [removed] = list.splice(Number(rm.dataset.remove), 1);
      const wrap = rm.closest('.shortcut-wrap');
      wrap.style.transition = 'transform 260ms cubic-bezier(.22,1,.36,1), opacity 260ms';
      wrap.style.transform = 'scale(.6)'; wrap.style.opacity = '0';
      await setSetting('shortcuts', list);
      setTimeout(() => {
        // Reindexar sin salir del modo edición.
        screen.querySelectorAll('[data-sc]').forEach((a) => {
          const i = settings.shortcuts.findIndex((s) => s.url === a.getAttribute('href'));
          a.dataset.sc = i;
          const b = a.parentElement.querySelector('[data-remove]');
          if (b) b.dataset.remove = i;
        });
        wrap.remove();
      }, 260);
      toast(`«${removed.title}» quitado`, { action: 'Deshacer', iconName: 'trash', onAction: () => setSetting('shortcuts', [...settings.shortcuts, removed]).then(() => bus_rerender()) });
      return;
    }
    if (t.closest('[data-add]')) {
      haptic();
      const data = await formDialog({
        title: 'Nuevo acceso',
        fields: [
          { name: 'title', label: 'Nombre', placeholder: 'Mi sitio', required: true },
          { name: 'url', label: 'Dirección', type: 'url', placeholder: 'ejemplo.com', required: true }
        ],
        ok: 'Añadir'
      });
      if (!data) return;
      const r = resolveInput(data.url);
      if (!r || r.type !== 'url') { toast('La dirección no es válida', { iconName: 'alert' }); return; }
      await setSetting('shortcuts', [...settings.shortcuts, { title: data.title.trim(), url: r.url }]);
      bus_rerender();
      return;
    }
    if (screen.classList.contains('is-editing') && t.closest('[data-sc]')) { e.preventDefault(); return; }
    const link = t.closest('a[href]');
    if (link) {
      e.preventDefault();
      haptic();
      Tabs.navigate(link.href);
    }
  });

  function bus_rerender() {
    if (screen.isConnected && Tabs.active === tab && !Tabs.url(tab)) {
      screen.remove();
      renderHome(stage, tab);
    }
  }
  return screen;
}

export async function promptInstall() {
  if (!pwa.prompt) {
    toast('Usa el menú de Chrome › «Añadir a pantalla de inicio»', { iconName: 'install', duration: 5000 });
    return;
  }
  pwa.prompt.prompt();
  const { outcome } = await pwa.prompt.userChoice;
  pwa.prompt = null;
  if (outcome === 'accepted') toast('Moka se está instalando', { iconName: 'install' });
}
