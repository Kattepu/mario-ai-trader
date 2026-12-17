// Mario Fotball – service worker. Henter alltid nyeste versjon når du har nett,
// og bruker lagret kopi bare når du er offline. Data ligger bare på telefonen.
const VERSION = 'f3.6';
const CACHE = 'mario-fotball-' + VERSION;
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'manifest.json', 'icons/icon-192.png?v=2', 'icons/icon-512.png?v=2', 'icons/apple-touch-icon.png?v=2'];

self.addEventListener('install', e => {
  self.skipWaiting(); // ta over med en gang – aldri «vent på oppdatering»
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).catch(() => {}));
});
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // Nett først (ny versjon med en gang), lagret kopi hvis du er offline.
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(req, c)).catch(() => {}); }
    return r;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
