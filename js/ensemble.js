// Ensemble-Vorhersage (Open-Meteo Ensemble-API): Jedes Modell rechnet viele Läufe mit leicht veränderten
// Startwerten (ENSEMBLE_MODELS, zusammen rund 160). Daraus ergibt sich, wie wahrscheinlich Niederschlag ist und
// wie weit die Temperatur schwanken kann – statt eines einzelnen Modells mit Ja/Nein.
//
// Gewichtung: Jede Modellfamilie zählt gleich viel (sonst bestimmte ECMWF mit 51 Läufen fast allein); innerhalb
// einer Familie zählt jeder Lauf gleich. Reicht eine Familie nicht so weit (ICON-EPS 7,5 Tage), verteilen sich
// die Gewichte auf die übrigen.
//
// Ablauf: reduceEnsemble verdichtet die Antwort (rund 0,5 MB) gleich nach dem Abruf zu Kennzahlen je Stunde,
// Tag und Tagesabschnitt (wenige KB, so wird sie gespeichert). ensembleSpread macht daraus dieselbe Form wie
// der Vergleich einzelner Modelle (js/spread.js: computeSpread) – Spannen, Median und Einstufung laufen so durch
// dieselben Wege. ensemblePrecip legt ab MEDIAN_FROM_DAY Niederschlag, Symbol und Risiko der Vorschau fest.
import { ENSEMBLE_MODELS, LIMITS } from './config/sources.js';
import { ENSEMBLE, MEDIAN_FROM_DAY, MIN_PRECIP, SNOW_CM_PER_MM } from './config/thresholds.js';
import { SEGMENTS, dayHours, dayCode, dailyFromHours } from './days.js';
import { dayKey, localParts, isZone, HOUR_S } from './time.js';
import { coord } from './util.js';
import { snowShare, snowMostly, cloudCode, isPrecipCode, withRate, precipType, codeForRate } from './wx.js';
import { WET_CODES, isThunder } from './weathercodes.js';
import { levelFor, tempSnow } from './spread.js';

/** Abfrage: Temperatur und Niederschlag je Stunde aller Läufe */
export function ensembleUrl(base, lat, lon, days) {
  const p = new URLSearchParams({
    latitude: coord(lat), longitude: coord(lon),
    hourly: 'temperature_2m,precipitation',
    models: Object.keys(ENSEMBLE_MODELS).join(','),
    timezone: 'auto', timeformat: 'unixtime', forecast_days: String(days),
  });
  return `${base}?${p}`;
}

const DIGITS = 100; // gespeichert mit zwei Nachkommastellen (°C, mm) – genauer messen die Modelle nicht
const r2 = (v) => (v == null ? null : Math.round(v * DIGITS) / DIGITS);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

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

/** Läufe aus der Antwort: [{ id, runs:[{ temp, precip }] }]; Niederschlag auf „Stunde ab Zeitpunkt“ umgestellt wie
 *  die Vorhersage (js/api.js: toHourStart) */
function families(h) {
  const t = h.time, n = t.length;
  // Niederschlag steht bei Open-Meteo am Ende der Stunde: für Stunde i gilt der Wert bei i + 1. Für die allerletzte
  // Stunde gibt es keinen Folgewert – dort gilt die Menge der Stunde davor (sonst fehlt dem letzten Tag eine Stunde,
  // und er bekäme gar keine Ensemble-Werte).
  const next = (arr) => arr.map((_, i) => (i + 1 < n ? (t[i + 1] - t[i] === HOUR_S ? num(arr[i + 1]) : null) : i > 0 ? num(arr[i]) : null));
  const out = [];
  for (const [id, count] of Object.entries(ENSEMBLE_MODELS)) {
    const runs = [];
    for (let k = 0; k < count; k++) {
      const sfx = `${k ? `_member${String(k).padStart(2, '0')}` : ''}_${id}`;
      const temp = h[`temperature_2m${sfx}`], pr = h[`precipitation${sfx}`];
      if (!Array.isArray(temp) || !Array.isArray(pr) || temp.length !== n || pr.length !== n) continue;
      runs.push({ temp: temp.map(num), precip: next(pr) });
    }
    if (runs.length) out.push({ id, runs });
  }
  return out;
}

