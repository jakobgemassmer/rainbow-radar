// Heute und morgen: Mini-Ensemble aus fein aufgelösten Einzelmodellen (1–2,5 km, HIRES_MODELS) zusammen mit den
// Läufen des Ensembles. Die fein aufgelösten Modelle rechnen Schauer und Gewitter direkt (ohne Faustformel für
// Konvektion), das Ensemble zeigt, wie sicher die Lage ist – beides zusammen ergibt das Regenrisiko je Stunde.
// Gewitter: Blitzpotenzial (ICON-D2) und Labilität der Luft (CAPE) der Feinmodelle, wenn zugleich genug Läufe und
// Modelle Niederschlag rechnen; dann zeigt die Stunde (und damit der Tag) das Gewittersymbol.
// Abgefragt werden nur die Modelle, deren Gebiet den Ort enthält (jedes Modell kostet Kontingent).
// Schalter, Gewichte und Schwellen: js/config/thresholds.js (HIRES).
import { cachedRaw } from './api.js';
import { placeKey } from './state.js';
import { HIRES } from './config/thresholds.js';
import { FORECAST_URL, HIRES_MODELS, LIMITS } from './config/sources.js';
import { TTL_MIN } from './config/timing.js';
import { MIN_MS, HOUR_S } from './time.js';
import { coord } from './util.js';
import { median } from './spread.js';
import { WMO, isThunder } from './weathercodes.js';
import { dayHours, dayCode } from './days.js';

const VARS = ['precipitation', 'cape', 'lightning_potential'];
const TTL = TTL_MIN.hires * MIN_MS;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);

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
 * Antwort -> Kennzahlen je Stunde (ab Stundenbeginn wie die Vorhersage, js/api.js: toHourStart):
 * { time, n, p, cape, lpi } – n Modelle mit Niederschlagswert, p Anteil davon ab HIRES.wetMm, cape Median der
 * Modelle, lpi höchstes Blitzpotenzial (nur ICON-D2 rechnet es). null ohne brauchbare Werte.
 * Mit nur einem Modell nennt Open-Meteo die Werte ohne Modellnamen.
 */
export function reduceHires(raw, models) {
  const h = raw?.hourly, t = h?.time;
  if (!Array.isArray(t) || !t.length || t.length > LIMITS.hours || !t.every(Number.isFinite)) return null;
  const n = t.length;
  const col = (v, id) => {
    const a = h[models.length === 1 ? v : `${v}_${id}`];
    return Array.isArray(a) && a.length === n ? a.map(num) : null;
  };
  // Niederschlag gilt für die Stunde davor: auf „Stunde ab Zeitpunkt“ umstellen; Augenblickswerte (CAPE, Blitz):
  // der größere vom Anfang und Ende der Stunde
  const next = (a, i) => (i + 1 < n && t[i + 1] - t[i] === HOUR_S ? a[i + 1] : null);
  const span = (a, i) => { const x = [a[i], next(a, i)].filter((v) => v != null); return x.length ? Math.max(...x) : null; };
  const per = models.map((id) => ({ precip: col('precipitation', id), cape: col('cape', id), lpi: col('lightning_potential', id) }))
    .filter((m) => m.precip?.some((v) => v != null));
  if (!per.length) return null;
  const out = { time: t, n: [], p: [], cape: [], lpi: [] };
  t.forEach((_, i) => {
    const pr = per.map((m) => next(m.precip, i)).filter((v) => v != null);
    out.n.push(pr.length);
    out.p.push(pr.length ? r2(pr.filter((v) => v >= HIRES.wetMm).length / pr.length) : null);
    out.cape.push(r2(median(per.map((m) => (m.cape ? span(m.cape, i) : null)).filter((v) => v != null))));
    const l = per.map((m) => (m.lpi ? span(m.lpi, i) : null)).filter((v) => v != null);
    out.lpi.push(l.length ? r2(Math.max(...l)) : null);
  });
  return out;
}

