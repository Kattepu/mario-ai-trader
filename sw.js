/*
 * Mario AI Trader – service worker (gjør nettsiden til en app som virker uten nett)
 * --------------------------------
 * Lagrer appens egne filer på telefonen, slik at den åpnes raskt og uten nett.
 * Markedsdata fra Kraken lagres ALDRI her. Den hentes alltid fersk.
 *
 * VIKTIG: Når du endrer en fil i appen, må du øke VERSION under (f.eks. v1.3 → v1.4).
 * Da får telefonen beskjed om at en ny versjon er klar.
 */
const VERSION = 'v1.22';
const CACHE = 'mario-trader-' + VERSION;
const FILES = [
  './', 'index.html', 'manifest.json', 'css/style.css',
  'js/coins.js', 'js/indicators.js', 'js/analysis.js', 'js/kraken.js', 'js/demo.js', 'js/chart.js', 'js/assistant.js', 'js/robot.js', 'js/app.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('mario-trader-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Appen ber om å bytte til ny versjon når du trykker «Oppdater».
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });

// ---------- push-varsler (sendes av GitHub Actions, se notifier/check.js) ----------
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Mario AI Trader', {
    body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
    tag: d.tag, data: { url: d.url || './' },
  }));
});

// Trykk på varselet åpner appen (på riktig tidsramme).
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  const abs = new URL(url, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async ws => {
    const w = ws[0];
    if (w) {
      // iPhone: navigate() kan feile – da sier vi fra til appen i stedet, så den går dit selv.
      try { const x = 'navigate' in w ? await w.navigate(abs) : null; if (x) return x.focus(); } catch { /* prøver neste */ }
      try { w.postMessage({ type: 'open', url: abs }); } catch { /* ingen kontakt */ }
      try { return await w.focus(); } catch { /* åpner nytt vindu under */ }
    }
    return self.clients.openWindow(abs);
  }));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Skrifttyper: bruk lagret kopi, oppdater i bakgrunnen.
  if (FONT_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }

  // Bare appens egne filer. Kraken og alt annet går rett til nettet.
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true })
      .then(hit => hit || fetch(req).catch(() => req.mode === 'navigate' ? caches.match('index.html') : Response.error()))
  );
});
