// Sonnenkachel von „Heute“: welcher Tag gezeigt wird und Sonnenanteil je Viertelstunde bzw. Stunde.
// Rein, ohne Browser (tests/sun.test.mjs).

import { M15_S } from './config/sources.js';
import { TWILIGHT_MIN, SUN_LEVEL } from './config/thresholds.js';
import { HOUR_S } from './time.js';

/** Dämmerung: so lange nach Sonnenuntergang gilt noch „Heute“ (s) */
const TWILIGHT = TWILIGHT_MIN * 60;

/** Welcher Sonnentag gezeigt wird: heute, ab 30 Min. nach Sonnenuntergang der nächste */
export function sunDay(d, ti, now) {
  const set = d.daily.sunset[ti];
  if (set && now > set + TWILIGHT && ti + 1 < d.daily.time.length) return { i: ti + 1, label: 'Morgen' };
  return { i: ti, label: 'Heute' };
}

/**
 * Sonnenanteil je Zeitschritt zwischen Auf- und Untergang: [{ a, b, s }], s = 0…1.
 * Open-Meteo liefert die Sekunden Sonne des VORHERGEHENDEN Schritts; angeschnittene
 * Schritte (Auf-/Untergang) werden auf ihren hellen Teil bezogen. Lücken → [].
 */
export function sunSteps(series, step, rise, set) {
  const out = [];
  const { time, sunshine } = series || {};
  if (!time || !sunshine) return out;
  for (let k = 0; k < time.length; k++) {
    const a = Math.max(time[k] - step, rise), b = Math.min(time[k], set);
    if (b <= a) continue;
    if (sunshine[k] == null) return [];
    out.push({ a, b, s: Math.min(1, sunshine[k] / (b - a)) });
  }
  // nur verwenden, wenn der ganze helle Tag abgedeckt ist
  return out.length && out[0].a === rise && out.at(-1).b === set ? out : [];
}
const sunLevel = (s) => (s >= SUN_LEVEL.sun ? 'sun' : s >= SUN_LEVEL.part ? 'part' : 'cloud');

/**
 * Sekunden Sonne einer Stunde auf ihre Viertelstunden verteilen: im Verhältnis des Modells
 * (ohne Modellsonne gleichmäßig), kein Schritt über seine eigene Länge.
 */
export function spread(steps, sec) {
  const len = steps.map((st) => st.b - st.a);
  const val = new Array(steps.length).fill(0);
  let left = Math.min(sec, len.reduce((a, l) => a + l, 0));
  let open = steps.map((_, k) => k);
  while (left > 0.5 && open.length) {
    const w = open.map((k) => steps[k].s * len[k]);
    const sw = w.reduce((a, x) => a + x, 0);
    const weights = sw > 0 ? w : open.map((k) => len[k]);
    const tot = weights.reduce((a, x) => a + x, 0);
    let used = 0;
    const next = [];
    open.forEach((k, j) => {
      const add = Math.min(len[k] - val[k], (left * weights[j]) / tot);
      val[k] += add; used += add;
      if (len[k] - val[k] > 0.5) next.push(k);
    });
    left -= used;
    if (used < 0.5) break;
    open = next;
  }
  return steps.map((st, k) => ({ a: st.a, b: st.b, s: val[k] / len[k] }));
}

/**
 * Abschnitte für den Bogen, gleiche Stufen zusammengefasst. Wie viel Sonne eine Stunde hat, sagen die Stundenwerte
 * (vergangene gemessen, mit Regen gedeckelt: js/settle.js) – dieselben, aus denen die Sonnenstunden des Tages stammen; die
 * Viertelstunden des Modells verteilen sie nur innerhalb der Stunde.
 */
export function sunRuns(d, rise, set) {
  const quarters = sunSteps(d.m15, M15_S, rise, set), hours = sunSteps(d.hourly, HOUR_S, rise, set);
  const steps = !hours.length ? quarters : hours.flatMap((h) => {
    const inside = quarters.filter((q) => q.a >= h.a && q.b <= h.b);
    return inside.length ? spread(inside, h.s * (h.b - h.a)) : [h];
  });
  const runs = [];
  for (const st of steps) {
    const lv = sunLevel(st.s), last = runs.at(-1);
    if (last && last.lv === lv) last.b = st.b;
    else runs.push({ a: st.a, b: st.b, lv });
  }
  return runs;
}
