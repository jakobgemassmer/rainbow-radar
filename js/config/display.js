// Anzeige: Zeiträume, Karte, Voreinstellungen und Bedienung – was fachlich wirkt. Nur Werte, keine Logik.
// Längen in CSS-Pixeln (px), Zeiten in Millisekunden (ms) bzw. Sekunden (s), wenn nicht anders genannt.
//
// Wo andere Anzeigewerte stehen (jede Zahl genau einmal):
// - Farben: js/config/palette.js.
// - Maße und Laufzeiten, die CSS und JavaScript beide brauchen (Diagrammhöhen, Blatt ein-/ausfahren,
//   Ziehen-zum-Aktualisieren, Griff der Zeitleiste): nur css/tokens.css; JavaScript liest sie über js/css-vars.js.
// - Reine Zeichen- und Gestenmaße, die nur ein Modul braucht: als Konstante oben im Modul – Diagramme
//   (js/charts.js, js/ui-climate.js), Wischen (js/swipe.js), Blatt (js/sheet.js), Ziehen-zum-Aktualisieren
//   (js/ptr.js), Schneeflocken (js/snowfall.js), Wetter-Effekte (js/fx.js), Kacheltexte (js/fit.js).
//
// Hängt zusammen (prüft tests/config.test.mjs):
// - HOUR_COUNT Stunden ab jetzt liegen in den abgefragten Stunden (FORECAST_DAYS, js/config/sources.js).
// - RADAR_TOMORROW_MAX_H ≤ MODEL_AHEAD_H (Modell-Raster) und ≤ M15_AHEAD_H (Sonne bis Ende morgen).

import { frozen } from './freeze.js';

// ---------------- Zeiträume ----------------

/** Stunden ab jetzt in Stundenleiste, Diagramm und Legende von „Heute“ (jetzt + 24 Stunden) */
export const HOUR_COUNT = 25;
/** Tagesabschnitte (Stunden von–bis, Ortszeit; at: im Satz) – Vorschau-Details und Tagessymbol (js/days.js) */
export const DAY_SEGMENTS = frozen([
  { key: 'night', label: 'Nacht', at: 'nachts', from: 0, to: 6 },
  { key: 'morning', label: 'Vormittag', at: 'am Vormittag', from: 6, to: 12 },
  { key: 'afternoon', label: 'Nachmittag', at: 'am Nachmittag', from: 12, to: 18 },
  { key: 'evening', label: 'Abend', at: 'am Abend', from: 18, to: 24 },
]);
/**
 * Himmel eines Tages in Worten, eine Zeile je Stufe der Bewölkung (js/weathercodes.js: CLOUD_CODES, sonnig bis bedeckt). Tageszeile,
 * Fazit und Blick auf morgen lesen dieselbe Stufe (js/days.js: daySky), nur die Form unterscheidet sich.
 * row: Tageszeile, day: Fazit, short: „erst …, später …“, wet: neben Regen, next: „Morgen eher …“, night: Fazit nachts
 */
export const SKY_WORDS = frozen([
  { row: 'Sonnig', day: 'sonnig', short: 'sonnig', wet: 'sonnig', next: 'sonnig', night: 'klar' },
  { row: 'Heiter', day: 'überwiegend sonnig', short: 'sonnig', wet: 'meist sonnig', next: 'heiter', night: 'meist klar' },
  { row: 'Sonne und Wolken', day: 'Sonne und Wolken', short: 'Sonne und Wolken', wet: 'Sonne und Wolken', next: 'wolkig', night: 'teils bewölkt' },
  { row: 'Viele Wolken', day: 'viele Wolken', short: 'viele Wolken', wet: 'viele Wolken', next: 'bewölkt', night: 'bewölkt' },
  { row: 'Bedeckt', day: 'überwiegend bedeckt', short: 'bedeckt', wet: 'bedeckt', next: 'bedeckt', night: 'bedeckt' },
]);
/** Was fällt, in Worten (js/wx.js: codeSort): Tageszeile, Fazit und Hinweis zur offenen Uhrzeit */
export const RAIN_WORDS = frozen({ storm: 'Gewitter', ice: 'gefrierender Regen', mix: 'Schneeregen', snow: 'Schnee', rain: 'Regen', drizzle: 'Nieselregen' });
/** h – Mitte eines Tagesabschnitts (Symbol im Tagesdiagramm) */
export const DAY_MID_H = 3;
/** h – Radarkarte, Modus „Morgen“: stündlich bis Ende morgen, höchstens so viele Bilder */
export const RADAR_TOMORROW_MAX_H = 48;

