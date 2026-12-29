// Temperatur → Farbe (Skalen: js/config/palette.js, TEMP_STOPS). Hell und dunkel haben eigene Skalen. Die Farben stehen als
// CSS-Variablen je Grad im Dokument: Wechselt das Design, stimmt alles Gezeichnete ohne neues Zeichnen.
import { TEMP_STOPS } from './config/palette.js';
import { frozen } from './config/freeze.js';
import { rgbToLab, labToRgb, luminance } from './math.js';

const T_MIN = TEMP_STOPS.light[0][0], T_MAX = TEMP_STOPS.light.at(-1)[0];
/** Schrift im hellen Design: höchstens so hell (Leuchtdichte, ergibt auf Weiß den Kontrast 4,6), abgedunkelt in Schritten von step (OKLab) */
const INK = frozen({ maxLum: 0.178, step: 0.002 });

/** Farben je Grad von T_MIN bis T_MAX, gemischt in OKLab: Von Blau nach Gelb geht es so über ein helles Grau, nicht über Grün */
function scale(stops) {
  const lab = stops.map(([t, c]) => [t, rgbToLab(c)]);
  return Array.from({ length: T_MAX - T_MIN + 1 }, (_, k) => {
    const t = T_MIN + k, i = Math.max(1, lab.findIndex(([s]) => s >= t)), [t0, a] = lab[i - 1], [t1, b] = lab[i];
    return a.map((v, j) => v + ((b[j] - v) * (t - t0)) / (t1 - t0));
  });
}
/** Dieselbe Farbe als Schrift auf Weiß: nur dunkler, der Farbton bleibt */
function darken([l, a, b]) {
  let rgb = labToRgb([l, a, b]);
  while (luminance(rgb) > INK.maxLum) { l -= INK.step; rgb = labToRgb([l, a, b]); }
  return rgb;
}
const light = scale(TEMP_STOPS.light), dark = scale(TEMP_STOPS.dark).map(labToRgb);
/** Je Design Farbe (fill) und Schriftfarbe (ink) je Grad; im dunklen Design ist die Skala selbst hell genug für Schrift */
export const TEMP_COLORS = frozen({ light: { fill: light.map(labToRgb), ink: light.map(darken) }, dark: { fill: dark, ink: dark } });

if (typeof document !== 'undefined' && document.head) {
  const vars = ({ fill, ink }) => fill.map((c, i) => `--t${i}:${c.join(' ')};--ti${i}:${ink[i].join(' ')}`).join(';');
  const style = document.createElement('style');
  style.textContent = `:root{${vars(TEMP_COLORS.light)}}:root[data-theme="dark"]{${vars(TEMP_COLORS.dark)}}`;
  document.head.append(style);
}

const index = (c) => Math.round(Math.max(T_MIN, Math.min(T_MAX, +c || 0))) - T_MIN;
/** Farbe für eine Temperatur in °C, als „r g b“ für rgb(… / Deckkraft) */
export const tempRgb = (c) => `var(--t${index(c)})`;
/** Farbe für eine Temperatur in °C (nur in Stil-Angaben) */
export const tempColor = (c) => `rgb(${tempRgb(c)})`;
/** Dieselbe Farbe als Schrift (Stil-Angabe) */
export const tempInk = (c) => `color:rgb(var(--ti${index(c)}))`;
