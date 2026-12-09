// Administrador visual de pestañas.
import { openPanel, confirmDialog } from '../layers.js';
import { icon } from '../icons.js';
import { esc, faviconHtml, haptic, toast } from '../ui.js';
import { bus } from '../store.js';
import { send } from '../native.js';
import { Tabs } from '../tabs.js';
import { hostOf, hostTint, searchQueryOf } from '../url.js';

function cardHtml(tab, i) {
  const url = Tabs.url(tab);
  const title = url ? Tabs.title(tab) : (tab.private ? 'Pestaña privada' : 'Nueva pestaña');
  const q = searchQueryOf(url);
  const preview = url && tab.thumb
    ? `<div class="tabcard__preview tabcard__preview--shot"><img src="${tab.thumb}" alt=""></div>`
    : url
    ? `<div class="tabcard__preview" style="background:${hostTint(url)}"><span class="big">${esc((q ? '?' : hostOf(url)[0] || '·').toUpperCase())}</span><span class="host">${esc(q ? `«${q}»` : hostOf(url))}</span></div>`
    : `<div class="tabcard__preview tabcard__preview--home"><span class="big">Moka</span></div>`;
  return `<div class="tabcard ${tab.id === Tabs.activeId ? 'is-active' : ''} ${tab.private ? 'is-private' : ''}" data-id="${tab.id}" role="button" tabindex="0" style="animation-delay:${Math.min(i, 10) * 40}ms">
    <div class="tabcard__head">
      ${url ? faviconHtml(url) : `<span class="mini">M</span>`}
      <span class="tabcard__title">${esc(title)}</span>
      <button class="tabcard__close" data-close-tab aria-label="Cerrar pestaña">${icon('close')}</button>
    </div>
    ${preview}
  </div>`;
}