/** Gewichte gleich je Familie: [[Lauf, Gewicht, Familie]] für die Läufe, die ok(Lauf) erfüllen */
function weighted(fams, ok) {
  const per = fams.map((f) => f.runs.filter(ok));
  const used = per.filter((r) => r.length).length;
  return per.flatMap((runs, k) => runs.map((run) => [run, 1 / (used * runs.length), k]));
}

/**
 * Antwort der Ensemble-API -> Kennzahlen (so gespeichert). null, wenn nichts Brauchbares drin ist.
 * { tz, hours: { time, lo, mid, hi, mean }, days: [{ t, runs, models, tmax:[u,m,o], tmin:[u,m,o], p,
 *   wetSpan:[u,o]|null, wetMid, segs:[{ p, mid }] }] }
 *  hours: Temperatur je Stunde (Spanne, Median), mean: mittlerer Niederschlag aller Läufe (Verteilung über den Tag),
 *         p: Anteil der Läufe ab ENSEMBLE.hourMm in der Stunde (Regenrisiko heute und morgen, js/hires.js)
 *  days:  t Mitternacht (Ortszeit) wie daily.time der Vorhersage; p Anteil der Läufe ab wetMm am Tag; wetSpan,
 *         wetMid Menge der nassen Läufe; segs je Tagesabschnitt Anteil nasser Läufe und Median ihrer Menge
 */
export function reduceEnsemble(raw) {
  const h = raw?.hourly, t = h?.time;
  if (!Array.isArray(t) || !t.length || t.length > LIMITS.hours || !t.every(Number.isFinite)) return null;
  const tz = typeof raw.timezone === 'string' && raw.timezone.length <= LIMITS.tz && isZone(raw.timezone) ? raw.timezone : 'UTC';
  const fams = families(h);
  if (!fams.length) return null;

  const hours = { time: t, lo: [], mid: [], hi: [], mean: [], p: [] };
  t.forEach((_, i) => {
    const w = weighted(fams, (run) => run.temp[i] != null);
    const [lo, mid, hi] = trio(w.map(([run, wt]) => [run.temp[i], wt]));
    hours.lo.push(lo); hours.mid.push(mid); hours.hi.push(hi);
    const wp = weighted(fams, (run) => run.precip[i] != null);
    hours.mean.push(wp.length ? r2(wp.reduce((s, [run, wt]) => s + run.precip[i] * wt, 0)) : null);
    hours.p.push(wp.length ? r2(wp.reduce((s, [run, wt]) => s + (run.precip[i] >= ENSEMBLE.hourMm ? wt : 0), 0)) : null);
  });

  // Tage nach Ortszeit; nur ganze Tage (ab Mitternacht, alle Stunden mit Werten)
  const byDay = new Map();
  t.forEach((ts, i) => { const k = dayKey(ts, tz); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(i); });
  const days = [];
  for (const idx of byDay.values()) {
    if (localParts(t[idx[0]], tz).h !== 0 || idx.length < LIMITS.dayHours) continue;
    const full = (run) => idx.every((i) => run.temp[i] != null && run.precip[i] != null);
    const w = weighted(fams, full);
    if (!w.length) continue;
    const segIdx = SEGMENTS.map((s) => idx.filter((i) => { const hh = localParts(t[i], tz).h; return hh >= s.from && hh < s.to; }));
    const per = w.map(([run, wt, f]) => ({
      wt, f,
      tmax: Math.max(...idx.map((i) => run.temp[i])), tmin: Math.min(...idx.map((i) => run.temp[i])),
      sum: idx.reduce((s, i) => s + run.precip[i], 0),
      segs: segIdx.map((si) => si.reduce((s, i) => s + run.precip[i], 0)),
    }));
    const wet = per.filter((x) => x.sum >= ENSEMBLE.wetMm);
    const wetSum = wet.map((x) => [x.sum, x.wt]);
    days.push({
      t: t[idx[0]], runs: per.length, models: new Set(per.map((x) => x.f)).size,
      tmax: trio(per.map((x) => [x.tmax, x.wt])), tmin: trio(per.map((x) => [x.tmin, x.wt])),
      p: r2(wet.reduce((s, x) => s + x.wt, 0)),
      wetSpan: wet.length ? [r2(wQuantile(wetSum, BAND_LO)), r2(wQuantile(wetSum, BAND_HI))] : null,
      wetMid: wet.length ? r2(wQuantile(wetSum, MEDIAN)) : null,
      segs: segIdx.map((_, k) => {
        const ws = per.filter((x) => x.segs[k] >= ENSEMBLE.wetMm);
        return { p: r2(ws.reduce((s, x) => s + x.wt, 0)), mid: ws.length ? r2(wQuantile(ws.map((x) => [x.segs[k], x.wt]), MEDIAN)) : null };
      }),
    });
  }
  return days.length ? { tz, hours, days } : null;
}