/** Gespeicherte Kennzahlen grob prüfen */
export function validHires(x) {
  const ok = (a) => Array.isArray(a) && a.length === x.time.length;
  return !!x && Array.isArray(x.time) && x.time.length > 0 && x.time.length <= LIMITS.hours && ['n', 'p', 'cape', 'lpi'].every((k) => ok(x[k]));
}

/** Kennzahlen der Feinmodelle für den Ort; außerhalb ihrer Gebiete, ausgeschaltet oder bei Fehlern null */
export function getHires(place, { force = false, signal } = {}) {
  const models = hiresModels(place.lat, place.lon);
  if (!HIRES.on || !models.length) return Promise.resolve(null);
  return cachedRaw('hr:' + placeKey(place), hiresUrl(place.lat, place.lon, models),
    { ttl: TTL, valid: validHires, reduce: (raw) => reduceHires(raw, models), sameUrl: true, force, signal });
}

/** Gewitterstufe einer Stunde: 0 keine, 1 möglich, 2 wahrscheinlich (nach Blitzpotenzial oder CAPE) */
export function stormLevel(cape, lpi) {
  const lv = (v, [a, b]) => (v == null ? 0 : v >= b ? 2 : v >= a ? 1 : 0);
  return Math.max(lv(lpi, HIRES.lpi), lv(cape, HIRES.cape));
}

/** Regenrisiko 0…1 aus Ensemble-Anteil und Anteil der Feinmodelle (ab HIRES.minModels); null ohne beides */
export function mixShare(ens, hi, n) {
  const fine = hi != null && n >= HIRES.minModels ? hi : null;
  if (ens == null) return fine;
  return fine == null ? ens : (1 - HIRES.weight) * ens + HIRES.weight * fine;
}

/**
 * Heute und morgen (vor Tag HIRES.days): Regenrisiko je Stunde aus Ensemble und Feinmodellen, Gewittersymbol ab
 * HIRES.stormLevel, wenn zugleich mindestens HIRES.stormShare Niederschlag bringen; Tagesrisiko und -symbol folgen.
 * ens: Kennzahlen des Ensembles (js/ensemble.js, hours.p) oder null – ohne Ensemble (noch nicht geladen, nicht
 * erreichbar) mischen die Feinmodelle mit dem Regenrisiko der Vorhersage; on: Schalter (Tests). Gibt eine Kopie
 * zurück (oder d unverändert).
 */
export function withHires(d, hires, ens, on = HIRES.on) {
  if (!on || (!hires && !ens?.hours?.p)) return d;
  const end = d.daily.time[HIRES.days] ?? Infinity, h = d.hourly;
  const at = (src, key) => (src ? new Map(src.time.map((t, i) => [t, src[key]?.[i]])) : new Map());
  const ensP = ens?.hours?.p ? at(ens.hours, 'p') : null, hiP = at(hires, 'p'), hiN = at(hires, 'n'), cape = at(hires, 'cape'), lpi = at(hires, 'lpi');
  const pop = [...h.pop], code = [...h.code];
  let changed = false;
  h.time.forEach((t, k) => {
    if (t >= end) return;
    const base = ensP ? ensP.get(t) ?? null : h.pop[k] == null ? null : h.pop[k] / 100;
    const p = mixShare(base, hiP.get(t) ?? null, hiN.get(t) ?? 0);
    if (p == null) return;
    pop[k] = Math.round(p * 100);
    if (p >= HIRES.stormShare && !isThunder(code[k]) && stormLevel(cape.get(t), lpi.get(t)) >= HIRES.stormLevel) code[k] = WMO.thunder;
    changed = true;
  });
  if (!changed) return d;
  const out = { ...d, hourly: { ...h, pop, code } };
  const daily = { ...d.daily, popMax: [...d.daily.popMax], code: [...d.daily.code] };
  dayHours(out).forEach((day, i) => {
    if (d.daily.time[i] >= end || !day.hours.length) return;
    const ps = day.hours.map((x) => pop[x.i]).filter((v) => v != null);
    if (ps.length) daily.popMax[i] = Math.max(...ps);
    if (day.hours.some((x) => code[x.i] !== h.code[x.i])) daily.code[i] = dayCode(out, i) ?? daily.code[i];
  });
  out.daily = daily;
  return out;
}