/** Platzhalter beim ersten Laden: Stunden in der Stundenleiste, Textbreiten im Wetterkopf, Zeilen der Vorschau,
 *  Höhen der Klima-Platzhalter (px). Die Diagramm-Platzhalter haben die Höhe der Diagramme (css/tokens.css) */
export const SKELETON = frozen({ hours: 7, heroEm: [8, 12], dayRows: 4, dayRowPx: 48, dayRowGapPx: 8, climateHeroPx: 150, climateChartPx: 230 });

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
  center: [51, 10],         // Ausgangslage der Karte
  germany: [[47.3, 5.9], [55, 15]], // ohne Ort: Deutschland
  placeZoom: 9, flyS: 1.5,  // erster Start: So nah fliegt die Karte an den Standort heran, in so vielen Sekunden
  wheelPx: 120,             // Mausrad: Pixel je Zoomstufe
  tapTolerance: 15,         // px
  pane: { clouds: 340, radar: 350, snow: 450 }, // Ebenen übereinander (z-index; Leaflet: Kacheln 200, Overlays 400)
  errors: { base: 4, radar: 3 }, // so viele Kachelfehler, bis ein Hinweis erscheint
  moveDebounceMs: 700,      // nach dem Verschieben so lange warten, bis nachgeladen wird
  cleanupMs: 400,           // ausgeblendete Radarbilder danach entfernen
  loadingDelayMs: 350,      // „Lädt …“ erst, wenn das Sichtbare länger lädt (Bilder aus dem Speicher: kein Aufblitzen)
  modelPad: 0.35,           // Modell-Raster: Rand um den Ausschnitt (Anteil je Seite)
  chromePx: 190,            // Vorladen vor dem ersten Öffnen: Karte so viel niedriger als das Fenster (Zeitleiste, Tableiste)
});
/** Ort auf der Radarkarte antippen (js/radar-place.js) */
export const RADAR_TAP = frozen({
  waitMs: 270,          // so lange auf ein zweites Tippen (Zoom) warten, bevor der Ort öffnet
  slowMs: 900,          // langsamer Doppelklick der Maus: ein eben geöffneter Ort schließt wieder
  radiusPx: 30,         // Umkreis des Fingers: Darin rastet eine Stadt ein
  cityZoom: [7, 8, 9], cityUntil: 10, // Einrasten: immer Städte ab 200.000 Einwohnern, ab diesen Zoomstufen auch ab 100.000, 50.000, 20.000 (js/cities.js); ab cityUntil gar nicht mehr
  ringMs: 650, outMs: 220, // Ring unter dem Finger; Ausblenden der Blase
  dotPx: 22, zIndex: 1000,
  nearMs: 2500,         // so lange wartet die Temperatur der Blase auf Messwert und Stationsvorhersage, dann erscheint erst die des Modells
  edgePx: 10,           // Abstand der Blase vom Kartenrand
  pad: { side: 26, top: 190, bottom: 130 }, // so weit bleibt der Punkt vom Rand der Karte (oben die Blase, unten die Leiste)
  nameLine: 22,         // Ortsnamen auf der Karte: längere stehen in zwei Zeilen (Zeichen)
  nearS: 200,           // s – Balken zu einem Zwischenbild: nächster Wert höchstens so weit entfernt
  digits: 4, nameDigits: 3, names: 40, // Nachkommastellen der Koordinaten; Ortsnamen: gerundet gemerkt, höchstens so viele
});
/** Zeitleiste der Radarkarte */
export const TIMELINE = frozen({
  frameMs: 650,        // ms je Bild beim Abspielen (bei 10-min-Abstand; kürzere Abstände schneller, höchstens doppelt)
  endPause: 3,         // am letzten Bild so viele Bildlängen stehen bleiben
  nowPause: 2.4,       // am neuesten Messbild („jetzt“) so viele Bildlängen stehen bleiben (≈ 1,6 s), dann die Hochrechnung
  waitMs: 4000,        // Abspielen: höchstens so lange auf ein Bild warten, das noch lädt (dann weiter)
  interWaitMs: 400,    // … auf ein Zwischenbild nur so lange (es ist nur Zugabe; die Hochrechnung rechnet es erst, wenn sie steht)
  radarLookahead: 2,   // „nächstes Radarbild“: höchstens so viele Bilder weiter suchen
  modelSlackS: 60,     // s – Modell-Viertelstunden ohne Hochrechnung: so viel über RADAR_SPAN_MIN hinaus
});