export function openTabs({ isPrivate = Tabs.active.private } = {}) {
  let mode = !!isPrivate;
  const layer = openPanel({
    title: 'Pestañas',
    className: 'tabs-panel',
    actions: `<button class="icon-btn" data-close-all aria-label="Cerrar todas">${icon('trash')}</button>`,
    body: `<div style="display:flex;justify-content:center;margin:2px 0 18px">
        <div class="segmented" role="tablist">
          <span class="segmented__thumb"></span>
          <button role="tab" data-seg="0">${icon('tabs')}Pestañas <span data-count-0></span></button>
          <button role="tab" data-seg="1">${icon('mask')}Privadas <span data-count-1></span></button>
        </div>
      </div>
      <div class="tab-grid" data-grid></div>`
  });
  const panel = layer.panel;
  const grid = layer.node.querySelector('[data-grid]');
  const fab = document.createElement('button');
  fab.className = 'fab';
  panel.appendChild(fab);

  const moveThumb = () => {
    const btn = layer.node.querySelector(`[data-seg="${mode ? 1 : 0}"]`);
    const thumb = layer.node.querySelector('.segmented__thumb');
    thumb.style.width = `${btn.offsetWidth}px`;
    thumb.style.transform = `translateX(${btn.offsetLeft - 4}px)`;
    layer.node.querySelectorAll('[data-seg]').forEach((b) => b.classList.toggle('is-active', b === btn));
  };

  const render = () => {
    const list = Tabs.ofKind(mode);
    layer.node.querySelector('[data-count-0]').textContent = Tabs.ofKind(false).length;
    layer.node.querySelector('[data-count-1]').textContent = Tabs.ofKind(true).length || '';
    panel.classList.toggle('is-private-mode', mode);
    fab.innerHTML = `${icon(mode ? 'mask' : 'plus')}${mode ? 'Nueva privada' : 'Nueva pestaña'}`;
    grid.innerHTML = list.length
      ? list.map(cardHtml).join('')
      : `<div class="empty" style="grid-column:1/-1">
          <div class="empty__icon">${icon(mode ? 'mask' : 'tabs')}</div>
          <div class="empty__title">${mode ? 'Sin pestañas privadas' : 'Sin pestañas'}</div>
          <p>${mode ? 'Lo que visites en ellas no se guardará en el historial.' : 'Abre una nueva para empezar.'}</p>
        </div>`;
    requestAnimationFrame(moveThumb);
    const active = grid.querySelector('.is-active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  };

  const closeCard = (card) => {
    haptic(12);
    card.classList.add('is-closing');
    const id = card.dataset.id;
    setTimeout(() => {
      const closed = Tabs.close(id);
      render();
      if (closed) toast('Pestaña cerrada', { action: 'Deshacer', iconName: 'trash', onAction: () => { Tabs.restore(closed); render(); } });
    }, 220);
  };

  layer.node.addEventListener('click', async (e) => {
    const seg = e.target.closest('[data-seg]');
    if (seg) { haptic(); mode = seg.dataset.seg === '1'; render(); return; }
    if (e.target.closest('[data-close-all]')) {
      const n = Tabs.ofKind(mode).length;
      if (!n) return;
      const ok = await confirmDialog({ title: `¿Cerrar ${n} ${mode ? 'privadas' : 'pestañas'}?`, ok: 'Cerrar todas', danger: true });
      if (ok) { Tabs.closeAll(mode); render(); }
      return;
    }
    const close = e.target.closest('[data-close-tab]');
    if (close) { e.stopPropagation(); closeCard(close.closest('.tabcard')); return; }
    const card = e.target.closest('.tabcard');
    if (card) { haptic(); Tabs.activate(card.dataset.id); layer.close(); }
  });

  fab.onclick = () => {
    haptic(10);
    Tabs.create({ isPrivate: mode });
    layer.close();
  };

  // Deslizar una tarjeta hacia los lados para cerrarla.
  let drag = null;
  grid.addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.tabcard');
    if (!card || e.target.closest('button')) return;
    drag = { card, x: e.clientX, y: e.clientY, dx: 0, active: false };
  });
  grid.addEventListener('pointermove', (e) => {
    if (!drag) return;
    drag.dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.active && Math.abs(drag.dx) > 12 && Math.abs(drag.dx) > Math.abs(dy) * 1.4) {
      drag.active = true;
      drag.card.style.transition = 'none';
      drag.card.setPointerCapture(e.pointerId);
    }
    if (drag.active) {
      drag.card.style.transform = `translateX(${drag.dx}px) rotate(${drag.dx / 40}deg)`;
      drag.card.style.opacity = String(1 - Math.min(Math.abs(drag.dx) / 260, .7));
    }
  });
  const end = () => {
    if (!drag) return;
    const { card, dx, active } = drag;
    drag = null;
    if (!active) return;
    card.style.transition = '';
    if (Math.abs(dx) > 110) {
      card.style.transform = `translateX(${dx > 0 ? 120 : -120}%) rotate(${dx > 0 ? 8 : -8}deg)`;
      card.style.opacity = '0';
      card.addEventListener('click', (ev) => ev.stopPropagation(), { capture: true, once: true });
      setTimeout(() => closeCard(card), 160);
    } else { card.style.transform = ''; card.style.opacity = ''; }
  };
  grid.addEventListener('pointerup', end);
  grid.addEventListener('pointercancel', end);

  const off = bus.on('tabs', () => { if (!layer.closed) { layer.node.querySelector('[data-count-0]').textContent = Tabs.ofKind(false).length; } });
  // Miniatura real de la pestaña activa (app nativa).
  const offThumb = bus.on('thumb', (t) => {
    const prev = grid.querySelector(`[data-id="${t.id}"] .tabcard__preview`);
    if (prev && t.thumb) { prev.className = 'tabcard__preview tabcard__preview--shot'; prev.innerHTML = `<img src="${t.thumb}" alt="">`; }
  });
  if (Tabs.url()) send({ type: 'thumb', tabId: Tabs.activeId });
  const prevClose = layer.onClose;
  layer.onClose = () => { off(); offThumb(); prevClose && prevClose(); };

  render();
  return layer;
}
