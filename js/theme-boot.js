// Erscheinungsbild vor dem ersten Zeichnen setzen, damit beim Start nichts
// aufblitzt. Klassisches Skript (kein Modul), weil Module erst später laufen
// und die Sicherheitsrichtlinie Inline-Skripte verbietet.
// Gleiche Regel wie resolveTheme() in js/theme.js; dort wird es danach nachgeführt.
(function () {
  var pref = 'auto';
  // Schlüssel = STORAGE_NS (js/config/tuning.js) + 'settings', Voreinstellung = DEFAULT_SETTINGS.theme
  // (js/config/display.js) – eigene Kopien, weil kein Modul (prüft tests/config.test.mjs)
  try { pref = JSON.parse(localStorage.getItem('rr:v1:settings') || '{}').theme || 'auto'; } catch (e) { /* privat/gesperrt */ }
  var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
