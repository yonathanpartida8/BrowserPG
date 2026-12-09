// Aplica el tema antes del primer pintado para evitar destellos.
(function () {
  try {
    var t = localStorage.getItem('moka.theme') || 'system';
    var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if (localStorage.getItem('moka.motion') === 'reduced') document.documentElement.dataset.motion = 'reduced';
  } catch (e) { /* sin almacenamiento */ }
})();
