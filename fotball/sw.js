// Mario Fotball har flyttet til hovedadressen – denne fjerner seg selv.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.registration.unregister()));
