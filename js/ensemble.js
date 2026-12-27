// Ensemble-Vorhersage (Open-Meteo Ensemble-API): Jedes Modell rechnet viele Läufe mit leicht veränderten
// Startwerten (ENSEMBLE_MODELS, zusammen rund 160). Daraus ergibt sich, wie wahrscheinlich Niederschlag ist und
// wie weit die Temperatur schwanken kann – statt eines einzelnen Modells mit Ja/Nein.
//
// Ablauf: reduceEnsemble verdichtet die Antwort (rund 0,5 MB) gleich nach dem Abruf zu Kennzahlen je Stunde,
// Tag und Tagesabschnitt (js/runs.js; wenige KB, so wird sie gespeichert). ensembleSpread macht daraus Spannen, Median
// und Einstufung. Den Regen daraus mischt js/rain.js.
import { ENSEMBLE_MODELS, LIMITS } from './config/sources.js';
import { ENSEMBLE, SPREAD_LEVEL } from './config/thresholds.js';
import { SEGMENTS } from './days.js';
import { isZone } from './time.js';
import { coord, finite as num } from './util.js';
import { reduceRuns, fromHourStart, validTimes, wQuantile } from './runs.js';

export { wQuantile }; // gelesen vom Repo „Rainbow Radar Messung“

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

/** Läufe aus der Antwort, je Dienst: [{ runs: [{ temp, precip }] }] */
function families(h) {
  const n = h.time.length, out = [];
  for (const [id, count] of Object.entries(ENSEMBLE_MODELS)) {
    const runs = [];
    for (let k = 0; k < count; k++) {
      const sfx = `${k ? `_member${String(k).padStart(2, '0')}` : ''}_${id}`;
      const temp = h[`temperature_2m${sfx}`], pr = h[`precipitation${sfx}`];
      if (!Array.isArray(temp) || !Array.isArray(pr) || temp.length !== n || pr.length !== n) continue;
      runs.push({ temp: temp.map(num), precip: fromHourStart(pr, h.time) });
    }
    if (runs.length) out.push({ runs });
  }
  return out;
}

/** Je Dienst seine Läufe -> Kennzahlen { tz, hours, days } (js/runs.js: reduceRuns); null, wenn nichts Brauchbares drin ist */
export function reduceFamilies(fams, raw) {
  const time = raw?.hourly?.time;
  const tz = typeof raw?.timezone === 'string' && raw.timezone.length <= LIMITS.tz && isZone(raw.timezone) ? raw.timezone : 'UTC';
  if (!fams.length) return null;
  const { hours, days } = reduceRuns(fams, time, tz, { fadeH: ENSEMBLE.fadeH });
  return days.length ? { tz, hours: { time, ...hours }, days } : null;
}

/** Antwort der Ensemble-API -> Kennzahlen (so gespeichert) */
export const reduceEnsemble = (raw) => (validTimes(raw?.hourly?.time) ? reduceFamilies(families(raw.hourly), raw) : null);

/** Gespeicherte Kennzahlen grob prüfen (Form wie reduceEnsemble) */
export function validEnsemble(e) {
  const ok = (a) => Array.isArray(a) && a.length === e.hours.time.length;
  return !!e && Array.isArray(e.days) && e.days.length > 0 && e.days.length <= LIMITS.days
    && validTimes(e.hours?.time) && ['lo', 'mid', 'hi', 'mean', 'p', 'heavy'].every((k) => ok(e.hours[k]))
    && e.days.every((d) => Number.isFinite(d.t) && Array.isArray(d.segs) && d.segs.length === SEGMENTS.length);
}

/** Einstufung eines Tages nach Temperaturspanne und Regenrisiko (0…1): 'hi' sicher, 'mid' recht sicher, 'lo' unsicher;
 *  enough: genug Modelle, um beim Regen strittig zu sein. Die Regenmenge kommt in js/spread.js dazu (daySpreads) */
export function levelFor(tmaxR, tminR, share, enough = true) {
  const spreadT = Math.max(tmaxR[1] - tmaxR[0], tminR[1] - tminR[0]);
  const { unsure, unsureRain, sure, rainSplit: [lo, hi] } = SPREAD_LEVEL;
  const rainSplit = enough && share > lo && share < hi;
  if (spreadT >= unsure || (spreadT >= unsureRain && rainSplit)) return 'lo';
  if (spreadT <= sure && !rainSplit) return 'hi';
  return 'mid';
}

/**
 * Kennzahlen -> { daily: Map(Tageszeit -> { tmax: [u, o], tmin: [u, o], mid: { tmax, tmin }, level, ens }),
 *   hourly: Map(Zeit -> [u, o]), hourlyMid: Map(Zeit -> Median), ens }; ens: die Kennzahlen selbst (Regen: js/rain.js).
 * Gleich für das Ensemble und die einzelnen Modelle, die es ersetzen (js/spread.js: computeSpread).
 */
export function ensembleSpread(e) {
  if (!spreads.has(e)) spreads.set(e, spreadFrom(e));
  return spreads.get(e);
}
const spreads = new WeakMap(); // einmal je Abruf: Favoriten und Radarkarte fragen bei jedem Zeichnen
function spreadFrom(e) {
  const daily = new Map(), hourly = new Map(), hourlyMid = new Map();
  e.hours.time.forEach((t, i) => {
    const lo = e.hours.lo[i], mid = e.hours.mid[i], hi = e.hours.hi[i];
    if (lo == null || mid == null || hi == null) return;
    hourly.set(t, [lo, hi]);
    hourlyMid.set(t, mid);
  });
  for (const d of e.days) {
    if (!d.tmax || !d.tmin) continue;
    const tmax = [d.tmax[0], d.tmax[2]], tmin = [d.tmin[0], d.tmin[2]];
    daily.set(d.t, { tmax, tmin, mid: { tmax: d.tmax[1], tmin: d.tmin[1] }, ens: d,
      level: levelFor(tmax, tmin, d.p, d.models >= SPREAD_LEVEL.rainModels) });
  }
  return { daily, hourly, hourlyMid, ens: e };
}
