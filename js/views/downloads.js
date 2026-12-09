// Descargas: nueva descarga, progreso, abrir, guardar, compartir, errores.
import { openPanel, openLayer, confirmDialog } from '../layers.js';
import { icon } from '../icons.js';
import { esc, haptic, toast, formatBytes, timeAgo } from '../ui.js';
import { bus } from '../store.js';
import { Downloads, kindOf, extOf } from '../downloads.js';
import { Tabs } from '../tabs.js';
import { resolveInput, hostOf } from '../url.js';
import { native, send } from '../native.js';

const KIND_ICON = { image: 'image', video: 'video', audio: 'music', pdf: 'doc', text: 'doc', archive: 'archive', doc: 'doc', file: 'file' };
const KIND_LABEL = { image: 'Imagen', video: 'Vídeo', audio: 'Audio', pdf: 'PDF', text: 'Texto', archive: 'Archivo comprimido', doc: 'Documento', file: 'Archivo' };

export async function startDownload(url, { silent = false } = {}) {
  try {
    const p = Downloads.start(url, { isPrivate: Tabs.active.private });
    if (!silent) toast('Descarga iniciada', { iconName: 'download', action: 'Ver', onAction: () => openDownloads() });
    const rec = await p;
    if (rec.status === 'error' && !silent) {
      toast(rec.code === 'cors' ? 'El sitio no permite descargar desde la app' : 'La descarga falló', {
        iconName: 'alert', action: rec.code === 'cors' ? 'Con el sistema' : 'Ver', duration: 6000,
        onAction: () => (rec.code === 'cors' ? Downloads.delegate(rec.id) : openDownloads())
      });
    }
    return rec;
  } catch (e) {
    toast(e.message, { iconName: 'alert', duration: 5000 });
    return null;
  }
}

function itemHtml(r) {
  const kind = kindOf(r.mime, r.name);
  const ext = extOf(r.name);
  const pct = r.size ? Math.min(100, (r.received / r.size) * 100) : 0;
  let status = '';
  let bar = '';
  let actions = '';
  switch (r.status) {
    case 'queued':
    case 'downloading':
      bar = `<div class="dl__bar ${r.size ? '' : 'is-indeterminate'}"><span style="transform:scaleX(${pct / 100})"></span></div>`;
      status = `<span>${formatBytes(r.received)}${r.size ? ` de ${formatBytes(r.size)}` : ''}</span><span>${r.size ? `${Math.floor(pct)} %` : 'Descargando…'}</span>`;
      actions = `<button class="btn btn--ghost btn--sm" data-a="cancel">${icon('close')}Cancelar</button>`;
      break;
    case 'done':
      status = `<span>${KIND_LABEL[kind]}${ext ? ` · .${esc(ext)}` : ''} · ${formatBytes(r.size)}${native ? ' · en Descargas' : ''}</span><span>${timeAgo(r.finishedAt || r.createdAt)}</span>`;
      actions = `<button class="btn btn--primary btn--sm" data-a="open">${icon('open')}Abrir</button>
        ${native ? '' : `<button class="btn btn--soft btn--sm" data-a="save">${icon('save')}Guardar</button>`}
        <button class="btn btn--soft btn--sm" data-a="share">${icon('share')}Compartir</button>`;
      break;
    case 'external':
      status = `<span>Descargado por el sistema · consulta la notificación de Chrome o la carpeta Descargas</span>`;
      actions = `<button class="btn btn--soft btn--sm" data-a="delegate">${icon('retry')}Repetir</button>`;
      break;
    default: // error | canceled
      status = `<span class="err">${esc(r.error || 'Error')}</span>`;
      actions = `<button class="btn btn--soft btn--sm" data-a="retry">${icon('retry')}Reintentar</button>
        ${r.code === 'cors' || r.code === 'http' ? `<button class="btn btn--ghost btn--sm" data-a="delegate">${icon('external')}Con el sistema</button>` : ''}`;
  }
  return `<article class="card dl" data-id="${esc(r.id)}" data-status="${r.status}">
    <div class="dl__top">
      <span class="dl__type">${icon(r.status === 'error' ? 'alert' : KIND_ICON[kind])}</span>
      <div class="row__main"><div class="row__title">${esc(r.name)}</div><div class="row__sub">${esc(hostOf(r.url) || r.url.slice(0, 40))}${r.private ? ' · privada' : ''}</div></div>
      ${r.status === 'downloading' || r.status === 'queued' ? '' : `<button class="icon-btn" data-a="remove" aria-label="Eliminar">${icon('trash')}</button>`}
    </div>
    ${bar}
    <div class="dl__status">${status}</div>
    <div class="dl__actions">${actions}</div>
  </article>`;
}

