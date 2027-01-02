// Service Worker: Speicher zuerst – die App startet ohne Rückfragen beim Server, auch offline.
// Der Speicher gehört zu einer App-Version (rr-shell-v<Version>). Die Version kommt von der App beim Registrieren
// (sw.js?v=APP_VERSION, js/app-update.js), damit sie nur in js/config/ steht. Ob es eine neue gibt, fragt die
// App selbst nach (eine Anfrage mit ?probe, die hier durchgereicht wird); dann registriert sie sw.js?v=<neu>,
// dieser Worker lädt alle Dateien der neuen Version und wartet, bis die App ihn übernehmen lässt
// (Nachricht 'activate'), damit nie alte und neue Dateien gemischt laufen.
// Wetterdaten werden NICHT hier gecacht, sondern von der App (IndexedDB, js/state.js).
const PARAMS = new URL(self.location.href).searchParams;
const VERSION = `rr-shell-v${PARAMS.get('v') || 'dev'}`;
// Die Dateien stehen nur in js/files.js (auch für das Vorladen in index.html)
importScripts('./js/files.js');
const SHELL = [...self.RR_FILES.more, ...self.RR_FILES.start].map((f) => './' + f);

const ROOT = new URL('./', self.location.href).pathname;
const SERVER = /^(?:verwaltung|zugang)(?:\/|$)/;

self.addEventListener('install', (e) => {
  // Läuft schon eine Version, wartet dieser Worker auf 'activate' (js/app-update.js); beim ersten Mal übernimmt er sofort
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('message', (e) => {
  // waitUntil: sonst kann der Worker beendet werden, bevor skipWaiting ankommt (er bleibt dann wartend liegen)
  if (e.data === 'activate') e.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('rr-shell-') && k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // APIs & Kacheln, Versions-Abfrage der App: direkt ans Netz
  if (url.origin !== self.location.origin || url.searchParams.has('probe')) return;
  // Verwaltung und Zugang (cloudflare/router.js) gehören nicht zur App: nie aus dem Speicher, nie hinein
  if (SERVER.test(url.pathname.slice(ROOT.length))) return;
  const key = req.mode === 'navigate' ? './index.html' : req;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    // X-Zugang: Startseite ohne Einladung (cloudflare/router.js), nicht die App
    if (res.ok && res.type === 'basic' && !res.headers.has('X-Zugang')) cache.put(key, res.clone());
    return res;
  })());
});
