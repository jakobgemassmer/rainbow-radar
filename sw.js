// Service Worker: Netz zuerst – beim Start wird immer die neueste Version geladen.
// Der Cache dient nur als Rückfall (offline oder Netz langsamer als NET_TIMEOUT).
// Version und Zeitlimit kommen von der App beim Registrieren (sw.js?v=APP_VERSION&t=TIMEOUT_MS.swNetwork, js/app.js),
// damit sie nur in js/config/ stehen. Neue Version → neue Adresse → der Browser installiert diesen Worker neu.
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
  './js/nowcast.js', './js/nowcast-worker.js', './js/rain-soon.js', './js/view-data.js', './js/stats.js', './js/morph.js', './js/radar-source.js',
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

/** ms – so lange aufs Netz warten, dann aus dem Cache; ohne Angabe nur bei Netzfehler aus dem Cache */
const NET_TIMEOUT = Number(PARAMS.get('t')) || 0;

self.addEventListener('install', (e) => {
  self.skipWaiting(); // neue Version sofort aktivieren, nicht fragen
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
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
  if (url.origin !== self.location.origin) return; // APIs & Kacheln: direkt ans Netz
  const isNav = req.mode === 'navigate';
  const cacheKey = isNav ? './index.html' : req;

  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    // am HTTP-Cache vorbei revalidieren (GitHub Pages liefert max-age=600)
    const net = fetch(isNav ? new Request(url.href, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(req, { cache: 'no-cache' }))
      .then((res) => {
        if (res.ok && res.type === 'basic') cache.put(cacheKey, res.clone());
        return res;
      });
    net.catch(() => {}); // Ablehnung wird unten behandelt
    const fallback = () => caches.match(cacheKey, { ignoreSearch: true });
    let timer;
    const slow = NET_TIMEOUT ? new Promise((resolve) => { timer = setTimeout(async () => resolve(await fallback()), NET_TIMEOUT); }) : new Promise(() => {});
    try {
      const res = await Promise.race([net, slow.then((r) => r || net)]);
      clearTimeout(timer);
      return res;
    } catch {
      clearTimeout(timer);
      return (await fallback()) || Response.error();
    }
  })());
});
