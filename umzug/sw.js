// Ersetzt den Service Worker der alten App auf GitHub Pages: löscht deren Dateien, meldet sich ab und zeigt den Umzugshinweis.
// Ohne ihn liefe eine schon installierte App aus ihrem Speicher für immer weiter.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('rr-shell-')) await caches.delete(k);
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      if (c.url.startsWith(self.registration.scope)) await c.navigate(c.url).catch(() => {});
    }
  })());
});
