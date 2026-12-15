// Service Worker: Speicher zuerst – die App startet ohne Rückfragen beim Server, auch offline.
// Der Speicher gehört zu einer App-Version (rr-shell-v<Version>). Die Version kommt von der App beim Registrieren
// (sw.js?v=APP_VERSION, js/app-update.js), damit sie nur in js/config/ steht. Ob es eine neue gibt, fragt die
// App selbst nach (eine Anfrage mit ?probe, die hier durchgereicht wird); dann registriert sie sw.js?v=<neu>,
// dieser Worker lädt alle Dateien der neuen Version und wartet, bis die App ihn übernehmen lässt
// (Nachricht 'activate'), damit nie alte und neue Dateien gemischt laufen.
// Wetterdaten werden NICHT hier gecacht, sondern von der App in localStorage.
const PARAMS = new URL(self.location.href).searchParams;
const VERSION = `rr-shell-v${PARAMS.get('v') || 'dev'}`;
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/tokens.css',
  './css/app.css',
  './js/app.js',
  './js/fx.js',
  './js/api.js',
  './js/state.js',
  './js/theme.js',
  './js/theme-boot.js',
  './js/units.js',
  './js/time.js',
  './js/weathercodes.js',
  './js/icons.js',
  './js/charts.js',
  './js/util.js',
  './js/ptr.js',
  './js/swipe.js',
  './js/wx.js', './js/sun.js',
  './js/nowcast.js', './js/nowcast-worker.js', './js/rain-soon.js', './js/view-data.js', './js/stats.js', './js/morph.js', './js/app-update.js', './js/radar-source.js',
  './js/radar-frames.js', './js/radar-timeline.js', './js/radar-model.js',
  './js/air.js', './js/radar-tiles.js', './js/snowfall.js', './js/model-render.js', './js/spread.js',
  './js/fit.js', './js/preload.js', './js/css-vars.js',
  './js/install.js',
  './js/share.js',
  './js/logo-mark.js',
  './js/ui-today.js',
  './js/ui-places.js',
  './js/ui-forecast.js',
  './js/ui-climate.js',
  './js/climate.js',
  './js/ui-warnings.js',
  './js/days.js',
  './js/sheet.js',
  './js/radar.js',
  './js/warnings.js',
  './js/sunobs.js',
  './js/math.js', './js/rv-palette.js', './js/dials.js',
  './js/config/thresholds.js', './js/config/sources.js', './js/config/timing.js', './js/config/freeze.js',
  './js/config/tuning.js', './js/config/palette.js', './js/config/display.js',
  './vendor/leaflet-1.9.4/leaflet.js',
  './vendor/leaflet-1.9.4/leaflet.css',
  './icons/favicon.svg',
  './icons/favicon-32.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/apple-touch-icon.png',
  './icons/og-image.jpg',
];

self.addEventListener('install', (e) => {
  // Läuft schon eine Version, wartet dieser Worker auf 'activate' (js/app-update.js); beim ersten Mal übernimmt er sofort
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('message', (e) => {
  if (e.data === 'activate') self.skipWaiting();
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
  const key = req.mode === 'navigate' ? './index.html' : req;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(key, res.clone());
    return res;
  })());
});
