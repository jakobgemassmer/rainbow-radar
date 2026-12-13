// Anzeige: Zeiträume, Diagramme, Karte, Gesten, Animationen und Effekte. Nur Werte, keine Logik.
// Längen in CSS-Pixeln (px), Zeiten in Millisekunden (ms) bzw. Sekunden (s), wenn nicht anders genannt.
// Farben: js/config/palette.js; Abstände, Radien und Laufzeiten des CSS: css/tokens.css.
//
// Hängt zusammen (prüft tests/config.test.mjs):
// - HOUR_COUNT Stunden ab jetzt liegen in den abgefragten Stunden (FORECAST_DAYS, js/config/sources.js).
// - RADAR_TOMORROW_MAX_H ≤ MODEL_AHEAD_H (Modell-Raster) und ≤ M15_AHEAD_H (Sonne bis Ende morgen).
// - Laufzeiten, die auch im CSS stehen (SHEET_MS), stimmen mit css/tokens.css überein.

// ---------------- Zeiträume ----------------

/** Stunden ab jetzt in Stundenleiste, Diagramm und Legende von „Heute“ (jetzt + 24 Stunden) */
export const HOUR_COUNT = 25;
/** Tagesabschnitte (Stunden von–bis, Ortszeit) – Vorschau-Details und Tagessymbol (js/days.js) */
export const DAY_SEGMENTS = [
  { key: 'night', label: 'Nacht', from: 0, to: 6 },
  { key: 'morning', label: 'Vormittag', from: 6, to: 12 },
  { key: 'afternoon', label: 'Nachmittag', from: 12, to: 18 },
  { key: 'evening', label: 'Abend', from: 18, to: 24 },
];
/** h – Mitte eines Tagesabschnitts (Symbol im Tagesdiagramm) */
export const DAY_MID_H = 3;
/** h – Radarkarte, Modus „Morgen“: stündlich bis Ende morgen, höchstens so viele Bilder */
export const RADAR_TOMORROW_MAX_H = 48;

/** Platzhalter beim ersten Laden: so viele Stunden in der Stundenleiste */
export const SKELETON = { hours: 7 };

// ---------------- „Regen in X Minuten“ ----------------

/** Balken: Höhe nach Stärke (logarithmisch zwischen rate[0] und rate[1] mm/h) und nassem Anteil (voll ab fullCover);
 *  jeder nasse Balken mindestens min, Stärke ab base */
export const RAIN_BARS = { rate: [0.2, 30], min: 0.15, base: 0.25, fullCover: 0.7,
  dryPct: 6,       // % – Höhe eines trockenen Balkens
  axisMarks: 3 };  // Zeitmarken unter den Balken nach „Jetzt“ (gleiche Abstände bis RADAR_SPAN_MIN)
/** % – Regenrisiko auf diese Schritte gerundet */
export const POP_STEP = 5;

// ---------------- Radarkarte (js/radar.js, js/radar-timeline.js) ----------------

export const RADAR_MAP = {
  opacity: 0.8,             // Deckkraft von Radar, Hochrechnung und Modellbild
  zoom: 7,                  // Zoom beim Öffnen und beim Zentrieren (mindestens)
  minZoom: 3, maxZoom: 11,
  center: [51, 10],         // ohne Ort: Mitte Deutschlands
  wheelPx: 120,             // Mausrad: Pixel je Zoomstufe
  tapTolerance: 15,         // px
  pinPx: 22,                // Standortmarke
  pane: { clouds: 340, radar: 350, snow: 450 }, // Ebenen übereinander (z-index; Leaflet: Kacheln 200, Overlays 400)
  errors: { base: 4, radar: 3 }, // so viele Kachelfehler, bis ein Hinweis erscheint
  moveDebounceMs: 700,      // nach dem Verschieben so lange warten, bis nachgeladen wird
  cleanupMs: 400,           // ausgeblendete Radarbilder danach entfernen
  modelPad: 0.35,           // Modell-Raster: Rand um den Ausschnitt (Anteil je Seite)
};
/** Zeitleiste: ms je Bild beim Abspielen (bei 10-min-Abstand; kürzere Abstände entsprechend schneller, höchstens
 *  doppelt so schnell), Pause am letzten Bild (Vielfaches), Abstand des Jetzt-Strichs zum Rand (px) */
export const TIMELINE = { frameMs: 650, endPause: 3, nowInsetPx: 22 };

// ---------------- Voreinstellungen ----------------

