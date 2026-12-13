// Anzeige: Zeiträume, Diagramme, Karte, Gesten, Animationen und Effekte. Nur Werte, keine Logik.
// Längen in CSS-Pixeln (px), Zeiten in Millisekunden (ms) bzw. Sekunden (s), wenn nicht anders genannt.
// Farben: js/config/palette.js; Abstände, Radien und Laufzeiten des CSS: css/tokens.css.
//
// Hängt zusammen (prüft tests/config.test.mjs):
// - HOUR_COUNT Stunden ab jetzt liegen in den abgefragten Stunden (FORECAST_DAYS, js/config/sources.js).
// - RADAR_TOMORROW_MAX_H ≤ MODEL_AHEAD_H (Modell-Raster) und ≤ M15_AHEAD_H (Sonne bis Ende morgen).
// - Laufzeiten und Maße, die auch im CSS stehen (SHEET, PTR, TIMELINE.nowInsetPx), stimmen mit css/tokens.css überein.

import { frozen } from './freeze.js';

// ---------------- Zeiträume ----------------

/** Stunden ab jetzt in Stundenleiste, Diagramm und Legende von „Heute“ (jetzt + 24 Stunden) */
export const HOUR_COUNT = 25;
/** Tagesabschnitte (Stunden von–bis, Ortszeit) – Vorschau-Details und Tagessymbol (js/days.js) */
export const DAY_SEGMENTS = frozen([
  { key: 'night', label: 'Nacht', from: 0, to: 6 },
  { key: 'morning', label: 'Vormittag', from: 6, to: 12 },
  { key: 'afternoon', label: 'Nachmittag', from: 12, to: 18 },
  { key: 'evening', label: 'Abend', from: 18, to: 24 },
]);
/** h – Mitte eines Tagesabschnitts (Symbol im Tagesdiagramm) */
export const DAY_MID_H = 3;
/** h – Radarkarte, Modus „Morgen“: stündlich bis Ende morgen, höchstens so viele Bilder */
export const RADAR_TOMORROW_MAX_H = 48;

/** Kacheltexte verkleinern, bis sie in eine Zeile passen: höchstens auf minScale, mit etwas Luft (margin) */
export const FIT_TEXT = frozen({ minScale: 0.75, margin: 0.97 });
/** Platzhalter beim ersten Laden: Stunden in der Stundenleiste, Textbreiten im Wetterkopf, Zeilen der Vorschau,
 *  Höhen der Klima-Platzhalter (px). Die Diagramm-Platzhalter haben die Höhe der Diagramme (css/tokens.css) */
export const SKELETON = frozen({ hours: 7, heroEm: [8, 12], dayRows: 4, dayRowPx: 84, dayRowGapPx: 8, climateHeroPx: 150, climateChartPx: 230 });

// ---------------- Diagramme (js/charts.js) ----------------

