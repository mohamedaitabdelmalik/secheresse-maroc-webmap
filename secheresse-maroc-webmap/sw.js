/* Service worker : l’application s’ouvre sans réseau, et les tuiles déjà vues restent disponibles sur le terrain.
   Changez VERSION pour forcer la mise à jour du cache après une modification des fichiers. */
const VERSION = 'v7-1';
const SHELL = 'sech-shell-' + VERSION, TILES = 'sech-tiles', LIBS = 'sech-libs-1';
const MAX_TILES = 900;
const ASSETS = ['./', './index.html', './manifest.webmanifest', './css/style.css', './favicon.svg', './favicon-32.png', './apple-touch-icon.png',
  './icons/icon-192.png', './icons/icon-512.png',
  './data/data.js', './data/basin.js', './data/wayback.js',
  './js/config.js', './js/drought.js', './js/app.js', './js/histoire.js', './js/extras.js', './js/vegetation.js', './js/geology.js',
  './js/export.js', './js/zone.js', './js/hydro.js', './js/share.js', './js/notes.js', './js/mobile.js', './js/sw-register.js'];
const LIB_HOSTS = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(ASSETS.map(a => c.add(a).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('sech-shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}
async function staleWhileRevalidate(req, cacheName) {
  const c = await caches.open(cacheName), hit = await c.match(req, { ignoreSearch: true });
  const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => null);
  return hit || (await net) || new Response('Hors ligne', { status: 503 });
}
async function cacheFirst(req, cacheName, max) {
  const c = await caches.open(cacheName), hit = await c.match(req);
  if (hit) return hit;
  try {
    const r = await fetch(req);
    if (r && (r.ok || r.type === 'opaque')) { c.put(req, r.clone()); if (max) trim(c, max); }
    return r;
  } catch (e) { return new Response('', { status: 504 }); }
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith(req.mode === 'navigate'
      ? fetch(req).catch(() => caches.match('./index.html', { ignoreSearch: true }))
      : staleWhileRevalidate(req, SHELL));
  } else if (LIB_HOSTS.indexOf(url.hostname) >= 0) {
    e.respondWith(cacheFirst(req, LIBS));
  } else if (req.destination === 'image' || /\/(\d+)\/(\d+)\/(\d+)(\.|\/|$|@|\?)/.test(url.pathname)) {
    if (/sentinel-hub|dataspace\.copernicus|planetarycomputer/.test(url.hostname) && /service=WMS|\/ogc\//i.test(url.search + url.pathname)) return;
    e.respondWith(cacheFirst(req, TILES, MAX_TILES));
  }
});
