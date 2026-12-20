// Farben, die im Code gerechnet werden (Diagramme, Radar, Wolken). Nur Werte, keine Logik.
// Die übrigen Farben der Oberfläche stehen als CSS-Variablen in css/tokens.css.
// Farben als [r, g, b] (0…255), mit Deckkraft als [r, g, b, a] (a 0…1).

import { frozen } from './freeze.js';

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

/** Regen: nur Blau, je stärker desto dunkler (leicht: helles, halb durchsichtiges Blau · sehr stark: Nachtblau);
 *  Gewitterkerne (ab 48 dBZ ≈ 36 mm/h) als einzige Ausnahme Gelb. Kein Rot oder Pink: Es bisse sich mit dem Violett
 *  des Schnees. Erster Punkt = kleinste angezeigte Stärke (darunter nichts; bei Regen und Schnee gleich). */
export const RADAR_RAIN = frozen([
  [3, [160, 205, 245, 0.55]], [8, [125, 185, 240, 0.8]], [14, [90, 160, 232, 0.95]], [20, [50, 130, 220, 1]],
  [26, [25, 102, 200, 1]], [32, [12, 78, 172, 1]], [38, [5, 58, 140, 1]], [43, [0, 42, 110, 1]], [47, [0, 30, 82, 1]],
  [48, [255, 225, 50, 1]], [56, [255, 205, 0, 1]], [67, [255, 185, 0, 1]],
]);
/** Schnee: eigene Violett-Skala, deutlich vom Regen-Blau abgesetzt */
export const RADAR_SNOW = frozen([
  [3, [200, 175, 255, 0.65]], [9, [190, 160, 255, 0.85]], [15, [170, 135, 250, 1]], [21, [140, 95, 235, 1]],
  [27, [110, 60, 210, 1]], [35, [80, 30, 170, 1]], [67, [60, 15, 130, 1]],
]);
/** Legende der Radarkarte: dBZ-Punkte des Verlaufs (Abstand im Balken wie in dBZ), Mindest-Deckkraft (damit Leichtes
 *  lesbar bleibt) */
export const RADAR_LEGEND = frozen({
  rain: [5, 14, 20, 26, 32, 38, 43, 47, 48, 52],
  snow: [5, 11, 17, 23, 29, 35],
  minAlpha: 0.7,
});

// ---------------- Wolken (Ebene „Wolken“ der Radarkarte) ----------------

/** Farbe dünner (lo) und dichter (hi) Bewölkung und höchste Deckkraft, je hell/dunkel */
export const CLOUDS = frozen({
  light: { lo: [226, 230, 236], hi: [128, 138, 154], maxAlpha: 0.7 },
  dark: { lo: [176, 184, 198], hi: [214, 220, 232], maxAlpha: 0.52 },
});