/** Einstellungen beim ersten Start. pollen: die häufigsten Auslöser in Deutschland (Gräser, Birke; Erle als
 *  häufigster Frühblüher, Hasel liefert das Modell nicht) */
export const DEFAULT_SETTINGS = { temp: 'c', wind: 'kmh', pressure: 'hpa', precip: 'mm', theme: 'auto', pollen: ['grass', 'birch', 'alder'] };
/** Höchstens so viele Pollenarten in der Pollen-Kachel */
export const POLLEN_MAX = 3;

// ---------------- Bedienung ----------------

/** ms – Ortssuche: nach der letzten Eingabe so lange warten; Suchfeld nach dem Öffnen so spät fokussieren */
export const SEARCH_MS = { debounce: 280, focus: 50 };
/** ms – Hinweis unten (Toast): Standard, Fehler beim Standort, Standort blockiert */
export const TOAST_MS = { normal: 3500, geoError: 7000, geoBlocked: 5000 };
/** ms – Bildschirmleser: kurze Pause, damit dieselbe Meldung erneut vorgelesen wird */
export const ANNOUNCE_MS = 30;

// ---------------- Wetter-Effekte (js/fx.js, js/dials.js) ----------------
// Bereiche [von, bis]; Dauer in s je Durchlauf, Größe als Faktor, Lage in % der Fläche.
// Bei „Bewegung reduzieren“ blendet das CSS alle Effekte aus.

export const FX = {
  /** Fallende Teilchen: Standard-Dauer und -Größe, Streuung der Lage (Anteil des Abstands), Deckkraft */
  particle: { dur: [0.7, 1.1], size: [0.8, 1.2], jitter: 0.9, opacity: [0.45, 0.95] },
  /** Ziehende Wolken: Dauer, Höhe, Breite (px), Versatz der Startphase */
  cloud: { dur: [70, 120], top: [4, 44], widthPx: [110, 200], jitter: 0.2 },
  /** Sterne (klare Nacht): Funkel-Dauer, Höhe bis, Größe */
  star: { dur: [2.5, 5.5], top: 55, size: [0.6, 1.5] },
  /** Startwerte des Pseudo-Zufalls (feste Positionen) */
  seed: { drop: 7, flake: 11, cloud: 5, star: 3, tile: 21 },
  /** Wetterkopf je Wetterlage: Anzahl Teilchen (n), Wolken, Dauer, Größe */
  hero: {
    few: { clouds: 3, drops: 5, dur: [0.8, 1.2] },                 // „Vereinzelt Niesel/Regen“
    fewSnow: { flakes: 6, dur: [5, 8], size: [0.6, 1] },          // „Vereinzelt Schnee“
    stars: 16,                                                     // klare Nacht
    clouds: { partly: 3, overcast: 4 },
    storm: { clouds: 3, drops: 34, dur: [0.5, 0.75] },
    /** Flocken je WMO-Code (Schneefall, Schneegriesel, Schneeschauer) */
    snow: { 71: 14, 73: 22, 75: 34, 77: 14, 85: 22, 86: 34 },
    snowDefault: 22, snowDur: [4.5, 7.5], snowSize: [0.6, 1.3],
    /** Tropfen je WMO-Code (Niesel, Regen, Schauer, gefrierend); sonst rainDefault */
    rain: { 51: 10, 53: 14, 55: 18, 56: 12, 57: 18, 61: 16, 63: 24, 65: 36, 66: 18, 67: 30, 80: 18, 81: 26, 82: 38 },
    rainDefault: 20,
    rainDur: [0.55, 0.85], drizzleDur: [0.9, 1.3],
  },
  /** Niederschlagskachel: Anzahl = base + √(mm) · perSqrtMm, begrenzt auf [min, max] */
  tile: { min: 5, max: 14, base: 4, perSqrtMm: 5, snow: { dur: [4, 6.5], size: [0.5, 1] }, rain: { dur: [0.7, 1.05], size: [0.7, 1] } },
  /** Windlinien im Kompass: Dauer = k / √(km/h), begrenzt auf [von, bis] s */
  streaks: { k: 9, dur: [0.7, 3] },
  /** Pendeln des Windpfeils: Ausschlag (Grad) = base + Böenüberschuss / perDeg, höchstens maxDeg;
   *  Dauer = k / √(km/h + offset), begrenzt auf [von, bis] s */
  sway: { base: 1.5, perDeg: 6, maxDeg: 9, k: 30, offset: 4, dur: [1.6, 6] },
  /** s – Funkeln der Sterne im Sonnenbogen */
  starTwinkleS: 3.6,
};
