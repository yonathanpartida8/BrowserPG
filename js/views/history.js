// Historial: buscar, editar y eliminar.
import { openPanel, openSheet, formDialog } from '../layers.js';
import { icon } from '../icons.js';
import { esc, faviconHtml, haptic, toast, copyText, debounce, dayLabel, timeOf } from '../ui.js';
import { bus } from '../store.js';
import { History, Bookmarks } from '../data.js';
import { Tabs } from '../tabs.js';
import { hostOf, isHttp } from '../url.js';
import { invalidateLocal } from '../search.js';

const PAGE = 150;

export function openHistory() {
  let limit = PAGE;
  let query = '';
  let rows = [];
  const layer = openPanel({
    title: 'Historial',
    actions: `<button class="icon-btn" data-clear aria-label="Borrar historial">${icon('trash')}</button>`,
    body: `<div class="wrap">
      <label class="field field--search">${icon('search')}<input type="search" placeholder="Buscar en el historial" data-q enterkeyhint="search"></label>
      ${Tabs.active.private ? `<div class="card about" style="margin:6px 0 4px">${icon('mask')} Estás en una pestaña privada: lo que visites en ella no aparecerá aquí.</div>` : ''}
      <div data-list></div>
    </div>`
  });
  const list = layer.node.querySelector('[data-list]');

  const render = async () => {
    rows = await History.recent(limit + 1, query);
    const more = rows.length > limit;
    rows = rows.slice(0, limit);
    if (!rows.length) {
      list.innerHTML = `<div class="empty"><div class="empty__icon">${icon('history')}</div>
        <div class="empty__title">${query ? 'Sin resultados' : 'Historial vacío'}</div>
        <p>${query ? 'Prueba con otras palabras.' : 'Las páginas que visites aparecerán aquí, agrupadas por día.'}</p></div>`;
      return;
    }
    let html = '';
    let day = '';
    rows.forEach((r, i) => {
      const d = dayLabel(r.visitedAt);
      if (d !== day) { if (day) html += '</div></div>'; day = d; html += `<div class="list-group"><div class="list-group__label">${esc(d)}</div><div class="card list">`; }
      html += `<div class="row" data-i="${i}" style="animation-delay:${Math.min(i, 12) * 25}ms">
        <span class="row__icon">${faviconHtml(r.url)}</span>
        <span class="row__main"><div class="row__title">${esc(r.title || hostOf(r.url))}</div><div class="row__sub">${timeOf(r.visitedAt)} · ${esc(hostOf(r.url))}${r.visits > 1 ? ` · ${r.visits} visitas` : ''}</div></span>
        <span class="row__end"><button class="icon-btn" data-more aria-label="Opciones">${icon('menu')}</button></span>
      </div>`;
    });
    html += '</div></div>';
    if (more) html += `<div style="display:flex;justify-content:center;margin-top:16px"><button class="btn btn--soft btn--sm" data-more-rows>Cargar más</button></div>`;
    list.innerHTML = html;
  };

  const actions = async (r) => {
    const marked = Bookmarks.has(r.url);
    const sheet = openSheet({
      body: `<div class="menu-head"><span class="row__icon">${faviconHtml(r.url)}</span><span class="row__main"><div class="row__title">${esc(r.title)}</div><div class="row__sub">${esc(r.url)}</div></span></div>
        <button class="menu-item" data-a="open">${icon('external')}Abrir</button>
        <button class="menu-item" data-a="new">${icon('plus')}Abrir en nueva pestaña</button>
        <button class="menu-item" data-a="star">${icon('star')}${marked ? 'Quitar de favoritos' : 'Añadir a favoritos'}</button>
        <button class="menu-item" data-a="edit">${icon('edit')}Editar</button>
        <button class="menu-item" data-a="copy">${icon('copy')}Copiar enlace</button>
        <button class="menu-item" data-a="del" style="color:var(--danger)">${icon('trash')}Eliminar del historial</button>`
    });
    sheet.node.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a) return;
      haptic();
      sheet.close();
      if (a === 'open') { layer.close(); Tabs.navigate(r.url); }
      if (a === 'new') { layer.close(); Tabs.create({ url: r.url }); }
      if (a === 'star') { const on = await Bookmarks.toggle(r); toast(on ? 'Añadido a favoritos' : 'Quitado de favoritos', { iconName: 'star' }); }
      if (a === 'copy') copyText(r.url);
      if (a === 'del') {
        await History.remove(r.id);
        invalidateLocal();
        toast('Eliminado del historial', { iconName: 'trash', action: 'Deshacer', onAction: () => History.update(r) });
      }
      if (a === 'edit') {
        const data = await formDialog({ title: 'Editar entrada', fields: [
          { name: 'title', label: 'Título', value: r.title, required: true },
          { name: 'url', label: 'Dirección', value: r.url, type: 'url', required: true }
        ] });
        if (!data) return;
        if (!isHttp(data.url)) { toast('La dirección debe empezar por http(s)://', { iconName: 'alert' }); return; }
        await History.update({ ...r, title: data.title.trim(), url: data.url.trim(), host: hostOf(data.url) });
        invalidateLocal();
      }
    });
  };

  layer.node.addEventListener('click', async (e) => {
    if (e.target.closest('[data-more-rows]')) { limit += PAGE; render(); return; }
    if (e.target.closest('[data-clear]')) { haptic(); clearSheet(); return; }
    const row = e.target.closest('.row');
    if (!row) return;
    const r = rows[Number(row.dataset.i)];
    haptic();
    if (e.target.closest('[data-more]')) { actions(r); return; }
    layer.close();
    Tabs.navigate(r.url);
  });

  const clearSheet = () => {
    const sheet = openSheet({
      title: 'Borrar historial',
      body: `<button class="menu-item" data-h="1">${icon('history')}Última hora</button>
        <button class="menu-item" data-h="24">${icon('history')}Últimas 24 horas</button>
        <button class="menu-item" data-h="168">${icon('history')}Últimos 7 días</button>
        <button class="menu-item" data-h="all" style="color:var(--danger)">${icon('trash')}Todo el historial</button>`
    });
    sheet.node.addEventListener('click', async (e) => {
      const h = e.target.closest('[data-h]')?.dataset.h;
      if (!h) return;
      haptic(14);
      sheet.close();
      await History.clear(h === 'all' ? null : Date.now() - Number(h) * 3600000);
      invalidateLocal();
      toast('Historial borrado', { iconName: 'trash' });
    });
  };

  layer.node.querySelector('[data-q]').addEventListener('input', debounce((e) => { query = e.target.value; limit = PAGE; render(); }, 160));
  const off = bus.on('history', () => !layer.closed && render());
  const prev = layer.onClose;
  layer.onClose = () => { off(); prev && prev(); };
  render();
  return layer;
}