/** Stundendiagramm (Temperaturkurve + Niederschlagsbalken): Maße in px */
export const HOUR_CHART = frozen({
  width: { min: 260, fallback: 320 }, // mindestens so breit; fallback, solange die Breite noch unbekannt ist
  height: 162,            // Höhe (CSS --hour-chart-h)
  pad: { l: 30, r: 32, t: 22, b: 24 }, // links Temperatur-, rechts Niederschlagsachse
  tempStep: 5,            // ° – Abstand der Temperaturachse
  minTempMarks: 4,        // mindestens so viele Achsenwerte
  /** Niederschlagsachse (Wurzel-gestaucht): erste Obergrenze, die die größte Stundenmenge fasst, mit ihren Achsenwerten */
  precipScales: {
    mm: [[10, [0.5, 2, 5]], [20, [1, 5, 10]], [50, [2, 10, 25]], [100, [5, 20, 50]]],
    in: [[0.4, [0.02, 0.1, 0.2]], [0.8, [0.05, 0.2, 0.4]], [2, [0.1, 0.5, 1]], [4, [0.2, 1, 2]]],
  },
  bar: { share: 0.56, minPx: 3, radius: 1.5 }, // Balkenbreite als Anteil der Stundenbreite
  /** Zeitachse: Beschriftung alle every Stunden, bei weniger als narrowPx je every Stunden alle narrowEvery;
   *  Abstand zum Diagrammanfang mindestens firstPx (nach „Jetzt“) bzw. px; gap zwischen Texten; charPx:
   *  geschätzte Zeichenbreite, wenn der Browser die Textbreite nicht messen kann */
  labels: { every: 3, narrowEvery: 6, narrowPx: 34, firstPx: 24, px: 14, gap: 4, charPx: 6 },
  /** Textlage: Zeitachse über dem Unterrand (xAxis), Abstand der Temperatur- (yAxis) und Niederschlagsachse
   *  (pAxis), Grundlinie, Höchst-/Tiefstwert über/unter dem Punkt (above/below), näher als edge am Rand:
   *  bündig statt mittig; Jetzt-Strich und Cursor reichen top über den Diagrammbereich */
  text: { xAxis: 7, yAxis: 6, pAxis: 9, baseline: 4, above: 9, below: 17, edge: 24, top: 6 },
  legendInset: 10,        // Legende beginnt so weit links vom Diagrammanfang
  hideTipMs: 1000,        // Anzeige der Stunde nach dem Loslassen so lange stehen lassen
});
/** Tagesdiagramm der Vorschau: Maße in px */
export const DAY_CHART = frozen({
  widthFallback: 358,     // Breite, solange sie noch unbekannt ist
  padR: 6,                // Rand rechts
  height: 270,            // Höhe (CSS --day-chart-h)
  top: 62, bandBottom: 76, // Temperaturkurven zwischen top (oben) und bandBottom über dem Unterrand
  minSpan: 6,             // ° – mindestens diese Spanne zwischen höchstem und tiefstem Wert
  iconPx: 22,             // Wettersymbol je Tag (höchstens; bei schmalen Spalten kleiner)
  dropGap: { rain: 5.5, snow: 7 }, // waagerechter Abstand der Tropfen bzw. Flocken (unter dem Symbol)
  /** Textlage: Wochentag, Datum, Höchstwert über / Tiefstwert unter der Kurve, Symbol und Tropfen über dem Unterrand */
  text: { day: 15, date: 29, max: 7, min: 14, icon: 52, drop: 22, flake: 18 },
});
/** Klimadiagramm (js/ui-climate.js): Maße in px */
export const CLIMATE_CHART = frozen({
  width: { min: 260, fallback: 320 }, // mindestens so breit; fallback, solange die Breite noch unbekannt ist
  height: 190,                // Höhe (CSS --climate-chart-h)
  pad: { l: 28, r: 26, t: 14, b: 22 }, // Ränder: links Temperatur-, rechts Tage-Achse
  tempStep: { c: 5, f: 10 },  // ° – Abstand der Temperaturachse je Einheit
  maxDays: 35, dayStep: 5,    // Tage mit Niederschlag: überall gleich skaliert (ein Monat hat höchstens 31)
  bar: { share: 0.56, radius: 2.5 }, // Balkenbreite als Anteil der Monatsbreite, Eckenradius
  highlight: { pad: 6, radius: 6 }, // Markierung des aktuellen bzw. gewählten Monats
  text: { axis: 4, month: 5 }, // Abstand der Achsenwerte zur Achse, der Monatsnamen zum Unterrand
  /** Blase zum Monat: Abstand über dem Punkt, darf so weit über den Rand; seitlich: Abstand, Ränder, Pfeil */
  tip: { gap: 12, overTop: 10, side: 16, sideTop: 8, sideBottom: 24, arrowMin: 12 },
  icon: { tile: 13, tip: 12, sub: 10, precip: { h: 12.5, w: 18 } }, // Symbolgrößen: Kachel, Blase, Unterzeile, Regen+Schnee
  /** Vergleichszeile einzeilig halten: Schrift schrittweise (step) verkleinern, höchstens bis minPx */
  fitFont: { minPx: 11, step: 0.5 },
  /** Tabelle: Balken im Hintergrund voll bei so vielen Niederschlagstagen bzw. Sonnenstunden je Tag */
  tableFull: { days: 18, sun: 11 },
});
/** px – Mindesthöhe eines Farbverlaufs (ein Verlauf der Höhe 0 wird nicht gezeichnet) */
export const GRADIENT_MIN_PX = 0.01;

// ---------------- „Regen in X Minuten“ ----------------

/** Balken: Höhe nach Stärke (logarithmisch zwischen rate[0] und rate[1] mm/h) und nassem Anteil (voll ab fullCover);
 *  jeder nasse Balken mindestens min, Stärke ab base */
export const RAIN_BARS = frozen({ rate: [0.2, 30], min: 0.15, base: 0.25, fullCover: 0.7,
  dryPct: 6,       // % – Höhe eines trockenen Balkens
  axisMarks: 3 });  // Zeitmarken unter den Balken nach „Jetzt“ (gleiche Abstände bis RADAR_SPAN_MIN)
