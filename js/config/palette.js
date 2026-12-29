// Farben, die im Code gerechnet werden (Diagramme, Radar, Wolken). Nur Werte, keine Logik.
// Die übrigen Farben der Oberfläche stehen als CSS-Variablen in css/tokens.css.
// Farben als [r, g, b] (0…255), mit Deckkraft als [r, g, b, a] (a 0…1).

import { frozen } from './freeze.js';

// ---------------- Temperatur ----------------

/** °C → Farbe, je Design eine eigene Skala: Blau (Frost) – Hellblau – Gelb – Orange – Rot (Hitze). Unter dem ersten und über
 *  dem letzten Punkt bleibt die Farbe gleich. Hell: zu den Enden dunkler, bis Tiefblau und verbranntes Rot. Dunkel: Dunkle
 *  Farben wären dort nicht lesbar, deshalb leuchten die Enden. In beiden gilt: Wärmeres ist nie heller, blasser oder weniger
 *  rot als Kühleres (prüft tests/config.test.mjs). js/temp-color.js mischt dazwischen. */
export const TEMP_STOPS = frozen({
  light: [[-10, [5, 36, 130]], [0, [24, 108, 206]], [10, [120, 179, 214]], [20, [232, 166, 40]], [28, [212, 80, 3]], [35, [123, 8, 9]]],
  dark: [[-10, [75, 129, 254]], [0, [95, 174, 245]], [10, [176, 216, 236]], [20, [248, 193, 67]], [28, [255, 126, 45]], [35, [255, 53, 52]]],
});
/** °C – Klima: Farbpunkte der Legende und der Abweichung vom Mittel (kälter / wie üblich / wärmer) */
export const CLIMATE_TEMP = frozen({ cold: 0, normal: 12, warm: 22, hot: 30 });
/** Farbverläufe der Temperatur: Stufen der waagerechten Legende und des senkrechten Linienverlaufs */
export const TEMP_GRADIENT_STOPS = frozen({ legend: 10, line: 14, climate: 12 });

// ---------------- Radar (dBZ → Farbe) ----------------

/** dBZ – ab hier Gelb: Gewitterkerne (≈ 36 mm/h) */
export const RADAR_THUNDER_DBZ = 48;
/** Regen: nur Blau, je stärker desto dunkler; Gewitterkerne (ab 48 dBZ ≈ 36 mm/h) als einzige Ausnahme Gelb. Kein Rot
 *  oder Pink: Es bisse sich mit dem Violett des Schnees. Erster Punkt = kleinste angezeigte Stärke (darunter nichts; bei
 *  Regen und Schnee gleich).
 *  Unter WET_DBZ (12 dBZ ≈ 0,2 mm/h, js/config/thresholds.js) nur „Niesel“, ein durchsichtiges Blau-Lila (farbig
 *  genug, um sich vom Grau der Wolken abzuheben): Das zählt die Regenzeile nicht als Regen (verdunstet meist oder ist
 *  kaum messbar). Darüber je Wort der Regenzeile ein eigener Farbbereich mit Stufe an der Grenze: „Leichter Regen“
 *  Hellblau, „Regen“ Mittelblau (ab RAIN_RATE.moderate 2,5 mm/h ≈ 29,4 dBZ), „Starker Regen“ Dunkelblau (ab
 *  RAIN_RATE.heavy 7,6 mm/h ≈ 37,1 dBZ); tests/nowcast.test.mjs prüft die Grenzen. */
export const RADAR_RAIN = frozen([
  [3, [172, 190, 255, 0.4]], [11.9, [172, 190, 255, 0.62]],
  [12, [125, 186, 242, 0.9]], [29.3, [70, 148, 230, 1]],
  [29.4, [30, 108, 210, 1]], [37, [18, 80, 180, 1]],
  [37.1, [10, 58, 158, 1]], [47.9, [6, 40, 112, 1]],
  [RADAR_THUNDER_DBZ, [255, 225, 50, 1]], [56, [255, 205, 0, 1]], [67, [255, 185, 0, 1]],
]);
/** Schnee: eigene Violett-Skala, deutlich vom Regen-Blau abgesetzt; Stufen wie beim Regen: „Griesel“ (Rosa-Lila),
 *  „Leichter Schneefall“, „Schneefall“ (ab SNOW_RATE.moderate 1 mm/h ≈ 23,0 dBZ), „Starker Schneefall“ (ab 4 mm/h ≈ 32,6 dBZ) */
export const RADAR_SNOW = frozen([
  [3, [222, 184, 255, 0.4]], [11.9, [222, 184, 255, 0.62]],
  [12, [195, 170, 255, 0.95]], [22.9, [165, 125, 248, 1]],
  [23, [135, 85, 232, 1]], [32.5, [110, 58, 210, 1]],
  [32.6, [80, 30, 170, 1]], [67, [55, 12, 120, 1]],
]);
/** Legende der Radarkarte (js/radar-info.js): je Wort eine gleich breite Stufe (Niesel/Griesel, leicht, mittel,
 *  stark), ohne Gewitter-Gelb (erklärt das Infoblatt); Mindest-Deckkraft, damit Leichtes lesbar bleibt */
export const RADAR_LEGEND = frozen({ minAlpha: 0.7 });

// ---------------- Wolken (Ebene „Wolken“ der Radarkarte) ----------------

/** Farbe dünner (lo) und dichter (hi) Bewölkung und höchste Deckkraft, je hell/dunkel */
export const CLOUDS = frozen({
  light: { lo: [226, 230, 236], hi: [128, 138, 154], maxAlpha: 0.7 },
  dark: { lo: [176, 184, 198], hi: [214, 220, 232], maxAlpha: 0.52 },
});
