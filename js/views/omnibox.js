// Buscador a pantalla completa con la barra abajo (alcance del pulgar).
import { openLayer } from '../layers.js';
import { icon } from '../icons.js';
import { esc, faviconHtml, haptic, debounce } from '../ui.js';
import { localSuggestions, remoteSuggestions, QUICK_BANGS } from '../search.js';
import { BANGS, resolveInput, searchUrl, searchQueryOf } from '../url.js';
import { Tabs } from '../tabs.js';

function highlight(text, q) {
  const t = esc(text);
  const query = q.trim();
  if (!query) return t;
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0) return t;
  return esc(text.slice(0, i)) + '<b>' + esc(text.slice(i, i + query.length)) + '</b>' + esc(text.slice(i + query.length));
}

const KIND_ICON = { search: 'search', history: 'history', bookmark: 'star', url: 'globe', bang: 'sparkle', answer: 'calc', remote: 'search' };

function itemHtml(s, q, i) {
  const lead = (s.kind === 'history' || s.kind === 'bookmark') && s.url
    ? `<span class="suggest__icon">${faviconHtml(s.url)}</span>`
    : `<span class="suggest__icon">${icon(KIND_ICON[s.kind] || 'search')}</span>`;
  const fill = s.fill ? `<button class="icon-btn suggest__fill" data-fill="${esc(s.fill)}" aria-label="Completar">${icon('arrowUp')}</button>` : '';
  return `<div class="suggest ${s.kind === 'answer' ? 'suggest--answer' : ''}" data-i="${i}" role="option" style="animation-delay:${Math.min(i, 8) * 22}ms">
    ${lead}
    <span class="suggest__main"><div class="suggest__title">${s.kind === 'answer' ? esc(s.title) : highlight(s.title, q)}</div>${s.sub ? `<div class="suggest__sub">${esc(s.sub)}</div>` : ''}</span>
    ${fill}
  </div>`;
}

export function openSearch({ text = '', newTab = false, isPrivate = Tabs.active.private } = {}) {
  const current = Tabs.url();
  const initial = text || (newTab ? '' : (searchQueryOf(current) || current || ''));
  const layer = openLayer({
    className: 'search-layer',
    html: `<div class="search-layer__bar">
        <form class="field" autocomplete="off">
          ${icon(isPrivate ? 'mask' : 'search')}
          <input type="search" enterkeyhint="go" inputmode="search" autocapitalize="off" autocorrect="off" spellcheck="false"
            placeholder="${isPrivate ? 'Búsqueda privada' : 'Buscar o escribir dirección'}" aria-label="Buscar o escribir dirección">
          <button type="button" class="icon-btn" data-close aria-label="Cerrar" style="width:40px;height:40px">${icon('close')}</button>
        </form>
        <div class="search-layer__chips">
          ${QUICK_BANGS.map((b) => `<button class="chip" data-bang="${b.key}">${esc(b.key)} · ${esc(b.name)}</button>`).join('')}
        </div>
      </div>
      <div class="search-layer__list"><div class="search-layer__inner" role="listbox"></div></div>`
  });
  const input = layer.node.querySelector('input');
  const list = layer.node.querySelector('.search-layer__inner');
  let items = [];
  let remote = [];
  let token = 0;

  const render = (q) => {
    const all = [...items];
    // Sugerencias remotas detrás de la opción "buscar".
    const searchIdx = all.findIndex((x) => x.kind === 'search');
    const rem = remote.map((r) => ({ kind: 'remote', title: r, url: searchUrl(r), fill: r }));
    all.splice(searchIdx >= 0 ? searchIdx + 1 : all.length, 0, ...rem);
    items.rendered = all;
    if (!q.trim()) {
      list.innerHTML = recentHtml();
      return;
    }
    list.innerHTML = all.map((s, i) => itemHtml(s, q, i)).join('');
  };

  // Sin texto: sugiere las pestañas y búsquedas recientes del usuario.
  const recentHtml = () => {
    const others = Tabs.ofKind(isPrivate).filter((t) => Tabs.url(t)).slice(-4);
    items.rendered = others.map((t) => ({ kind: 'history', title: Tabs.title(t), sub: 'Pestaña abierta', url: Tabs.url(t), tabId: t.id }));
    return items.rendered.map((s, i) => itemHtml(s, '', i)).join('');
  };

  const update = async () => {
    const q = input.value;
    const my = ++token;
    items = await localSuggestions(q);
    if (my !== token) return;
    remote = [];
    render(q);
    fetchRemote(q, my);
  };
  const fetchRemote = debounce(async (q, my) => {
    const r = await remoteSuggestions(q, { isPrivate });
    if (my !== token) return;
    remote = r;
    render(q);
  }, 140);

  const go = (url) => {
    haptic(10);
    layer.close();
    if (newTab) Tabs.create({ url, isPrivate });
    else Tabs.navigate(url);
  };

  layer.node.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const r = resolveInput(input.value);
    if (r) go(r.url);
  };
  layer.node.querySelector('[data-close]').onclick = () => layer.close();
  list.addEventListener('click', (e) => {
    const fill = e.target.closest('[data-fill]');
    if (fill) { input.value = fill.dataset.fill; input.focus(); update(); return; }
    const row = e.target.closest('.suggest');
    if (!row) return;
    const s = items.rendered[Number(row.dataset.i)];
    if (s.tabId) { layer.close(); Tabs.activate(s.tabId); return; }
    if (s.kind === 'answer') { input.value = s.fill; input.focus(); update(); return; }
    if (s.url) go(s.url);
  });
  layer.node.querySelectorAll('[data-bang]').forEach((b) => (b.onclick = () => {
    const rest = input.value.replace(/^!?(\S+)\s+/, (m, k) => (BANGS[k.toLowerCase()] ? '' : m)).trim();
    input.value = `${b.dataset.bang} ${rest}`;
    input.focus();
    update();
  }));
  input.addEventListener('input', update);

  input.value = initial;
  render('');
  if (initial) update();
  // Enfoque inmediato para que aparezca el teclado.
  input.focus();
  requestAnimationFrame(() => { input.focus(); input.select(); });
  return layer;
}
