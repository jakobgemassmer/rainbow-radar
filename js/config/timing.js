// Zeiten: wie lange Daten gelten, wie lange auf Antworten gewartet wird, wie oft nachgesehen wird.
// Nur Werte, keine Logik. Einheit steht im Namen (_MIN Minuten, _S Sekunden, _MS Millisekunden).
// Animations- und Gestenzeiten der Oberfläche stehen in js/config/display.js.
//
// Hängt zusammen (prüft tests/config.test.mjs):
// - NOWCAST_STEP_MIN teilt den RainViewer-Takt (RV_STEP_S, js/config/sources.js) und die Radar-Reichweite
//   (RADAR_SPAN_MIN, js/config/thresholds.js) ohne Rest.
// - Radarbilder dürfen nicht länger gültig sein, als ihr Zwischenspeicher hält (RADAR_MAX_AGE_MIN ≥ TTL_MIN.rain).

import { frozen } from './freeze.js';

// ---------------- Zwischenspeicher: so lange gelten Daten als aktuell ----------------

export const TTL_MIN = frozen({
  forecast: 15,       // Vorhersage (danach lädt die App neu, auch wenn sie offen bleibt); auch Favoritenliste
  spread: 60,         // Modellvergleich
  air: 60,            // Luftqualität und Pollen
  airShow: 12 * 60,   // gespeicherte Luft-/Pollenwerte beim Start noch zeigen
  sunObs: 10,         // gemessener Sonnenschein
  warnings: 10,       // amtliche Warnungen
  radarList: 5,       // Liste der Radarbilder (höchstens so alt; sonst richtet sich das Neuladen nach dem Takt)
  rain: 5,            // „Regen in X Minuten“
  rainPreload: 15,    // Vorladen: eine gespeicherte Hochrechnung so lange nicht neu rechnen
  model: 30,          // Modell-Raster der Radarkarte
  favForecast: 60,    // Favoritenliste: geladene Vorhersage eines Favoriten statt der Sammelabfrage
});
/** s – ältere (gespeicherte) „jetzt“-Werte von Open-Meteo verwerfen, dann gelten die Stundenwerte */
export const LIVE_MAX_AGE_S = 3600;
/** Nach einem Ratenlimit ohne genaue Angabe so lange warten (Minutenlimit: eine Minute) */
export const RATE_RETRY_MIN = frozen({ minute: 1, unknown: 5 });
/** s – Radarbilder dürfen so weit „in der Zukunft“ liegen (Uhren von Gerät und Server weichen ab) */
export const CLOCK_SKEW_S = 300;
/** Gemessener Sonnenschein: nur bis so lange nach Sonnenuntergang abfragen */
export const SUN_OBS_AFTER_SET_MIN = 30;

// ---------------- Zeitlimits für Abrufe (ms) ----------------

export const TIMEOUT_MS = frozen({
  fetch: 15000,        // Standard (Vorhersage, Modellvergleich, Luft)
  swNetwork: 4000,     // Service Worker: so lange aufs Netz warten, dann aus dem Cache (Kopie in sw.js)
  search: 8000,        // Ortssuche
  reverse: 6000,       // Ortsname zum GPS-Standort
  radarList: 10000,    // Liste der Radarbilder
  sunObs: 10000,       // gemessener Sonnenschein
  warnings: 10000,     // amtliche Warnungen
  climateNormal: 40000, // Klima: 30 Jahre Tageswerte
  climateYear: 20000,  // Klima: ein Jahr, Meerestemperatur
  model: 20000,        // Modell-Raster der Radarkarte
  ncPrepare: 30000,    // Hochrechnung vorbereiten (Worker); danach rechnet der Hauptthread
  ncAsk: 20000,        // Hochrechnung: einzelnes Bild
});

/** Standort: erst schnell (Netz/Cache, darf so alt sein), dann einmal mit GPS */
export const GEO_MS = frozen({ quick: 8000, maxAge: 5 * 60 * 1000, precise: 20000 });

// ---------------- Takt ----------------

/** min – Rechenschritt der Radar-Hochrechnung und von „Regen in X Minuten“ */
export const NOWCAST_STEP_MIN = 5;
/** RainViewer: so lange nach der Bilduhrzeit ist ein Bild meist da (s), so oft dann nachsehen (ms),
 *  fehlt es länger als late (s), nur noch alle TTL_MIN.radarList (Störung bei RainViewer) */
export const RV_POLL = frozen({ grace: 30, retryMs: 10000, late: 10 * 60, safety: 2 }); // safety: vor dem fälligen Bild spätestens nach safety × TTL_MIN.radarList
/** ms – Radarkarte: Prüfabstand, solange sie offen ist (lädt nur, wenn ein neues Bild fällig ist), sonst Auffrischen */
export const RADAR_REFRESH_MS = frozen({ check: 10000, rebuild: 60000 });
/** ms – Modell-Raster höchstens so oft neu abfragen */
export const MODEL_MIN_INTERVAL_MS = 15000;
/** ms – App offen: so oft „Heute“ neu zeichnen und prüfen, ob die Vorhersage abgelaufen ist */
export const CLOCK_MS = 60000;
/** Vorladen im Hintergrund (ms): Pause zwischen zwei Abrufen, höchstens so lange auf Leerlauf warten
 *  (ohne requestIdleCallback: kurze Pause), so oft nachsehen, ob die sichtbare Ansicht fertig ist */
export const PRELOAD_MS = frozen({ gap: 250, idle: 2000, idleFallback: 50, readyPoll: 300 });
/** ms – Blob-URLs von Bildern so lange behalten */
export const BLOB_KEEP_MS = 15000;
