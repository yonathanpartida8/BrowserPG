// Puente con la app nativa de Android (si Moka se ejecuta dentro de ella).
// En la PWA no existe window.MokaAndroid y todo esto queda inactivo.
export const native = typeof window.MokaAndroid !== 'undefined';

const handlers = {};

export function send(msg) {
  if (native) window.MokaAndroid.postMessage(JSON.stringify(msg));
}

export function onNative(type, fn) {
  (handlers[type] || (handlers[type] = [])).push(fn);
}

// La app nativa llama a window.mokaNative.receive({...}).
window.mokaNative = {
  receive(msg) {
    for (const fn of handlers[msg.type] || []) {
      try { fn(msg); } catch (e) { console.error(e); }
    }
  }
};

// Estado de cada página nativa: { canBack, canForward, loading, progress }.
export const pageState = new Map();

if (native) document.documentElement.classList.add('native');