/** Gespeicherte Kennzahlen grob prüfen (Form wie reduceEnsemble) */
export function validEnsemble(e) {
  const ok = (a) => Array.isArray(a) && a.length === e.hours.time.length;
  return !!e && Array.isArray(e.days) && e.days.length > 0 && e.days.length <= LIMITS.days
    && Array.isArray(e.hours?.time) && e.hours.time.length <= LIMITS.hours && ['lo', 'mid', 'hi', 'mean'].every((k) => ok(e.hours[k]))
    && e.days.every((d) => Number.isFinite(d.t) && Array.isArray(d.tmax) && Array.isArray(d.tmin) && Array.isArray(d.segs) && d.segs.length === SEGMENTS.length);
}

/**
 * Kennzahlen -> Form des Modellvergleichs (js/spread.js: computeSpread), damit Spannen, Diagrammband, Median ab
 * MEDIAN_FROM_DAY und die Einstufung denselben Weg nehmen. Zusätzlich je Tag ens (Kennzahlen des Tages).
 */
export function ensembleSpread(e) {
  const daily = new Map(), hourly = new Map(), hourlyMid = new Map();
  e.hours.time.forEach((t, i) => {
    const { lo, mid, hi } = { lo: e.hours.lo[i], mid: e.hours.mid[i], hi: e.hours.hi[i] };
    if (lo == null || mid == null || hi == null) return;
    hourly.set(t, [lo, hi]);
    hourlyMid.set(t, mid);
  });
  for (const d of e.days) {
    const tmax = [d.tmax[0], d.tmax[2]], tmin = [d.tmin[0], d.tmin[2]];
    daily.set(d.t, { tmax, tmin, mid: { tmax: d.tmax[1], tmin: d.tmin[1] }, nT: d.models, n: d.models,
      wetMm: d.wetSpan, ens: d, level: levelFor(tmax, tmin, d.p) });
  }
  return { daily, hourly, hourlyMid, ens: e };
}

/**
 * Niederschlag der Vorschau ab MEDIAN_FROM_DAY aus dem Ensemble (shown: Daten mit Median-Temperatur, base: dieselben
 * vor dem Abgleich). Je Tagesabschnitt:
 *  - nass, wenn mindestens ENSEMBLE.minShare der Läufe dort ab wetMm bringen; Menge = Median dieser Läufe, über die
 *    Stunden verteilt wie der mittlere Niederschlag aller Läufe. Erreicht nur der ganze Tag den Anteil (die Läufe sind
 *    beim Zeitpunkt uneins), bekommt der wahrscheinlichste Abschnitt Anteil und Menge des Tages – so zeigt das
 *    Tagessymbol Niederschlag genau dann, wenn der Tag ihn erwartet, und jedes Regensymbol steht bei mindestens minShare.
 *  - sonst trocken (Symbol nach Bewölkung).
 *  - Risiko je Stunde = Anteil im Abschnitt, Risiko des Tages = Anteil am Tag.
 * Regen oder Schnee: wie das Modell es sagt, verschoben um die neue Temperatur (wie blendForecast). Gibt eine Kopie
 * zurück; Tage ohne Ensemble bleiben, wie sie sind.
 */