/** % – Regenrisiko auf diese Schritte gerundet */
export const POP_STEP = 5;

// ---------------- Radarkarte (js/radar.js, js/radar-timeline.js) ----------------

/** Radarkarte: Darstellung und Bedienung */
export const RADAR_MAP = frozen({
  opacity: 0.8,             // Deckkraft von Radar, Hochrechnung und Modellbild
  zoom: 7,                  // Zoom beim Öffnen und beim Zentrieren (mindestens)
  minZoom: 3, maxZoom: 11,  // weiter heraus bzw. hinein lässt die Karte nicht zoomen
  center: [51, 10],         // ohne Ort: Mitte Deutschlands
  wheelPx: 120,             // Mausrad: Pixel je Zoomstufe
  tapTolerance: 15,         // px
  pinPx: 22,                // Standortmarke
  pane: { clouds: 340, radar: 350, snow: 450 }, // Ebenen übereinander (z-index; Leaflet: Kacheln 200, Overlays 400)
  errors: { base: 4, radar: 3 }, // so viele Kachelfehler, bis ein Hinweis erscheint
  moveDebounceMs: 700,      // nach dem Verschieben so lange warten, bis nachgeladen wird
  cleanupMs: 400,           // ausgeblendete Radarbilder danach entfernen
  modelPad: 0.35,           // Modell-Raster: Rand um den Ausschnitt (Anteil je Seite)
});
/** Zeitleiste der Radarkarte */
export const TIMELINE = frozen({
  frameMs: 650,        // ms je Bild beim Abspielen (bei 10-min-Abstand; kürzere Abstände schneller, höchstens doppelt)
  endPause: 3,         // am letzten Bild so viele Bildlängen stehen bleiben
  nowInsetPx: 22,      // px – Abstand des Jetzt-Strichs zum Rand (CSS --range-thumb)
  radarLookahead: 2,   // „nächstes Radarbild“: höchstens so viele Bilder weiter suchen
  modelSlackS: 60,     // s – Modell-Viertelstunden ohne Hochrechnung: so viel über RADAR_SPAN_MIN hinaus
});

// ---------------- Voreinstellungen ----------------

/** Einstellungen beim ersten Start. pollen: die häufigsten Auslöser in Deutschland (Gräser, Birke; Erle als
 *  häufigster Frühblüher, Hasel liefert das Modell nicht) */
export const DEFAULT_SETTINGS = frozen({ temp: 'c', wind: 'kmh', pressure: 'hpa', precip: 'mm', theme: 'auto', pollen: ['grass', 'birch', 'alder'] });
/** Höchstens so viele Pollenarten in der Pollen-Kachel */
export const POLLEN_MAX = 3;

// ---------------- Bedienung ----------------

/** ms – Ortssuche: nach der letzten Eingabe so lange warten; Suchfeld nach dem Öffnen so spät fokussieren */
export const SEARCH_MS = frozen({ debounce: 280, focus: 50 });
/** Ortssuche erst ab so vielen Zeichen */
export const SEARCH_MIN_CHARS = 2;
/** Sprache und Region für Datum, Uhrzeit und Zahlen */
export const LOCALE = 'de-DE';
/** h – Niederschlagskachel: Summe über so viele Stunden ab jetzt */
export const PRECIP_SUM_H = 24;
/** ms – Hinweis unten (Toast): Standard, Fehler beim Standort, Standort blockiert */
export const TOAST_MS = frozen({ normal: 3500, geoError: 7000, geoBlocked: 5000 });
/** ms – Bildschirmleser: kurze Pause, damit dieselbe Meldung erneut vorgelesen wird */
export const ANNOUNCE_MS = 30;

// ---------------- Gesten und Übergänge ----------------
// Laufzeiten, die auch im CSS stehen (SHEET.slideMs, SHEET.fadeMs, PTR.settleMs), müssen zu css/tokens.css passen.

