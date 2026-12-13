// Farben, die im Code gerechnet werden (Diagramme, Radar, Wolken). Nur Werte, keine Logik.
// Die übrigen Farben der Oberfläche stehen als CSS-Variablen in css/tokens.css.
// Farben als [r, g, b] (0…255), mit Deckkraft als [r, g, b, a] (a 0…1).

import { frozen } from './freeze.js';

/** Farbe der Browser-/Statusleiste je Erscheinungsbild – gleich dem Hintergrund (--bg in css/tokens.css),
 *  auch in index.html (meta theme-color) und manifest.webmanifest (prüft tests/config.test.mjs) */
export const BAR_COLOR = frozen({ light: '#f2f2f7', dark: '#000000' });

// ---------------- Temperatur ----------------

/** °C → Farbe: dunkelblau (Frost) – blau – Flieder – Rosa – Orange – Rot – Dunkelrot. Dazwischen wird in OKLCH
 *  gemischt (wahrnehmungsgleich, kein grauer Übergang zwischen Blau und Orange); js/charts.js tempColor. */
export const TEMP_STOPS = frozen([
  [-20, [28, 52, 150]], [-5, [40, 100, 215]], [5, [70, 150, 235]], [12, [150, 140, 220]],
  [20, [245, 150, 60]], [28, [230, 75, 45]], [36, [170, 25, 35]], [45, [100, 10, 25]],
]);
/** °C – Schrittweite der vorab berechneten Farbtabelle */
export const TEMP_STEP = 0.5;
/** °C – Klima: Farbpunkte der Legende und der Abweichung vom Mittel (kälter / wie üblich / wärmer) */
export const CLIMATE_TEMP = frozen({ cold: 0, normal: 12, warm: 22, hot: 30 });
/** Farbverläufe der Temperatur: Stufen der waagerechten Legende und des senkrechten Linienverlaufs */
export const TEMP_GRADIENT_STOPS = frozen({ legend: 10, line: 14, climate: 12 });

// ---------------- Radar (dBZ → Farbe) ----------------

/** Regen: leicht helles, gut sichtbares Blau · mäßig Blautöne · stark Gelb–Rot · extrem Pink.
 *  Erster Punkt = kleinste angezeigte Stärke (darunter nichts; bei Regen und Schnee gleich). */
export const RADAR_RAIN = frozen([
  [3, [120, 190, 245, 0.6]], [7, [110, 190, 245, 0.8]], [14, [120, 205, 245, 0.95]],
  [15, [136, 221, 238, 1]], [19, [27, 174, 226, 1]], [25, [0, 119, 170, 1]], [31, [0, 81, 128, 1]], [34, [0, 71, 104, 1]],
  [35, [255, 238, 0, 1]], [40, [255, 170, 0, 1]], [45, [255, 68, 0, 1]], [50, [193, 0, 0, 1]], [54, [110, 0, 0, 1]],
  [55, [255, 170, 255, 1]], [60, [255, 119, 255, 1]], [67, [255, 230, 255, 1]],
]);
/** Schnee: eigene Violett-Skala, deutlich von Regen-Blau und dem rosa „extrem“ abgesetzt */
export const RADAR_SNOW = frozen([
  [3, [200, 175, 255, 0.65]], [9, [190, 160, 255, 0.85]], [15, [170, 135, 250, 1]], [21, [140, 95, 235, 1]],
  [27, [110, 60, 210, 1]], [35, [80, 30, 170, 1]], [67, [60, 15, 130, 1]],
]);
/** Legende der Radarkarte: dBZ-Punkte des Verlaufs, Mindest-Deckkraft (damit Leichtes lesbar bleibt) */
export const RADAR_LEGEND = frozen({
  rain: [6, 11, 16, 20, 26, 32, 37, 42, 48, 56],
  snow: [5, 11, 17, 23, 29, 35],
  minAlpha: 0.7,
});

// ---------------- Wolken (Ebene „Wolken“ der Radarkarte) ----------------

/** Farbe dünner (lo) und dichter (hi) Bewölkung und höchste Deckkraft, je hell/dunkel */
export const CLOUDS = frozen({
  light: { lo: [226, 230, 236], hi: [128, 138, 154], maxAlpha: 0.7 },
  dark: { lo: [176, 184, 198], hi: [214, 220, 232], maxAlpha: 0.52 },
});