export function ensemblePrecip(shown, sp, base) {
  if (!ENSEMBLE.on || !sp?.ens) return shown;
  const h = shown.hourly, b = base.hourly;
  const mean = new Map(sp.ens.hours.time.map((t, i) => [t, sp.ens.hours.mean[i]]));
  const hourly = { ...h, precip: [...h.precip], snow: [...h.snow], code: [...h.code], pop: [...h.pop] };
  const done = new Set(), dayP = new Map();
  // Schneeanteil: wie das Modell (bzw. nach Temperatur, wenn es dort nichts rechnet), verschoben um die neue Temperatur
  const shareAt = (j) => {
    const s0 = b.precip[j] >= MIN_PRECIP && b.snow[j] != null ? snowShare(b.precip[j], b.snow[j]) : tempSnow(b.temp[j] ?? h.temp[j]);
    const shift = h.temp[j] != null && b.temp[j] != null ? tempSnow(h.temp[j]) - tempSnow(b.temp[j]) : 0;
    return Math.min(1, Math.max(0, s0 + shift));
  };
  const codeAt = (j, mm, share) => {
    const c = h.code[j];
    if (!(mm >= MIN_PRECIP)) return isPrecipCode(c) ? cloudCode(h.cloud[j]) : c;
    const snowy = snowMostly(share);
    if (isThunder(c)) return c;
    if (WET_CODES.has(c)) return precipType(withRate(c, mm, snowy), snowy);
    return codeForRate(mm, snowy);
  };
  dayHours(shown).forEach((day, i) => {
    if (i < MEDIAN_FROM_DAY || day.hours.length < LIMITS.dayHours) return;
    const e = sp.daily.get(shown.daily.time[i])?.ens;
    if (!e) return;
    const segs = SEGMENTS.map((s) => day.hours.filter((x) => x.h >= s.from && x.h < s.to).map((x) => x.i));
    // je Abschnitt: [Anteil, Menge]; trocken ohne Menge
    const seg = e.segs.map((s) => (s.p >= ENSEMBLE.minShare ? [s.p, s.mid] : [s.p, 0]));
    if (e.p >= ENSEMBLE.minShare && !seg.some(([, mm]) => mm)) {
      // nur der ganze Tag erreicht den Anteil (Zeitpunkt unsicher): Niederschlag des Tages im wahrscheinlichsten Abschnitt
      const best = e.segs.reduce((k, s, j) => (s.p > e.segs[k].p ? j : k), 0);
      seg[best] = [e.p, e.wetMid];
    }
    segs.forEach((idx, k) => {
      if (!idx.length) return;
      const [p, mid] = seg[k];
      const amount = mid === 0 ? 0 : mid ?? e.wetMid ?? ENSEMBLE.wetMm;
      const w = idx.map((j) => mean.get(h.time[j]) || 0), tot = w.reduce((s, v) => s + v, 0);
      idx.forEach((j, q) => {
        const mm = amount ? r2(amount * (tot > 0 ? w[q] / tot : 1 / idx.length)) : 0;
        const share = mm >= MIN_PRECIP ? shareAt(j) : 0;
        hourly.precip[j] = mm;
        hourly.snow[j] = share * mm * SNOW_CM_PER_MM;
        hourly.code[j] = codeAt(j, mm, share);
        hourly.pop[j] = Math.round(p * 100);
      });
    });
    done.add(i);
    dayP.set(i, Math.round(e.p * 100));
  });
  if (!done.size) return shown;
  const out = { ...shown, hourly };
  const daily = dailyFromHours(out, done, ['precip', 'snow', 'precipHours']);
  daily.code = [...daily.code];
  daily.popMax = [...daily.popMax];
  out.daily = daily;
  for (const i of done) {
    daily.code[i] = dayCode(out, i) ?? daily.code[i];
    daily.popMax[i] = dayP.get(i);
  }
  return out;
}