/** Wischen zwischen den Hauptansichten (js/swipe.js). Strecken in px, Anteile der Bildschirmbreite */
export const SWIPE = frozen({
  lockPx: 12,        // bis zur Richtungsentscheidung
  dirRatio: 1.3,     // waagerecht, wenn so viel mehr als senkrecht
  dist: 0.26,        // Anteil der Breite, ab dem gewechselt wird
  flick: 0.45,       // px/ms – schnelles Wischen genügt auch bei kurzer Strecke (ab flickMinPx)
  flickMinPx: 40,
  ms: 220,           // Dauer des Übergangs
  edgeGive: 0.2,     // am Rand (kein Nachbar) gibt die Ansicht nur so weit nach
  fade: { max: 0.35, rate: 0.5 }, // beim Ziehen ausblenden: höchstens max, je Breite rate
  out: { share: 0.7, shift: 0.45 }, // alte Ansicht: Anteil der Dauer, Weg (Anteil der Breite)
  inShift: 0.3,      // neue Ansicht kommt von so weit her
  cleanupMs: { back: 20, in: 30 }, // nach dem Übergang aufräumen (zusätzlich zur Dauer)
});
/** Blatt von unten (js/sheet.js) */
export const SHEET = frozen({
  slideMs: 320,      // Ein-/Ausfahren (CSS --sheet-ms); danach wird der Inhalt geleert
  fadeMs: 280,       // Abdunkeln des Hintergrunds (CSS --sheet-fade-ms); danach Fokus auf „Schließen“
  lockPx: 10, dirRatio: 1.3, // px bis zur Richtungsentscheidung; seitlich, wenn so viel mehr waagerecht als senkrecht
  /** seitlich zum nächsten Tag wischen: Inhalt folgt dem Finger mit follow, blendet bis fadeMax aus (voll nach
   *  fadePx), wechselt ab switchPx; der neue Tag kommt von inShiftPx her mit Deckkraft inOpacity */
  side: { follow: 0.35, fadeMax: 0.4, fadePx: 600, switchPx: 60, inShiftPx: 60, inOpacity: 0.4 },
  closePx: 110,      // nach unten ziehen schließt ab dieser Strecke
});
/** Ziehen zum Aktualisieren (js/ptr.js) */
export const PTR = frozen({
  thresholdPx: 72, maxPx: 110, // px – ab thresholdPx wird beim Loslassen aktualisiert; weiter als maxPx geht es nicht
  resist: 0.5,       // Anzeige folgt dem Finger mit diesem Anteil
  offsetPx: 48,      // Startlage der Anzeige über dem Rand
  turnDeg: 270,      // Drehung bis zur Auslöseschwelle
  settleMs: 250,     // Zurückfedern (CSS --ptr-settle-ms)
  vibrateMs: 8,       // ms – kurzes Vibrieren, wenn das Aktualisieren ausgelöst wird
});
/** Schneeflocken auf der Radarkarte (js/snowfall.js) */
export const SNOWFALL = frozen({
  cellPx: 12,               // Raster der Schnee-Maske
  density: 1 / 1500,        // Flocken je px² (über die ganze Karte verteilt; sichtbar nur im Schnee)
  rebuildMs: 400,           // Maske höchstens so oft neu (Kacheln laden nacheinander nach)
  fps: 30,                  // Bilder je Sekunde
  pad: 0.25,                // Rand um den sichtbaren Ausschnitt (Anteil der Kartengröße je Seite)
  sizes: [1.4, 2.6, 4],     // Radius: Punkt, kleiner Stern, Stern mit Seitenästen
  mix: [0.45, 0.6],         // Anteil Punkte; vom Rest Anteil kleiner Sterne
  speed: [14, 30],          // px/s
  sway: [4, 12],            // px seitliches Pendeln
  swayRate: 0.8, spinRate: 0.4, // je s
  alpha: 0.92, minAlpha: 0.03, fadeRate: 4, // Deckkraft, unsichtbar ab, Ein-/Ausblenden je s
  maxDtS: 0.1,              // s – längere Pausen (Tab im Hintergrund) zählen nur so viel, sonst springen die Flocken
  minWaitMs: 16,            // ms – kürzeste Wartezeit bis zum nächsten Neuaufbau der Maske
  edgePx: 4,                // px – Flocken verschwinden erst so weit außerhalb des Randes
  maxDpr: 2,                // Auflösung höchstens doppelt (spart Akku auf hochauflösenden Displays)
  timerMinMs: 4,            // kürzere Wartezeiten gleich mit dem nächsten Bild statt per Zeitgeber
});

// ---------------- Wetter-Effekte (js/fx.js, js/dials.js) ----------------
// Bereiche [von, bis]; Dauer in s je Durchlauf, Größe als Faktor, Lage in % der Fläche.
// Bei „Bewegung reduzieren“ blendet das CSS alle Effekte aus.

export const FX = frozen({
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
});
