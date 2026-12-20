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

/** Regen: nur Blau, je stärker desto dunkler; Gewitterkerne (ab 48 dBZ ≈ 36 mm/h) als einzige Ausnahme Gelb. Kein Rot
 *  oder Pink: Es bisse sich mit dem Violett des Schnees. Erster Punkt = kleinste angezeigte Stärke (darunter nichts; bei
 *  Regen und Schnee gleich).
 *  Unter WET_DBZ (12 dBZ ≈ 0,2 mm/h, js/config/thresholds.js) nur ein blasser Schleier: Das zählt die Regenzeile nicht
 *  als Regen (verdunstet meist oder ist kaum messbar). Darüber je Wort der Regenzeile ein eigener Farbbereich mit
 *  Stufe an der Grenze: „Leichter Regen“ Hellblau, „Regen“ Mittelblau (ab RAIN_RATE.moderate 2,5 mm/h ≈ 29,4 dBZ),
 *  „Starker Regen“ Dunkelblau (ab RAIN_RATE.heavy 7,6 mm/h ≈ 37,1 dBZ); tests/nowcast.test.mjs prüft die Grenzen. */
/** dBZ – ab hier Gelb: Gewitterkerne (≈ 36 mm/h) */
export const RADAR_THUNDER_DBZ = 48;
export const RADAR_RAIN = frozen([
  [3, [160, 205, 245, 0.1]], [11.9, [150, 198, 243, 0.22]],
  [12, [125, 186, 242, 0.9]], [29.3, [70, 148, 230, 1]],
  [29.4, [30, 108, 210, 1]], [37, [18, 80, 180, 1]],
  [37.1, [6, 50, 130, 1]], [47.9, [0, 28, 78, 1]],
  [RADAR_THUNDER_DBZ, [255, 225, 50, 1]], [56, [255, 205, 0, 1]], [67, [255, 185, 0, 1]],
]);
/** Schnee: eigene Violett-Skala, deutlich vom Regen-Blau abgesetzt; Schleier und Stufen wie beim Regen:
 *  „Leichter Schneefall“, „Schneefall“ (ab SNOW_RATE.moderate 1 mm/h ≈ 23,0 dBZ), „Starker Schneefall“ (ab 4 mm/h ≈ 32,6 dBZ) */
export const RADAR_SNOW = frozen([
  [3, [200, 175, 255, 0.12]], [11.9, [195, 168, 255, 0.25]],
  [12, [195, 170, 255, 0.95]], [22.9, [165, 125, 248, 1]],
  [23, [135, 85, 232, 1]], [32.5, [110, 58, 210, 1]],
  [32.6, [80, 30, 170, 1]], [67, [55, 12, 120, 1]],
]);
/** Legende der Radarkarte: dBZ-Punkte des Verlaufs (Abstand im Balken wie in dBZ, Stufen bleiben Stufen), ab WET_DBZ –
 *  der Schleier darunter ist kein Regen; Mindest-Deckkraft (damit Leichtes lesbar bleibt) */
export const RADAR_LEGEND = frozen({
  rain: [12, 29.3, 29.4, 37, 37.1, 47.9, 48, 54],
  snow: [12, 22.9, 23, 32.5, 32.6, 45],
  minAlpha: 0.7,
});

// ---------------- Wolken (Ebene „Wolken“ der Radarkarte) ----------------

/** Farbe dünner (lo) und dichter (hi) Bewölkung und höchste Deckkraft, je hell/dunkel */
export const CLOUDS = frozen({
  light: { lo: [226, 230, 236], hi: [128, 138, 154], maxAlpha: 0.7 },
  dark: { lo: [176, 184, 198], hi: [214, 220, 232], maxAlpha: 0.52 },
});
