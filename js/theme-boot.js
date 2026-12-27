// Erscheinungsbild vor dem ersten Zeichnen setzen, damit beim Start nichts
// aufblitzt. Klassisches Skript (kein Modul), weil Module erst später laufen
// und die Sicherheitsrichtlinie Inline-Skripte verbietet.
// Gleiche Regel wie resolveTheme() in js/theme.js; dort wird es danach nachgeführt.
const SPLASH_MAX_MS = 4000; // so lange steht das Startbild höchstens (js/splash.js beendet es sonst viel früher)

(function () {
  var pref = 'auto';
  // Schlüssel = STORAGE_NS (js/config/tuning.js) + 'settings', Voreinstellung = DEFAULT_SETTINGS.theme
  // (js/config/display.js) – eigene Kopien, weil kein Modul (prüft tests/config.test.mjs)
  try { pref = JSON.parse(localStorage.getItem('rr:v1:settings') || '{}').theme || 'auto'; } catch { /* privat/gesperrt */ }
  var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  root.setAttribute('data-theme', dark ? 'dark' : 'light');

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