// Visor interno para tipos que el navegador sabe mostrar.
async function viewFile(rec) {
  if (native) { send({ type: 'dlOpen', nativeId: rec.nativeId }); return; }
  const blob = await Downloads.file(rec.id);
  if (!blob) { toast('El archivo ya no está disponible', { iconName: 'alert' }); return; }
  const kind = kindOf(rec.mime, rec.name);
  if (!['image', 'video', 'audio', 'text'].includes(kind)) {
    // PDF, ZIP, APK, documentos…: Android los abre con la app adecuada.
    const how = navigator.canShare ? 'share' : 'save';
    if (how === 'share') {
      try { await Downloads.share(rec.id); } catch (e) { toast(e.message, { iconName: 'alert' }); }
    } else {
      await Downloads.saveToDevice(rec.id);
      toast('Guardado. Ábrelo desde la notificación de descarga', { iconName: 'save', duration: 5000 });
    }
    return;
  }
  const src = URL.createObjectURL(blob);
  let inner = '';
  if (kind === 'image') inner = `<img src="${src}" alt="${esc(rec.name)}" style="max-width:100%;max-height:100%;object-fit:contain;margin:auto;border-radius:12px">`;
  if (kind === 'video') inner = `<video src="${src}" controls playsinline autoplay style="width:100%;max-height:100%;border-radius:12px;background:#000"></video>`;
  if (kind === 'audio') inner = `<div class="empty"><div class="empty__icon">${icon('music')}</div><audio src="${src}" controls autoplay style="width:100%;margin-top:12px"></audio></div>`;
  if (kind === 'text') {
    const text = (await blob.slice(0, 2_000_000).text());
    inner = `<pre style="white-space:pre-wrap;word-break:break-word;font-size:13px;margin:0">${esc(text)}</pre>`;
  }
  const layer = openPanel({
    title: rec.name,
    actions: `<button class="icon-btn" data-share aria-label="Compartir">${icon('share')}</button>`,
    body: `<div style="display:flex;min-height:100%;align-items:center;justify-content:center">${inner}</div>`,
    onClose: () => setTimeout(() => URL.revokeObjectURL(src), 600)
  });
  layer.node.querySelector('.panel__title').style.fontSize = '20px';
  layer.node.querySelector('[data-share]').onclick = () => Downloads.share(rec.id).catch((e) => toast(e.message, { iconName: 'alert' }));
}