// ---------------- Voreinstellungen ----------------

/** Einstellungen beim ersten Start. pollen: die häufigsten Auslöser in Deutschland (Gräser, Birke; Erle als
 *  häufigster Frühblüher, Hasel liefert das Modell nicht). theme steht als geprüfte Kopie auch in js/theme-boot.js */
export const DEFAULT_SETTINGS = frozen({ temp: 'c', wind: 'kmh', pressure: 'hpa', precip: 'mm', theme: 'auto', pollen: ['grass', 'birch', 'alder'] });
/** Höchstens so viele Pollenarten in der Pollen-Kachel */
export const POLLEN_MAX = 3;

// ---------------- Bedienung ----------------

/** ms – Ortssuche: nach der letzten Eingabe so lange warten; Suchfeld nach dem Öffnen so spät fokussieren */
export const SEARCH_MS = frozen({ debounce: 280, focus: 50 });
/** Ortssuche erst ab so vielen Zeichen */
export const SEARCH_MIN_CHARS = 2;
/**
 * Ortssuche mit Tippfehlern (js/typo.js). Varianten fragt die App erst ab minLength Zeichen nach und nur, wenn
 * kein Ort exakt so heißt und keiner mit mindestens bigTown Einwohnern mit der Eingabe beginnt.
 *  Varianten: Wortanfänge mit cuts Zeichen weniger und shortPrefix Zeichen (nie unter minPrefix), ohne doppelt
 *  getippten Buchstaben, Tausch der ersten swaps Nachbarbuchstaben; höchstens maxVariants Abrufe.
 *  Abstand: Buchstabe fehlt, zu viel, falsch oder mit dem Nachbarn vertauscht je 1, nur der Akzent anders (o/ö) accent;
 *  passt nur der Anfang des Namens, kommt prefixCost dazu. Treffer bleiben bis maxShare × Länge der Eingabe
 *  und höchstens slack über dem besten; Rang = Abstand − popWeight × log10(Einwohner).
 */
export const SEARCH_TYPO = frozen({
  minLength: 4, minPrefix: 3, shortPrefix: 4, cuts: 2, swaps: 4, maxVariants: 6, bigTown: 50000,
  accent: 0.5, prefixCost: 0.5, maxShare: 0.2, slack: 0.5, popWeight: 0.2,
});
/** Reihenfolge der Ortssuche (js/typo.js: rankPlaces): Einwohner mal Gewicht. unknown: Einwohner ohne Angabe; own: im eigenen Land;
 *  word: Die Eingabe ist ein ganzes Wort am Anfang des Namens („Bern“ vor Bernau); first: … und Open-Meteo nennt ihn zuerst
 *  (Valencia in Spanien vor dem größeren in Venezuela); part: Stadtteil oder Bezirk */
export const SEARCH_RANK = frozen({ unknown: 50, own: 100, word: 100, first: 5, part: 0.02 });
/** Sprache und Region für Datum, Uhrzeit und Zahlen */
export const LOCALE = 'de-DE';
/** h – Niederschlagskachel: Summe über so viele Stunden ab jetzt */
export const PRECIP_SUM_H = 24;
/** ms – Hinweis unten (Toast): Standard, Fehler beim Standort, Standort blockiert */
/** Falsche Seitenbreite auf dem iPad (js/viewport.js): tolerance px, quarter Grad (Querformat), zoomed Abweichung vom Maßstab 1, tries je Drehung, checkMs nach Start, Drehen und Rückkehr */
export const VIEWPORT = frozen({ tolerance: 40, quarter: 90, zoomed: 0.02, tries: 3, checkMs: [60, 400, 1200] });
export const TOAST_MS = frozen({ normal: 3500, geoError: 7000, geoBlocked: 5000 });
