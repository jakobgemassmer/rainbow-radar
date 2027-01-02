// Die Dateien der App – eine Liste für den Offline-Speicher (sw.js) und das Vorladen beim Start (index.html).
// Klassisches Skript (kein Modul), damit es beide laden können: index.html per <script>, sw.js per importScripts.
// Eine neue Datei gehört genau hier hinein; tests/app.test.mjs prüft, dass jede Datei aus js/ und css/ hier steht und
// dass „start“ genau die Module enthält, die app.js beim Start (auch über Umwege) statisch importiert.
// Die Leaflet-Version steht außerdem in js/config/sources.js (LEAFLET_DIR); tools/update-leaflet.mjs stellt beide um.
self.RR_FILES = {
  // Startpfad: parallel vorgeladen (modulepreload) statt Import für Import
  start: [
    'js/app.js', 'js/extras.js', 'js/prefetch.js', 'js/selected.js', 'js/geo.js', 'js/place-cache.js', 'js/daten.js', 'js/dwd-forecast.js', 'js/icons.js', 'js/state.js', 'js/api.js', 'js/forecast-url.js', 'js/berlin.js', 'js/spread.js', 'js/ensemble.js', 'js/wx.js', 'js/ui-today.js', 'js/ui-tiles.js', 'js/hero.js', 'js/way.js', 'js/roll.js', 'js/hint.js', 'js/fit.js',
    'js/weathercodes.js', 'js/units.js', 'js/install.js', 'js/sheet.js', 'js/util.js', 'js/logo-mark.js',
    'js/fx.js', 'js/time.js', 'js/charts.js', 'js/temp-color.js', 'js/days.js', 'js/ui-warnings.js', 'js/ui-parts.js', 'js/warnings.js', 'js/rain-soon.js', 'js/place-weather.js', 'js/rain-answer.js',
    'js/view-data.js', 'js/rain.js', 'js/runs.js', 'js/settle.js', 'js/temps.js', 'js/stats.js', 'js/morph.js', 'js/app-update.js', 'js/radar-tiles.js', 'js/europe-tiles.js', 'js/nowcast.js',
    'js/radar-source.js', 'js/dwd-radar.js', 'js/dwd-grid.js', 'js/dwd-point.js', 'js/air.js', 'js/sun.js', 'js/ui-forecast.js', 'js/ui-climate.js', 'js/climate.js',
    'js/radar.js', 'js/radar-state.js', 'js/radar-nowcast.js', 'js/radar-preload.js', 'js/radar-show.js', 'js/radar-status.js', 'js/snowfall.js', 'js/model-render.js', 'js/radar-frames.js', 'js/radar-timeline.js', 'js/radar-place.js', 'js/radar-info.js', 'js/radar-satellite.js', 'js/radar-clouds.js',
    'js/radar-model.js', 'js/worker-client.js', 'js/theme.js', 'js/sunobs.js', 'js/station.js', 'js/mosmix.js', 'js/hires.js', 
    'js/day-text.js', 'js/day-story.js', 'js/day-phrase.js', 'js/moon.js', 'js/ui-moon.js', 'js/layer.js', 'js/tiles.js', 'js/tile-hint.js', 'js/tiles-edit.js', 'js/wide.js', 'js/viewport.js', 'js/fav-menu.js', 'js/side.js', 'js/first-start.js',
    'js/ui-places.js', 'js/ui-search.js', 'js/ui-favs.js', 'js/ui-settings.js', 'js/howto.js', 'js/ui-info.js', 'js/tiles-info.js', 'js/credits.js', 'js/ptr.js', 'js/rainbow.js', 'js/stage.js', 'js/day-build.js', 'js/day-tiles.js', 'js/scene.js', 'js/towns.js', 'js/swipe.js', 'js/preload.js',
    'js/math.js', 'js/rv-palette.js', 'js/dials.js', 'js/css-vars.js', 'js/typo.js',
    'js/config/thresholds.js', 'js/config/sources.js', 'js/config/timing.js', 'js/config/freeze.js',
    'js/config/tuning.js', 'js/config/palette.js', 'js/config/display.js',
  ],
  // außerdem offline nötig: Seite, Gestaltung, klassische Skripte, Worker, Leaflet, Symbole
  more: [
    '', 'index.html', 'manifest.webmanifest', 'css/tokens.css', 'css/app.css',
    'js/files.js', 'js/theme-boot.js', 'js/start-guard.js', 'js/splash.js', 'js/nowcast-worker.js', 'js/tile-worker.js', 'js/dwd-coverage.js', 'js/cities.js',
    'vendor/leaflet-1.9.4/leaflet.js', 'vendor/leaflet-1.9.4/leaflet.css',
    'icons/favicon.svg', 'icons/favicon-32.png', 'icons/icon-192.png', 'icons/icon-512.png',
    'icons/icon-maskable-192.png', 'icons/apple-touch-icon.png',
  ],
};

// In der Seite: Startmodule vorladen, bevor app.js sie Import für Import anfordert
if (typeof document !== 'undefined') {
  for (const href of self.RR_FILES.start) {
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = href;
    document.head.appendChild(link);
  }
}
