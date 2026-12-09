// Destino de "Compartir" de Android: reenvía los datos a la app principal.
(function () {
  var q = location.search ? location.search.slice(1) + '&' : '';
  location.replace('../?' + q + 'action=share');
})();
