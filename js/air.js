// Luftqualität und Pollen (Open-Meteo Air Quality API, Modell CAMS; Pollen nur für Europa).
//
// Luftqualität: Europäischer Luftqualitätsindex (EAQI) der Europäischen Umweltagentur, aktueller Wert.
// Pollen: Tagesmittel von heute je Art, in vier Stufen (keine, gering, mittel, stark). Die Grenzen
// folgen den Belastungsklassen von MeteoSchweiz (Tagesmittel, Pollen/m³), deren Stufen „stark“ und
// „sehr stark“ hier zusammengefasst sind. Für die Olive hat MeteoSchweiz keine Klassen; sie wird wie
// Birke und Erle eingestuft (andere Anbieter fassen diese drei ebenfalls zusammen).
import { fetchJSON } from './api.js';
import { cacheGet, cachePut, placeKey } from './state.js';
import { dayKey } from './time.js';

const AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';

/** Pollenarten in der Reihenfolge der Auswahl; lv = Untergrenzen für gering, mittel, stark */
export const POLLEN = [
  { id: 'grass', name: 'Gräser', v: 'grass_pollen', lv: [1, 20, 50] },
  { id: 'birch', name: 'Birke', v: 'birch_pollen', lv: [1, 11, 70] },
  { id: 'alder', name: 'Erle', v: 'alder_pollen', lv: [1, 11, 70] },
  { id: 'mugwort', name: 'Beifuß', v: 'mugwort_pollen', lv: [1, 6, 15] },
  { id: 'ragweed', name: 'Ambrosia', v: 'ragweed_pollen', lv: [1, 6, 11] },
  { id: 'olive', name: 'Olive', v: 'olive_pollen', lv: [1, 11, 70] },
];
/** Voreinstellung: die häufigsten Auslöser in Deutschland (Gräser, Birke; Erle als häufigster Frühblüher, Hasel liefert das Modell nicht) */
export const POLLEN_DEFAULT = ['grass', 'birch', 'alder'];
export const POLLEN_MAX = 3;
export const POLLEN_LEVELS = ['keine', 'gering', 'mittel', 'stark'];

const AQI_PARTS = [
  ['european_aqi_pm2_5', 'Feinstaub'], ['european_aqi_pm10', 'Feinstaub'],
  ['european_aqi_ozone', 'Ozon'], ['european_aqi_nitrogen_dioxide', 'Stickstoffdioxid'],
];
// EAQI-Stufen der Europäischen Umweltagentur (Untergrenzen)
const AQI_LEVELS = [[0, 'Gut'], [20, 'Ordentlich'], [40, 'Mäßig'], [60, 'Schlecht'], [80, 'Sehr schlecht'], [100, 'Extrem schlecht']];

export const AQI_FIELDS = ['european_aqi', ...AQI_PARTS.map(([v]) => v)];

export function airUrl(lat, lon) {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4), timezone: 'auto', timeformat: 'unixtime', forecast_days: '2',
    current: AQI_FIELDS.join(','),
    hourly: POLLEN.map((p) => p.v).join(','),
  });
  return `${AIR_URL}?${q}`;
}

const AIR_TTL = 60 * 60 * 1000;
/** Rohdaten; Fehler -> null (die Kacheln sind optional) */
export async function getAirRaw(place, { force = false, signal } = {}) {
  const key = 'aq:' + placeKey(place);
  const cached = cacheGet(key);
  if (cached && !force && Date.now() - cached.fetchedAt < AIR_TTL) return cached.raw;
  try {
    const raw = await fetchJSON(airUrl(place.lat, place.lon), { signal });
    if (!raw || typeof raw !== 'object' || (!raw.current && !raw.hourly)) throw new Error('leer');
    cachePut(key, { raw, fetchedAt: Date.now() });
    return raw;
  } catch (err) {
    if (err.kind === 'aborted') throw err;
    return cached ? cached.raw : null;
  }
}

