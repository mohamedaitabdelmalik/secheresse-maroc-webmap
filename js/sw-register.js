/* Enregistre le service worker (hors ligne). Indépendant du reste : il doit s’enregistrer même si une bibliothèque ne se charge pas. */
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* HTTPS requis */ }); });
}
