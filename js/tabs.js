// Gestor de pestañas internas.
import { db } from './db.js';
import { bus, settings, setSetting } from './store.js';
import { History } from './data.js';
import { hostOf, titleFromUrl } from './url.js';
import { debounce } from './ui.js';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

function makeTab({ url = '', title = '', isPrivate = false } = {}) {
  const now = Date.now();
  return {
    id: uid(),
    private: isPrivate,
    stack: [{ url, title: title || (url ? titleFromUrl(url) : 'Nueva pestaña') }],
    index: 0,
    createdAt: now,
    updatedAt: now
  };
}

export const Tabs = {
  list: [],
  activeId: null,
  // Motor de páginas opcional (app nativa): { back, forward, canBack, canForward, close }.
  engine: null,

  async init() {
    const saved = await db.getAll('tabs');
    this.list = saved.sort((a, b) => a.order - b.order).map(({ order, ...t }) => t);
    const active = await db.kvGet('activeTab', null);
    if (!this.list.length) this.list.push(makeTab());
    this.activeId = this.list.some((t) => t.id === active) ? active : this.list[this.list.length - 1].id;
  },

  get active() { return this.list.find((t) => t.id === this.activeId) || this.list[0]; },
  entry(tab = this.active) { return tab.stack[tab.index]; },
  url(tab = this.active) { return this.entry(tab).url; },
  title(tab = this.active) { return this.entry(tab).title; },
  ofKind(isPrivate) { return this.list.filter((t) => !!t.private === !!isPrivate); },

  modeFor(url) {
    const host = hostOf(url);
    return settings.siteModes[host] || settings.openMode;
  },

  async rememberMode(url, mode) {
    const host = hostOf(url);
    if (!host) return;
    await setSetting('siteModes', { ...settings.siteModes, [host]: mode });
    bus.emit('tab', { tab: this.active, reason: 'mode' });
  },

  create({ url = '', isPrivate = false, activate = true, title = '' } = {}) {
    const tab = makeTab({ url, isPrivate, title });
    const i = this.list.findIndex((t) => t.id === this.activeId);
    this.list.splice(i + 1, 0, tab);
    if (activate) this.activeId = tab.id;
    if (url && !isPrivate && !this.engine) History.add({ url, title: this.title(tab) });
    this.changed(activate ? 'activate' : null);
    return tab;
  },

  close(id) {
    const i = this.list.findIndex((t) => t.id === id);
    if (i < 0) return null;
    const [tab] = this.list.splice(i, 1);
    this.engine?.close(tab);
    if (!this.list.length) this.list.push(makeTab());
    let reason = null;
    if (this.activeId === id) {
      // Prioriza una pestaña del mismo tipo (normal/privada) cercana.
      const same = this.list.filter((t) => !!t.private === !!tab.private);
      const next = same[Math.min(i, same.length - 1)] || this.list[Math.min(i, this.list.length - 1)];
      this.activeId = next.id;
      reason = 'activate';
    }
    this.changed(reason);
    return { tab, index: i };
  },

  restore({ tab, index }) {
    this.list.splice(Math.min(index, this.list.length), 0, tab);
    this.activeId = tab.id;
    this.changed('activate');
  },

  closeAll(isPrivate) {
    this.list.filter((t) => !!t.private === !!isPrivate).forEach((t) => this.engine?.close(t));
    this.list = this.list.filter((t) => !!t.private !== !!isPrivate);
    if (!this.list.length) this.list.push(makeTab());
    if (!this.list.some((t) => t.id === this.activeId)) this.activeId = this.list[this.list.length - 1].id;
    this.changed('activate');
  },

  activate(id) {
    if (!this.list.some((t) => t.id === id)) return;
    this.activeId = id;
    this.active.updatedAt = Date.now();
    this.changed('activate');
  },

  // Cambia a la pestaña vecina (gesto en la barra de dirección).
  step(dir) {
    const kind = this.ofKind(this.active.private);
    const i = kind.indexOf(this.active);
    const next = kind[i + dir];
    if (next) { this.activate(next.id); return true; }
    return false;
  },

  navigate(url, { title = '' } = {}) {
    const tab = this.active;
    tab.stack = tab.stack.slice(0, tab.index + 1);
    // Si la pestaña estaba en la página de inicio, se reemplaza esa entrada.
    const entry = { url, title: title || (url ? titleFromUrl(url) : 'Nueva pestaña') };
    // Con motor nativo, el historial de la página lo lleva el propio motor.
    const replace = (tab.stack.length === 1 && !tab.stack[0].url && url) || (this.engine && url && this.url(tab));
    if (replace) tab.stack[tab.index] = entry;
    else tab.stack.push(entry);
    if (tab.stack.length > 50) tab.stack.shift();
    tab.index = tab.stack.length - 1;
    tab.updatedAt = Date.now();
    tab.openedAt = null;
    if (url && !tab.private && !this.engine) History.add({ url, title: entry.title });
    this.changed('navigate');
    return tab;
  },

  canBack(tab = this.active) { return tab.index > 0 || !!this.engine?.canBack(tab); },
  canForward(tab = this.active) { return tab.index < tab.stack.length - 1 || !!this.engine?.canForward(tab); },

  // La app nativa informa de la URL real tras seguir enlaces o redirecciones.
  updateUrl(tab, url, title) {
    const e = this.entry(tab);
    if (!e.url || !url) return;
    if (e.url !== url) {
      e.url = url;
      e.title = title || titleFromUrl(url);
      tab.updatedAt = Date.now();
      if (!tab.private) History.add({ url, title: e.title });
    } else if (title && e.title !== title) {
      e.title = title;
      if (!tab.private) History.updateTitle(url, title);
    } else return;
    this.changed(tab === this.active ? 'title' : null);
  },

  back() {
    const tab = this.active;
    if (this.engine?.back(tab)) return true;
    if (tab.index <= 0) return false;
    tab.index--; tab.updatedAt = Date.now(); tab.openedAt = null;
    this.changed('back');
    return true;
  },

  forward() {
    const tab = this.active;
    if (this.engine?.forward(tab)) return true;
    if (tab.index >= tab.stack.length - 1) return false;
    tab.index++; tab.updatedAt = Date.now(); tab.openedAt = null;
    this.changed('forward');
    return true;
  },

  setTitle(tab, url, title) {
    if (!title) return;
    let touched = false;
    for (const e of tab.stack) if (e.url === url && e.title !== title) { e.title = title; touched = true; }
    if (touched) {
      if (!tab.private) History.updateTitle(url, title);
      this.changed(tab === this.active ? 'title' : null);
    }
  },

  changed(reason) {
    bus.emit('tabs', { reason });
    if (reason) bus.emit('tab', { tab: this.active, reason });
    this.persist();
  },

  // Solo se guardan pestañas normales; las privadas viven en memoria.
  persist: debounce(async function () {
    const normal = Tabs.list.filter((t) => !t.private);
    await db.clear('tabs');
    for (let i = 0; i < normal.length; i++) await db.put('tabs', { ...normal[i], order: i });
    await db.kvSet('activeTab', Tabs.active.private ? (normal[normal.length - 1] || {}).id : Tabs.activeId);
  }, 400)
};
