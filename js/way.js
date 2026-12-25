// Der Zeitraum von „Heute“ und seine Beschriftung: vom Anfang des Tages bis 24 Stunden voraus. Zeitleiste im Kopf (js/hero.js) und
// Diagramm „Temperatur & Niederschlag“ (js/charts.js) zeigen dieselben Stunden mit denselben Wörtern.
import { fmtHour, localParts } from './time.js';
import { HOUR_COUNT } from './config/display.js';
import { frozen } from './config/freeze.js';

/** Weitere Uhrzeiten alle everyH Stunden, Abstand der Beschriftungen, Rand (Anteil), ab dem sie bündig steht statt mittig */
export const WAY = frozen({ everyH: 6, gapPx: 10, edge: 0.06 });

/** Stunden ab jetzt: [früheste (≤ 0), späteste] */
export const reach = (d) => [-Math.min(HOUR_COUNT - 1, d.hourIndex), Math.min(HOUR_COUNT, d.hourly.time.length - d.hourIndex) - 1];

/** Beschriftungen [{ x: Stunde ab jetzt, text }] nach Wichtigkeit: Jetzt, Anfang, Ende, Mitternacht, dann die runden Stunden */
export function wayMarks(d) {
  const { time } = d.hourly, i0 = d.hourIndex, [first, last] = reach(d), clock = (x) => ({ x, text: fmtHour(time[i0 + x], d.tz) });
  const marks = [{ x: 0, text: 'Jetzt' }], more = [];
  if (first < 0) marks.push(clock(first));
  marks.push(clock(last));
  for (let x = first + 1; x < last; x++) {
    const { h } = localParts(time[i0 + x], d.tz);
    if (!h) marks.push({ x, text: 'Morgen' });
    else if (x && h % WAY.everyH === 0) more.push(clock(x));
  }
  return [...marks, ...more];
}

/** Welche Beschriftungen Platz haben: boxes { left, right } nach Wichtigkeit; was einer früheren zu nah kommt, fällt weg */
export function fitMarks(boxes, gap = WAY.gapPx) {
  const taken = [];
  return boxes.map((b) => !taken.some((t) => b.left < t.right + gap && b.right > t.left - gap) && taken.push(b) > 0);
}
