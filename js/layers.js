// Capas (paneles, hojas, diálogos) integradas con el botón "atrás" de Android.
import { $, el, esc, haptic } from './ui.js';
import { bus } from './store.js';

const stack = [];
let skipPops = 0;
let guarded = false;

export function initBackHandling() {
  history.replaceState({ moka: 'root' }, '');
  ensureGuard();
  window.addEventListener('popstate', () => {
    if (skipPops > 0) { skipPops--; return; }
    if (stack.length) { closeLayer(stack[stack.length - 1], true); return; }
    guarded = false;
    // Sin capas abiertas: "atrás" retrocede en la pestaña si es posible.
    const handled = { value: false };
    bus.emit('hardware-back', handled);
    if (handled.value) ensureGuard();
  });
}

// Entrada extra en el historial para capturar el primer "atrás".
export function ensureGuard() {
  if (guarded) return;
  history.pushState({ moka: 'guard' }, '');
  guarded = true;
}

export function layerCount() { return stack.length; }
export function topLayer() { return stack[stack.length - 1] || null; }

export function openLayer({ className = '', html = '', onClose } = {}) {
  const node = el(`<div class="layer ${className}">${html}</div>`);
  const layer = { node, onClose, closed: false };
  stack.push(layer);
  $('#layers').appendChild(node);
  history.pushState({ moka: 'layer', depth: stack.length }, '');
  layer.close = () => closeLayer(layer, false);
  bus.emit('layers');
  return layer;
}

export function closeLayer(layer, fromPop) {
  if (!layer || layer.closed) return;
  layer.closed = true;
  const i = stack.indexOf(layer);
  if (i >= 0) stack.splice(i, 1);
  if (!fromPop) { skipPops++; history.back(); }
  layer.node.classList.add('is-closing');
  const done = () => layer.node.remove();
  const anim = layer.node.querySelector('.panel, .sheet, .dialog') || layer.node;
  let finished = false;
  const finish = () => { if (!finished) { finished = true; done(); bus.emit('layers'); } };
  anim.addEventListener('animationend', finish, { once: true });
  setTimeout(finish, 450);
  layer.onClose && layer.onClose();
}

export function closeAll() {
  [...stack].reverse().forEach((l) => closeLayer(l, false));
}

// ---------- Panel a pantalla completa ----------
export function openPanel({ title, actions = '', body = '', foot = '', className = '', onClose }) {
  const layer = openLayer({
    className,
    onClose,
    html: `<section class="panel" role="dialog" aria-label="${esc(title)}">
      <header class="panel__head">
        <button class="icon-btn" data-close aria-label="Volver"><svg class="i" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <h1 class="panel__title">${esc(title)}</h1>
        ${actions}
      </header>
      <div class="panel__body">${body}</div>
      ${foot ? `<footer class="panel__foot">${foot}</footer>` : ''}
    </section>`
  });
  layer.node.querySelector('[data-close]').onclick = () => { haptic(); layer.close(); };
  layer.body = layer.node.querySelector('.panel__body');
  layer.panel = layer.node.querySelector('.panel');
  return layer;
}

// ---------- Hoja inferior con gesto para cerrar ----------
export function openSheet({ title = '', body = '', className = '', onClose }) {
  const layer = openLayer({
    className,
    onClose,
    html: `<div class="scrim" data-close></div>
      <section class="sheet" role="dialog" aria-label="${esc(title || 'Menú')}">
        <div class="sheet__handle"></div>
        ${title ? `<h2 class="sheet__title">${esc(title)}</h2>` : ''}
        <div class="sheet__body">${body}</div>
      </section>`
  });
  const sheet = layer.node.querySelector('.sheet');
  layer.node.querySelector('[data-close]').onclick = () => layer.close();
  layer.body = sheet.querySelector('.sheet__body');
  dragToClose(sheet, layer);
  return layer;
}

function dragToClose(sheet, layer) {
  let startY = 0, dy = 0, dragging = false;
  sheet.addEventListener('pointerdown', (e) => {
    const body = sheet.querySelector('.sheet__body');
    if (body.contains(e.target) && body.scrollTop > 0) return;
    if (e.target.closest('input, textarea, select')) return;
    dragging = true; startY = e.clientY; dy = 0;
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dy = Math.max(0, e.clientY - startY);
    if (dy > 6) { sheet.style.transition = 'none'; sheet.style.transform = `translateY(${dy}px)`; }
  }, { passive: true });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    sheet.style.transition = 'transform 280ms cubic-bezier(.22,1,.36,1)';
    if (dy > 110) { sheet.style.transform = 'translateY(100%)'; layer.close(); }
    else sheet.style.transform = '';
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

// ---------- Menú desplegable bajo la barra superior ----------
export function openPopover({ body = '', className = '', onClose }) {
  const layer = openLayer({
    className,
    onClose,
    html: `<div class="scrim scrim--soft" data-close></div><section class="popover" role="menu">${body}</section>`
  });
  layer.node.querySelector('[data-close]').onclick = () => layer.close();
  layer.body = layer.node.querySelector('.popover');
  return layer;
}

// ---------- Diálogos ----------
export function confirmDialog({ title, text = '', ok = 'Aceptar', cancel = 'Cancelar', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const layer = openLayer({
      onClose: () => resolve(result),
      html: `<div class="scrim" data-close></div>
        <div class="dialog-wrap"><div class="dialog" role="alertdialog">
          <h2 class="dialog__title">${esc(title)}</h2>
          ${text ? `<p class="dialog__text">${esc(text)}</p>` : ''}
          <div class="dialog__actions">
            <button class="btn btn--ghost btn--sm" data-close>${esc(cancel)}</button>
            <button class="btn ${danger ? 'btn--danger' : 'btn--primary'} btn--sm" data-ok>${esc(ok)}</button>
          </div>
        </div></div>`
    });
    layer.node.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => layer.close()));
    layer.node.querySelector('.dialog-wrap').onclick = (e) => { if (e.target.classList.contains('dialog-wrap')) layer.close(); };
    layer.node.querySelector('[data-ok]').onclick = () => { result = true; layer.close(); };
  });
}

export function formDialog({ title, text = '', fields, ok = 'Guardar' }) {
  return new Promise((resolve) => {
    let result = null;
    const layer = openLayer({
      onClose: () => resolve(result),
      html: `<div class="scrim" data-close></div>
        <div class="dialog-wrap"><form class="dialog" novalidate>
          <h2 class="dialog__title">${esc(title)}</h2>
          ${text ? `<p class="dialog__text">${esc(text)}</p>` : ''}
          ${fields.map((f) => `<label class="label" for="f-${f.name}">${esc(f.label)}</label>
            <input class="input" id="f-${f.name}" name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''} autocomplete="off" autocapitalize="${f.type === 'url' ? 'off' : 'sentences'}" spellcheck="false">`).join('')}
          <div class="dialog__actions">
            <button type="button" class="btn btn--ghost btn--sm" data-close>Cancelar</button>
            <button type="submit" class="btn btn--primary btn--sm">${esc(ok)}</button>
          </div>
        </form></div>`
    });
    const form = layer.node.querySelector('form');
    layer.node.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => layer.close()));
    form.onsubmit = (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      for (const f of fields) if (f.required && !String(data[f.name] || '').trim()) { form.elements[f.name].focus(); return; }
      result = data;
      layer.close();
    };
    setTimeout(() => form.querySelector('input')?.focus(), 250);
  });
}