/** Gespeicherte Rohdaten sofort (ohne Netz, höchstens 12 Stunden alt), oder null */
export function peekAir(place) {
  const c = cacheGet('aq:' + placeKey(place));
  return c && Date.now() - c.fetchedAt < 12 * 3600e3 ? c.raw : null;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Gebiet des europäischen Pollenmodells (CAMS Europa, etwa 30–72° N, 25° W–45° O) */
const inPollenDomain = (lat, lon) => num(lat) != null && num(lon) != null && lat >= 30 && lat <= 72 && lon >= -25 && lon <= 45;

/** Stufe 0…3 für einen Tagesmittelwert */
export const pollenLevel = (p, v) => (v == null ? null : p.lv.filter((x) => v >= x).length);

/**
 * Aufbereitung für die Kacheln.
 * @returns { aqi: { value, label, main } | null, pollen, pollenTomorrow: { [id]: { value, level } } | null }
 *          Pollen: Tagesmittel heute bzw. morgen (Ortszeit); null außerhalb Europas
 */
export function computeAir(raw, now = Date.now() / 1000) {
  if (!raw) return null;
  const c = raw.current || {};
  let aqi = null;
  const v = num(c.european_aqi);
  if (v != null) {
    const label = AQI_LEVELS.filter(([x]) => v >= x).at(-1)[1];
    let main = null, best = -1;
    for (const [k, name] of AQI_PARTS) { const x = num(c[k]); if (x != null && x > best) { best = x; main = name; } }
    aqi = { value: Math.round(v), label, main: v >= 20 ? main : null };
  }
  // heutiger Tag in Ortszeit, dazu morgen (die Kachel schaltet abends wie die Sonnenkachel um). Tage nach der
  // Zeitzone, nicht nach dem festen Versatz des Abrufs: der stimmt am Tag der Zeitumstellung nur bis 2/3 Uhr
  const dayOf = dayFn(raw);
  const keys = Array.isArray(raw.hourly?.time) ? raw.hourly.time.map(dayOf) : [];
  const today = dayOf(now), tomorrow = keys.find((k) => k > today);
  const pollen = dayPollen(raw, keys, today), pollenTomorrow = dayPollen(raw, keys, tomorrow);
  return { aqi, pollen, pollenTomorrow };
}

/** Tag eines Zeitpunkts in Ortszeit (vergleichbar): nach Zeitzone, ohne gültige Zone nach dem Versatz */
function dayFn(raw) {
  const tz = raw.timezone;
  try {
    if (typeof tz === 'string' && tz) { new Intl.DateTimeFormat('de', { timeZone: tz }); return (t) => dayKey(t, tz); }
  } catch { /* ungültige Zone */ }
  const off = num(raw.utc_offset_seconds) || 0;
  return (t) => Math.floor((t + off) / 86400);
}

/** Tagesmittel je Art für den Tag key (Ortszeit); in Europa ohne Werte (außerhalb der Saison) Stufe 0 */
function dayPollen(raw, keys, key) {
  const h = raw.hourly;
  let pollen = null;
  if (Array.isArray(h?.time) && key != null) {
    for (const p of POLLEN) {
      const vals = (h[p.v] || []).map(num).filter((x, i) => x != null && keys[i] === key);
      if (!vals.length) continue;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      (pollen ||= {})[p.id] = { value: mean, level: pollenLevel(p, mean) };
    }
  }
  if (inPollenDomain(raw.latitude, raw.longitude)) {
    pollen ||= {};
    for (const p of POLLEN) pollen[p.id] ||= { value: 0, level: 0 };
  }
  return pollen;
}

/** Gültige Auswahl aus den Einstellungen (höchstens POLLEN_MAX, nur bekannte Arten) */
export function pollenSelection(setting) {
  const ids = Array.isArray(setting) ? setting : POLLEN_DEFAULT;
  return POLLEN.filter((p) => ids.includes(p.id)).slice(0, POLLEN_MAX);
}
