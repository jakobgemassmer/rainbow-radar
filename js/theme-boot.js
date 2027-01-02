// Erscheinungsbild vor dem ersten Zeichnen setzen, damit beim Start nichts
// aufblitzt. Klassisches Skript (kein Modul), weil Module erst später laufen
// und die Sicherheitsrichtlinie Inline-Skripte verbietet.
// Gleiche Regel wie resolveTheme() in js/theme.js; dort wird es danach nachgeführt.
// Außerdem für Orte in Berlin schon den Vorrat des Servers anfragen (js/berlin.js), damit er da ist, wenn die App geladen ist.
const SPLASH_MAX_MS = 4000; // so lange steht das Startbild höchstens (js/splash.js beendet es sonst viel früher)
// Kopie von BERLIN.area (js/config/sources.js) und TIMEOUT_MS.daten (js/config/timing.js), weil kein Modul (prüft tests/config.test.mjs)
const BERLIN_AREA = { s: 52.33, w: 13.08, n: 52.68, e: 13.77 };
const PACK_TIMEOUT_MS = 6000;

(function () {
  var pref = 'auto';
  // Schlüssel = STORAGE_NS (js/config/tuning.js) + 'settings', Voreinstellung = DEFAULT_SETTINGS.theme
  // (js/config/display.js) – eigene Kopien, weil kein Modul (prüft tests/config.test.mjs)
  try { pref = JSON.parse(localStorage.getItem('rr:v1:settings') || '{}').theme || 'auto'; } catch { /* privat/gesperrt */ }
  var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  root.setAttribute('data-theme', dark ? 'dark' : 'light');

  // Ort wie in js/state.js gespeichert, Adresse = BERLIN.url
  try {
    var p = JSON.parse(localStorage.getItem('rr:v1:selection')).place, b = BERLIN_AREA;
    if (window.top === window.self && p.lat >= b.s && p.lat <= b.n && p.lon >= b.w && p.lon <= b.e) {
      self.rrBerlin = fetch('./zugang/berlin', { cache: 'no-store', signal: AbortSignal.timeout(PACK_TIMEOUT_MS) });
      self.rrBerlin.catch(function () { /* js/berlin.js fragt dann die Dienste selbst */ });
    }
  } catch { /* kein Ort gewählt, Speicher gesperrt oder alter Browser */ }

  // Startbild (js/splash.js) nur beim allerersten Öffnen der App auf diesem Gerät, danach nie wieder: Es soll begrüßen, nicht
  // aufhalten. Nicht beim Neuladen, nicht bei „Bewegung reduzieren“ und nicht in fremden Seiten. Läuft js/splash.js nicht,
  // verschwindet es nach SPLASH_MAX_MS
  var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
  if ((nav && nav.type !== 'navigate') || window.top !== window.self || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Schlüssel = STORAGE_NS + 'splash'. Ohne Speicher lässt es sich nicht merken: dann lieber gar nicht als jedes Mal
  try {
    if (localStorage.getItem('rr:v1:splash')) return;
    localStorage.setItem('rr:v1:splash', '1');
  } catch { return; }
  root.classList.add('splash-on');
  setTimeout(function () { root.classList.remove('splash-on'); }, SPLASH_MAX_MS);
})();
