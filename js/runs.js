// Viele Rechnungen, eine Auswertung: Die Läufe des Ensembles (js/ensemble.js), die einzelnen Wettermodelle, die es
// ersetzen (js/spread.js), und die Feinmodelle (js/hires.js) werden hier nach denselben Regeln zu Kennzahlen je Stunde,
// Tagesabschnitt und Tag. So heißt „60 % Regen“ überall dasselbe, egal welche Quelle gerade geladen ist.
//
// Gewichtung: Jeder Dienst zählt gleich viel (sonst bestimmte ECMWF mit 51 Läufen fast allein), innerhalb eines
// Dienstes jeder Lauf gleich. Reicht ein Dienst nicht so weit wie die anderen (ICON-EPS 7,5 Tage), läuft er über seine
// letzten Stunden (fadeH) aus: Fiele er plötzlich weg, spränge die Vorhersage von einem Tag zum nächsten.
import { ENSEMBLE, MIN_PRECIP, DRY_DAY_FROM, WARN_CONFIG, WARN_RAIN_SUM_H } from './config/thresholds.js';
import { LIMITS } from './config/sources.js';
import { SEGMENTS, DAY_MID } from './days.js';
import { dayKey, localParts, HOUR_S, DAY_S } from './time.js';
import { finite as num } from './util.js';

const DIGITS = 100; // gespeichert mit zwei Nachkommastellen (°C, mm) – genauer messen die Modelle nicht
export const r2 = (v) => (v == null ? null : Math.round(v * DIGITS) / DIGITS);

/**
 * Gewichtetes Quantil: pairs [[Wert, Gewicht]], q 0…1. Linear zwischen den Mitten der Gewichte
 * (bei gleichen Gewichten wie das übliche Quantil). null ohne Werte.
 */
export function wQuantile(pairs, q) {
  const s = pairs.filter(([v, w]) => v != null && w > 0).sort((a, b) => a[0] - b[0]);
  if (!s.length) return null;
  const total = s.reduce((t, [, w]) => t + w, 0);
  let acc = 0;
  const mids = s.map(([v, w]) => { const m = (acc + w / 2) / total; acc += w; return [v, m]; });
  if (q <= mids[0][1]) return mids[0][0];
  for (let k = 1; k < mids.length; k++) {
    const [v1, m1] = mids[k];
    if (q <= m1) { const [v0, m0] = mids[k - 1]; return v0 + (v1 - v0) * ((q - m0) / (m1 - m0)); }
  }
  return mids.at(-1)[0];
}
const [BAND_LO, BAND_HI] = ENSEMBLE.band;
const MEDIAN = (BAND_LO + BAND_HI) / 2;
/** [unten, Median, oben] gewichtet */
const trio = (pairs) => [BAND_LO, MEDIAN, BAND_HI].map((q) => r2(wQuantile(pairs, q)));

/** Zeitachse einer Antwort brauchbar? */
export const validTimes = (t) => Array.isArray(t) && t.length > 0 && t.length <= LIMITS.hours && t.every(Number.isFinite);

/**
 * Niederschlag auf „Stunde ab Zeitpunkt“ umgestellt wie die Vorhersage (js/api.js: toHourStart): Bei Open-Meteo steht er
 * am Ende der Stunde, für Stunde i gilt der Wert bei i + 1. Die allerletzte Stunde hat keinen Folgewert, dort gilt die
 * Menge der Stunde davor (sonst fehlte dem letzten Tag eine Stunde, und er bekäme gar keine Werte).
 */
export function fromHourStart(arr, time) {
  const n = time.length;
  return arr.map((_, i) => (i + 1 < n ? (time[i + 1] - time[i] === HOUR_S ? num(arr[i + 1]) : null) : i > 0 ? num(arr[i]) : null));
}

const HEAVY = WARN_CONFIG.rain[0]; // unterste Stufe Starkregen: Menge je Stunde oder in WARN_RAIN_SUM_H Stunden
/** Je Stunde: Gehört sie in diesem Lauf zu Starkregen? (die Menge der Stunde oder der Summe, zu der sie beiträgt) */
export function heavyHours(precip) {
  const out = precip.map((mm) => mm >= HEAVY.hour);
  precip.forEach((_, i) => {
    let sum = 0;
    for (let k = i; k < Math.min(precip.length, i + WARN_RAIN_SUM_H); k++) sum += precip[k] || 0;
    if (sum >= HEAVY.sum6) for (let k = i; k < Math.min(precip.length, i + WARN_RAIN_SUM_H); k++) if (precip[k] >= MIN_PRECIP) out[k] = true;
  });
  return out;
}

/**
 * Läufe -> Kennzahlen (so gespeichert).
 * @param fams  je Dienst seine Läufe: [{ runs: [{ precip, temp? }] }], Niederschlag ab Stundenbeginn (fromHourStart)
 * @param opts  hourMm: ab so viel mm ist eine Stunde nass; fadeH: so viele Stunden vor seinem Ende läuft ein Dienst aus
 * @returns { hours, days }
 *  hours: je Stunde n Dienste, p Anteil nasser Läufe (0…1), mean mittlere Menge aller Läufe, heavy Anteil mit Starkregen,
 *         mit Temperatur dazu lo, mid, hi (Spanne ENSEMBLE.band und Median)
 *  days:  nur Tage ab Mitternacht (Ortszeit): t wie daily.time der Vorhersage; je ab ENSEMBLE.wetMm: segs [{ n, p, mid }]
 *         Anteil je Tagesabschnitt und Median der nassen Läufe, day { n, p } dasselbe von DRY_DAY_FROM bis 24 Uhr (die
 *         Nacht zählt nicht), p am ganzen Tag, wetSpan, wetMid Menge der nassen Läufe; runs, models: Läufe und Dienste mit
 *         ganzem Tag; mit Temperatur tmax, tmin [unten, Median, oben]
 */
