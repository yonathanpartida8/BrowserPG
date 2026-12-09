// Favoritos: buscar, añadir, editar y eliminar.
import { openPanel, openSheet, formDialog } from '../layers.js';
import { icon } from '../icons.js';
import { esc, faviconHtml, haptic, toast, copyText, debounce } from '../ui.js';
import { bus } from '../store.js';
import { Bookmarks } from '../data.js';
import { Tabs } from '../tabs.js';
import { hostOf, resolveInput } from '../url.js';
import { invalidateLocal } from '../search.js';

async function editDialog(row = {}) {
  const data = await formDialog({
    title: row.id ? 'Editar favorito' : 'Nuevo favorito',
    fields: [
      { name: 'title', label: 'Nombre', value: row.title, required: true, placeholder: 'Mi sitio' },
      { name: 'url', label: 'Dirección', value: row.url, type: 'url', required: true, placeholder: 'ejemplo.com' },
      { name: 'folder', label: 'Carpeta (opcional)', value: row.folder, placeholder: 'Lectura, Trabajo…' }
    ]
  });
  if (!data) return null;
  const r = resolveInput(data.url);
  if (!r || r.type !== 'url') { toast('La dirección no es válida', { iconName: 'alert' }); return null; }
  return { ...row, title: data.title.trim(), url: r.url, folder: (data.folder || '').trim() };
}

export function openBookmarks() {
  let query = '';
  let rows = [];
  const layer = openPanel({
    title: 'Favoritos',
    actions: `<button class="icon-btn" data-add aria-label="Añadir favorito">${icon('plus')}</button>`,
    body: `<div class="wrap">
      <label class="field field--search">${icon('search')}<input type="search" placeholder="Buscar en favoritos" data-q enterkeyhint="search"></label>
      <div data-list></div>
    </div>`
  });
  const list = layer.node.querySelector('[data-list]');

  const render = async () => {
    rows = await Bookmarks.all(query);
    if (!rows.length) {
      list.innerHTML = `<div class="empty"><div class="empty__icon">${icon('star')}</div>
        <div class="empty__title">${query ? 'Sin resultados' : 'Aún no hay favoritos'}</div>
        <p>${query ? 'Prueba con otras palabras.' : 'Toca la estrella en el menú o en una página para guardarla aquí.'}</p>
        ${query ? '' : `<button class="btn btn--soft btn--sm" style="margin-top:18px" data-add>${icon('plus')}Añadir favorito</button>`}</div>`;
      return;
    }
    // Agrupar por carpeta.
    const groups = new Map();
    rows.forEach((r, i) => {
      const k = r.folder || '';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push([r, i]);
    });
    const keys = [...groups.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, 'es')));
    list.innerHTML = keys.map((k) => `<div class="list-group">
      ${k ? `<div class="list-group__label">${icon('folder', '')} ${esc(k)}</div>` : (keys.length > 1 ? `<div class="list-group__label">Sin carpeta</div>` : '')}
      <div class="card list">${groups.get(k).map(([r, i]) => `<div class="row" data-i="${i}" style="animation-delay:${Math.min(i, 12) * 25}ms">
        <span class="row__icon">${faviconHtml(r.url)}</span>
        <span class="row__main"><div class="row__title">${esc(r.title)}</div><div class="row__sub">${esc(hostOf(r.url))}</div></span>
        <span class="row__end"><button class="icon-btn" data-more aria-label="Opciones">${icon('menu')}</button></span>
      </div>`).join('')}</div></div>`).join('');
  };

  const add = async () => {
    const cur = Tabs.url();
    const r = await editDialog(cur && !Bookmarks.has(cur) ? { url: cur, title: Tabs.title() } : {});
    if (!r) return;
    await Bookmarks.add(r);
    invalidateLocal();
    toast('Favorito guardado', { iconName: 'star' });
  };

  const actions = (r) => {
    const sheet = openSheet({
      body: `<div class="menu-head"><span class="row__icon">${faviconHtml(r.url)}</span><span class="row__main"><div class="row__title">${esc(r.title)}</div><div class="row__sub">${esc(r.url)}</div></span></div>
        <button class="menu-item" data-a="new">${icon('plus')}Abrir en nueva pestaña</button>
        <button class="menu-item" data-a="private">${icon('mask')}Abrir en pestaña privada</button>
        <button class="menu-item" data-a="edit">${icon('edit')}Editar</button>
        <button class="menu-item" data-a="copy">${icon('copy')}Copiar enlace</button>
        <button class="menu-item" data-a="del" style="color:var(--danger)">${icon('trash')}Eliminar</button>`
    });
    sheet.node.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      haptic();
      sheet.close();
      if (a === 'new') { layer.close(); Tabs.create({ url: r.url }); }
      if (a === 'private') { layer.close(); Tabs.create({ url: r.url, isPrivate: true }); }
      if (a === 'copy') copyText(r.url);
      if (a === 'edit') { const n = await editDialog(r); if (n) { await Bookmarks.update(n); invalidateLocal(); } }
      if (a === 'del') {
        const removed = await Bookmarks.remove(r.id);
        invalidateLocal();
        toast('Favorito eliminado', { iconName: 'trash', action: 'Deshacer', onAction: () => Bookmarks.restore(removed) });
      }
    });
  };

  layer.node.addEventListener('click', (e) => {
    if (e.target.closest('[data-add]')) { haptic(); add(); return; }
    const row = e.target.closest('.row');
    if (!row) return;
    haptic();
    const r = rows[Number(row.dataset.i)];
    if (e.target.closest('[data-more]')) { actions(r); return; }
    layer.close();
    Tabs.navigate(r.url);
  });

  layer.node.querySelector('[data-q]').addEventListener('input', debounce((e) => { query = e.target.value; render(); }, 140));
  const off = bus.on('bookmarks', () => !layer.closed && render());
  const prev = layer.onClose;
  layer.onClose = () => { off(); prev && prev(); };
  render();
  return layer;
}
