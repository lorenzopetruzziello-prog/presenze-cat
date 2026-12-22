/* Il sito si apre anche senza rete. Con la rete vince sempre la versione pubblicata. */
var CACHE = 'presenze-cat-2';
var FILE = ['./', 'stile.css', 'config.js', 'logica.js', 'app.js', 'fonts/archivo.woff2', 'icone/icona.svg', 'manifest.webmanifest'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILE); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (k) {
    return Promise.all(k.filter(function (n) { return n.indexOf('presenze-cat-') === 0 && n !== CACHE; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r, { cache: 'no-cache' }).then(function (x) {
    if (x.ok) { var copia = x.clone(); e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(r, copia); })); }
    return x;
  }).catch(function () {
    return caches.match(r, { ignoreSearch: true }).then(function (x) { return x || (r.mode === 'navigate' ? caches.match('./') : Response.error()); });
  }));
});
