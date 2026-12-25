const SHELL = 'eg-shell-1', MAP = 'eg-map-1', AREA = 'eg-area';
self.addEventListener('install', (e) => {
  self.skipWaiting();
  // Auch die gebündelten Dateien sofort sichern, damit schon der zweite Start offline klappt.
  e.waitUntil(caches.open(SHELL).then(async (c) => {
    const html = await (await fetch('./', { cache: 'reload' })).text();
    const files = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
    await c.addAll(['./', './stops.json', ...new Set(files)]);
  }));
});
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((k) => ![SHELL, MAP, AREA].includes(k)).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));

async function cacheFirst(req, name) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    const c = await caches.open(name);
    await c.put(req, res.clone());
    if (name === MAP) { const keys = await c.keys(); if (keys.length > 800) await Promise.all(keys.slice(0, 100).map((k) => c.delete(k))); }
  }
  return res;
}
/** Bei schwachem Netz hängt eine Anfrage oft minutenlang: Nach 3 Sekunden gilt der gespeicherte Stand, die Antwort kommt beim nächsten Mal dran. */
async function networkFirst(e, name) {
  const load = fetch(e.request).then(async (res) => {
    if (res.ok) await (await caches.open(name)).put(e.request, res.clone());
    return res;
  });
  e.waitUntil(load.catch(() => {}));
  const hit = await caches.match(e.request, { ignoreSearch: true });
  return hit ? Promise.race([load.catch(() => hit), new Promise((ok) => setTimeout(ok, 3000, hit))]) : load;
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  if (url.hostname === 'tiles.openfreemap.org') {
    const versioned = /\.(pbf|png)$/.test(url.pathname);
    e.respondWith(versioned ? cacheFirst(e.request, MAP) : networkFirst(e, MAP));
  } else if (url.origin === location.origin) {
    e.respondWith(url.pathname.includes('/assets/') ? cacheFirst(e.request, SHELL) : networkFirst(e, SHELL));
  }
});
self.addEventListener('push', (e) => {
  const { title, body } = e.data.json();
  e.waitUntil(self.registration.showNotification(title, { body, icon: './icon.svg', tag: title, vibrate: [300, 120, 300], requireInteraction: true }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((c) => (c[0] ? c[0].focus() : self.clients.openWindow('./'))));
});