export function reduceRuns(fams, time, tz, { hourMm = ENSEMBLE.hourMm, fadeH = 0 } = {}) {
  const last = time.at(-1) - HOUR_S;
  // Gewicht eines Dienstes zum Zeitpunkt t: 1, vor seinem Ende linear gegen 0 (nie ganz: reicht nur er noch, zählt er)
  const fades = fams.map(({ runs }) => {
    const end = time[runs[0].precip.findLastIndex((v) => v != null)] ?? time[0];
    return end >= last || !fadeH ? () => 1 : (t) => Math.min(1, Math.max(Number.EPSILON, (end - t) / (fadeH * HOUR_S)));
  });
  /** [[Lauf, Gewicht, Dienst]] der Läufe, die ok(Lauf) erfüllen; Summe der Gewichte 1 */
  const weighted = (ok, t) => {
    const per = fams.map((f, k) => ({ k, runs: f.runs.filter(ok), g: fades[k](t) })).filter((x) => x.runs.length);
    const total = per.reduce((s, x) => s + x.g, 0);
    return per.flatMap(({ k, runs, g }) => runs.map((run) => [run, g / (total * runs.length), k]));
  };
  const count = (w) => new Set(w.map(([, , k]) => k)).size;
  const share = (w, wet) => (w.length ? r2(w.reduce((s, [run, g]) => s + (wet(run) ? g : 0), 0)) : null);
  const heavy = new Map(fams.flatMap((f) => f.runs).map((run) => [run, heavyHours(run.precip)]));
  const temps = fams.some((f) => f.runs.some((run) => run.temp));

  const hours = { n: [], p: [], mean: [], heavy: [], ...(temps ? { lo: [], mid: [], hi: [] } : {}) };
  time.forEach((t, i) => {
    const w = weighted((run) => run.precip[i] != null, t);
    hours.n.push(count(w));
    hours.p.push(share(w, (run) => run.precip[i] >= hourMm));
    hours.mean.push(w.length ? r2(w.reduce((s, [run, g]) => s + run.precip[i] * g, 0)) : null);
    hours.heavy.push(share(w, (run) => heavy.get(run)[i]));
    if (!temps) return;
    const wt = weighted((run) => run.temp[i] != null, t); // ein einzelner Lauf hat keine Spanne
    const [lo, mid, hi] = wt.length > 1 ? trio(wt.map(([run, g]) => [run.temp[i], g])) : [null, null, null];
    hours.lo.push(lo); hours.mid.push(mid); hours.hi.push(hi);
  });

  // Tage nach Ortszeit. Open-Meteo zählt daily.time in Schritten von 24 Stunden weiter, auch über eine Zeitumstellung
  const byDay = new Map();
  time.forEach((ts, i) => { const k = dayKey(ts, tz); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(i); });
  const days = [];
  if (localParts(time[0], tz).h !== 0) return { hours, days };
  [...byDay.values()].forEach((idx, di) => {
    if (idx.length < LIMITS.dayHours) return;
    const t = time[0] + di * DAY_S;
    const hourOf = new Map(idx.map((i) => [i, localParts(time[i], tz).h]));
    const total = (run, list) => list.reduce((s, i) => s + run.precip[i], 0);
    /** Läufe mit allen Stunden aus list und ihre Menge: [[Menge, Gewicht, Dienst]] */
    const sums = (list) => (list.length ? weighted((run) => list.every((i) => run.precip[i] != null), time[list[0]]) : []).map(([run, g, k]) => [total(run, list), g, k]);
    const wetShare = (s) => (s.length ? r2(s.reduce((a, [mm, g]) => a + (mm >= ENSEMBLE.wetMm ? g : 0), 0)) : null);
    const wetOf = (s) => s.filter(([mm]) => mm >= ENSEMBLE.wetMm);
    const all = sums(idx), wet = wetOf(all), from = sums(idx.filter((i) => hourOf.get(i) >= DRY_DAY_FROM));
    const full = temps ? weighted((run) => idx.every((i) => run.temp[i] != null && run.precip[i] != null), t + DAY_MID) : [];
    const at = (f) => trio(full.map(([run, g]) => [f(...idx.map((i) => run.temp[i])), g]));
    days.push({
      t, runs: all.length, models: count(all),
      ...(full.length > 1 ? { tmax: at(Math.max), tmin: at(Math.min) } : {}),
      p: wetShare(all), day: { n: count(from), p: wetShare(from) },
      wetSpan: wet.length ? [r2(wQuantile(wet, BAND_LO)), r2(wQuantile(wet, BAND_HI))] : null,
      wetMid: r2(wQuantile(wet, MEDIAN)),
      segs: SEGMENTS.map((seg) => {
        const s = sums(idx.filter((i) => hourOf.get(i) >= seg.from && hourOf.get(i) < seg.to));
        return { n: count(s), p: wetShare(s), mid: r2(wQuantile(wetOf(s), MEDIAN)) };
      }),
    });
  });
  return { hours, days };
}
