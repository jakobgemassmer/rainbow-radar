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
 * Wenig Sonne, über viele Stunden verteilt, läge überall unter der Stufe „teils sonnig“ – der Bogen bliebe grau, obwohl daneben
 * „1:10 h“ steht. Was fehlt, bekommen die sonnigsten bewölkten Schritte (bei Gleichstand die um Mittag) als „teils sonnig“, das zur
 * Hälfte zählt; vom letzten nur so viel, wie noch fehlt.
 */
function showAll(steps, rise, set) {
  const len = (st) => st.b - st.a, noon = (rise + set) / 2, off = (st) => Math.abs((st.a + st.b) / 2 - noon);
  const list = steps.map((st) => ({ ...st, lv: sunLevel(st.s) }));
  let need = 2 * list.reduce((n, st) => n + len(st) * (st.s - (st.lv === 'sun' ? 1 : st.lv === 'part' ? 0.5 : 0)), 0);
  const cut = new Map();
  for (const st of list.filter((x) => x.lv === 'cloud' && x.s > 0).sort((a, b) => b.s - a.s || off(a) - off(b))) {
    if (need < 60) break;
    const part = Math.min(need, len(st)), k = list.indexOf(st), lit = (x) => x && (x.lv !== 'cloud' || cut.has(x));
    const from = lit(list[k - 1]) ? st.a : lit(list[k + 1]) ? st.b - part : st.a + (len(st) - part) / 2; // an ein helles Stück anschließen
    cut.set(st, [{ ...st, b: from }, { ...st, a: from, b: from + part, lv: 'part' }, { ...st, a: from + part }].filter((x) => len(x) > 0));
    need -= part;
  }
  return list.flatMap((st) => cut.get(st) || [st]);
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
  for (const { a, b, lv } of showAll(steps, rise, set)) {
    const last = runs.at(-1);
    if (last && last.lv === lv) last.b = b;
    else runs.push({ a, b, lv });
  }
  return runs;
}