export function openDownloads() {
  const layer = openPanel({
    title: 'Descargas',
    actions: `<button class="icon-btn" data-clear aria-label="Borrar lista">${icon('trash')}</button>`,
    body: `<div class="wrap">
      <form class="card dl-new" data-new>
        <label class="field">${icon('link')}<input name="url" type="url" inputmode="url" placeholder="Pega el enlace de un archivo" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
        <button class="btn btn--primary btn--block" type="submit">${icon('download')}Descargar</button>
      </form>
      <div data-storage class="row__sub" style="margin:0 6px 4px"></div>
      <div data-list class="cards"></div>
    </div>`
  });
  const list = layer.node.querySelector('[data-list]');

  const renderStorage = async () => {
    const u = await Downloads.usage();
    const box = layer.node.querySelector('[data-storage]');
    if (!u || !u.quota) { box.innerHTML = ''; return; }
    box.innerHTML = `Espacio de la app: ${formatBytes(u.usage)} de ${formatBytes(u.quota)}${u.persisted ? ' · protegido' : ''}
      <div class="storage-meter"><span style="width:${Math.max(1, (u.usage / u.quota) * 100).toFixed(1)}%"></span></div>`;
  };

  const render = async () => {
    const rows = await Downloads.list();
    if (!rows.length) {
      list.innerHTML = `<div class="empty"><div class="empty__icon">${icon('download')}</div>
        <div class="empty__title">Sin descargas</div>
        <p>${native ? 'Pega un enlace arriba o descarga desde cualquier página. Los archivos se guardan en la carpeta Descargas del teléfono.' : 'Pega un enlace arriba o usa «Descargar este enlace» desde el menú. Los archivos se guardan dentro de Moka hasta que los guardes en el dispositivo.'}</p></div>`;
    } else list.innerHTML = rows.map(itemHtml).join('');
    renderStorage();
  };

  // Actualización en vivo del elemento que progresa.
  const onUpdate = (rec) => {
    if (layer.closed) return;
    if (!rec) { render(); return; }
    const node = list.querySelector(`[data-id="${CSS.escape(rec.id)}"]`);
    if (!node) { render(); return; }
    const fresh = document.createElement('div');
    fresh.innerHTML = itemHtml(rec);
    const n = fresh.firstElementChild;
    n.style.animation = 'none';
    // Solo se reemplaza el contenido para mantener la animación de la barra fluida.
    const bar = node.querySelector('.dl__bar span');
    const newBar = n.querySelector('.dl__bar span');
    if (bar && newBar && node.dataset.status === rec.status) {
      bar.style.transform = newBar.style.transform;
      node.querySelector('.dl__status').innerHTML = n.querySelector('.dl__status').innerHTML;
    } else node.replaceWith(n);
  };

  layer.node.querySelector('[data-new]').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = e.target.elements.url;
    const r = resolveInput(input.value);
    if (!r || r.type !== 'url') { toast('Escribe un enlace válido', { iconName: 'alert' }); return; }
    haptic(10);
    input.value = '';
    input.blur();
    startDownload(r.url, { silent: true });
  });

  layer.node.addEventListener('click', async (e) => {
    if (e.target.closest('[data-clear]')) {
      haptic();
      if (await confirmDialog({ title: '¿Borrar todas las descargas?', text: 'Se eliminarán los archivos guardados dentro de Moka. Los que ya guardaste en el dispositivo no se tocan.', ok: 'Borrar', danger: true })) {
        await Downloads.clearFinished();
        toast('Descargas borradas', { iconName: 'trash' });
      }
      return;
    }
    const btn = e.target.closest('[data-a]');
    if (!btn) return;
    haptic();
    const id = btn.closest('[data-id]').dataset.id;
    const rec = await Downloads.get(id);
    try {
      switch (btn.dataset.a) {
        case 'cancel': Downloads.cancel(id); break;
        case 'retry': Downloads.retry(id); break;
        case 'delegate': await Downloads.delegate(id); toast('Enviado al gestor de descargas del sistema', { iconName: 'external' }); break;
        case 'open': await viewFile(rec); break;
        case 'save': {
          const how = await Downloads.saveToDevice(id);
          if (how !== 'canceled') toast(how === 'picker' ? 'Archivo guardado' : 'Guardando en Descargas del dispositivo', { iconName: 'save' });
          break;
        }
        case 'share': await Downloads.share(id); break;
        case 'remove': {
          const card = btn.closest('.dl');
          card.style.transition = 'opacity 220ms, transform 220ms';
          card.style.opacity = '0'; card.style.transform = 'translateX(30px)';
          setTimeout(() => Downloads.remove(id), 200);
          break;
        }
      }
    } catch (err) { toast(err.message || 'No se pudo completar la acción', { iconName: 'alert' }); }
  });

  const off = bus.on('downloads', onUpdate);
  const prev = layer.onClose;
  layer.onClose = () => { off(); prev && prev(); };
  render();
  return layer;
}

// Aviso global cuando termina una descarga.
bus.on('download-started', (rec) => {
  toast(`Descargando ${rec.name}`, { iconName: 'download', action: 'Ver', onAction: () => openDownloads() });
});

bus.on('download-done', (rec) => {
  toast(`${rec.name} · listo`, { iconName: 'check', action: 'Abrir', onAction: () => viewFile(rec) });
});

export { openLayer };
