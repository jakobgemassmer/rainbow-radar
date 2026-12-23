// Heute und morgen: Mini-Ensemble aus fein aufgelösten Einzelmodellen (1–2,5 km, HIRES_MODELS) zusammen mit den
// Läufen des Ensembles. Die fein aufgelösten Modelle rechnen Schauer und Gewitter direkt (ohne Faustformel für
// Konvektion), das Ensemble zeigt, wie sicher die Lage ist – beides zusammen ergibt Risiko und Menge (js/rain.js).
// Gewitter: Blitzpotenzial (ICON-D2) und Labilität der Luft (CAPE) der Feinmodelle.
// Abgefragt werden nur die Modelle, deren Gebiet den Ort enthält (jedes Modell kostet Kontingent).
// Schalter, Gewichte und Schwellen: js/config/thresholds.js (HIRES).
import { cachedRaw, peekReduced } from './api.js';
import { placeKey } from './state.js';
import { HIRES } from './config/thresholds.js';
import { FORECAST_URL, HIRES_MODELS } from './config/sources.js';
import { TTL_MIN } from './config/timing.js';
import { MIN_MS, HOUR_S, isZone } from './time.js';
import { coord, finite as num } from './util.js';
import { median } from './spread.js';
import { reduceRuns, fromHourStart, validTimes, r2 } from './runs.js';

const VARS = ['precipitation', 'cape', 'lightning_potential'];
const TTL = TTL_MIN.hires * MIN_MS;

/** Modelle, deren Gebiet [Süd, West, Nord, Ost] den Ort enthält */
export function hiresModels(lat, lon) {
  return Object.entries(HIRES_MODELS).filter(([, [s, w, n, e]]) => lat >= s && lat <= n && lon >= w && lon <= e).map(([id]) => id);
}

export function hiresUrl(lat, lon, models) {
  const p = new URLSearchParams({
    latitude: coord(lat), longitude: coord(lon), hourly: VARS.join(','), models: models.join(','),
    timezone: 'auto', timeformat: 'unixtime', forecast_days: String(HIRES.days),
  });
  return `${FORECAST_URL}?${p}`;
}

/**
 * Antwort -> Kennzahlen (js/runs.js: reduceRuns, jedes Modell ein Dienst mit einem Lauf), je Stunde ab Stundenbeginn:
 * { time, n, p, mean, heavy, cape, lpi, days } – cape Median der Modelle, lpi höchstes Blitzpotenzial (nur ICON-D2 rechnet
 * es). null ohne brauchbare Werte. Mit nur einem Modell nennt Open-Meteo die Werte ohne Modellnamen.
 */
export function reduceHires(raw, models) {
  const h = raw?.hourly, t = h?.time;
  if (!validTimes(t)) return null;
  const col = (v, id) => {
    const a = h[models.length === 1 ? v : `${v}_${id}`];
    return Array.isArray(a) && a.length === t.length ? a.map(num) : null;
  };
  // Augenblickswerte (CAPE, Blitz): der größere vom Anfang und Ende der Stunde
  const span = (a, i) => { const x = [a[i], t[i + 1] - t[i] === HOUR_S ? a[i + 1] : null].filter((v) => v != null); return x.length ? Math.max(...x) : null; };
  const per = models.map((id) => ({ precip: col('precipitation', id), cape: col('cape', id), lpi: col('lightning_potential', id) }))
    .filter((m) => m.precip?.some((v) => v != null));
  if (!per.length) return null;
  const { hours, days } = reduceRuns(per.map((m) => ({ runs: [{ precip: fromHourStart(m.precip, t) }] })), t, isZone(raw.timezone) ? raw.timezone : 'UTC', { hourMm: HIRES.wetMm });
  const at = (key, i) => per.map((m) => (m[key] ? span(m[key], i) : null)).filter((v) => v != null);
  return {
    time: t, ...hours, days,
    cape: t.map((_, i) => r2(median(at('cape', i)))),
    lpi: t.map((_, i) => { const l = at('lpi', i); return l.length ? r2(Math.max(...l)) : null; }),
  };
}

/** Gespeicherte Kennzahlen grob prüfen */
export function validHires(x) {
  const ok = (a) => Array.isArray(a) && a.length === x.time.length;
  return !!x && validTimes(x.time) && ['n', 'p', 'mean', 'heavy', 'cape', 'lpi'].every((k) => ok(x[k])) && Array.isArray(x.days);
}

/** Kennzahlen der Feinmodelle für den Ort; außerhalb ihrer Gebiete, ausgeschaltet oder bei Fehlern null */
export function getHires(place, { force = false, signal } = {}) {
  const models = hiresModels(place.lat, place.lon);
  if (!HIRES.on || !models.length) return Promise.resolve(null);
  return cachedRaw('hr:' + placeKey(place), hiresUrl(place.lat, place.lon, models),
    { ttl: TTL, valid: validHires, reduce: (raw) => reduceHires(raw, models), sameUrl: true, force, signal });
}

/** Gespeicherte Kennzahlen am Ort ohne Abruf (für die Favoritenliste); sonst null */
export function peekHires(place) {
  const models = hiresModels(place.lat, place.lon);
  return HIRES.on && models.length ? peekReduced('hr:' + placeKey(place), hiresUrl(place.lat, place.lon, models)) : null;
}

/** Gewitterstufe einer Stunde: 0 keine, 1 möglich, 2 wahrscheinlich (nach Blitzpotenzial oder CAPE) */
export function stormLevel(cape, lpi) {
  const lv = (v, [a, b]) => (v == null ? 0 : v >= b ? 2 : v >= a ? 1 : 0);
  return Math.max(lv(lpi, HIRES.lpi), lv(cape, HIRES.cape));
}

/** Ensemble und Feinmodelle gemischt (Anteile 0…1 oder Mengen; n: Zahl der Feinmodelle, sie zählen ab HIRES.minModels);
 *  fehlt eines, gilt das andere; null ohne beides */
export function mixShare(ens, hi, n) {
  const fine = hi != null && n >= HIRES.minModels ? hi : null;
  if (ens == null) return fine;
  return fine == null ? ens : (1 - HIRES.weight) * ens + HIRES.weight * fine;
}
