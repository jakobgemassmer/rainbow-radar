// Luftqualität und Pollen (Open-Meteo Air Quality API, Modell CAMS; Pollen nur für Europa).
//
// Luftqualität: Europäischer Luftqualitätsindex (EAQI) der Europäischen Umweltagentur, aktueller Wert.
// Pollen: Tagesmittel von heute je Art, in vier Stufen (keine, gering, mittel, stark). Die Grenzen
// folgen den Belastungsklassen von MeteoSchweiz (Tagesmittel, Pollen/m³), deren Stufen „stark“ und
// „sehr stark“ hier zusammengefasst sind. Für die Olive hat MeteoSchweiz keine Klassen; sie wird wie
// Birke und Erle eingestuft (andere Anbieter fassen diese drei ebenfalls zusammen).
import { cachedRaw } from './api.js';
import { cacheGet, placeKey } from './state.js';
import { dayKey, MIN_MS, isZone, DAY_S } from './time.js';
import { AQI_LEVELS, AQI_MAIN, POLLEN_LEVELS_AT as LV, POLLEN_AREA } from './config/thresholds.js';
import { AIR_URL, SHORT_DAYS } from './config/sources.js';
import { TTL_MIN } from './config/timing.js';
import { coord, finite as num } from './util.js';
import { mean } from './stats.js';
import { DEFAULT_SETTINGS, POLLEN_MAX } from './config/display.js';

/** Pollenarten in der Reihenfolge der Auswahl; lv = Untergrenzen für gering, mittel, stark (js/config/thresholds.js) */
export const POLLEN = [
  { id: 'grass', name: 'Gräser', v: 'grass_pollen', lv: LV.grass },
  { id: 'birch', name: 'Birke', v: 'birch_pollen', lv: LV.birch },
  { id: 'alder', name: 'Erle', v: 'alder_pollen', lv: LV.alder },
  { id: 'mugwort', name: 'Beifuß', v: 'mugwort_pollen', lv: LV.mugwort },
  { id: 'ragweed', name: 'Ambrosia', v: 'ragweed_pollen', lv: LV.ragweed },
  { id: 'olive', name: 'Olive', v: 'olive_pollen', lv: LV.olive },
];
export const POLLEN_LEVELS = ['keine', 'gering', 'mittel', 'stark'];

/** Teilindizes: [Feld, Name in der Kachel] – lange Namen gleich als Kürzel, damit die Fußzeile passt */
const AQI_PARTS = [
  ['european_aqi_pm2_5', 'Feinstaub'], ['european_aqi_pm10', 'Feinstaub'],
  ['european_aqi_ozone', 'Ozon'], ['european_aqi_nitrogen_dioxide', 'NO₂'],
];

export const AQI_FIELDS = ['european_aqi', ...AQI_PARTS.map(([v]) => v)];

export function airUrl(lat, lon) {
  const q = new URLSearchParams({
    latitude: coord(lat), longitude: coord(lon), timezone: 'auto', timeformat: 'unixtime', forecast_days: String(SHORT_DAYS),
    current: AQI_FIELDS.join(','),
    hourly: ['european_aqi', ...POLLEN.map((p) => p.v)].join(','),
  });
  return `${AIR_URL}?${q}`;
}

const AIR_TTL = TTL_MIN.air * MIN_MS;
/** Rohdaten; Fehler -> null (die Kacheln sind optional) */
export const getAirRaw = (place, { force = false, signal } = {}) => cachedRaw('aq:' + placeKey(place), airUrl(place.lat, place.lon),
  { ttl: AIR_TTL, valid: (raw) => !!raw && typeof raw === 'object' && !!(raw.current || raw.hourly), force, signal });

/** Gespeicherte Rohdaten sofort (ohne Netz, höchstens TTL_MIN.airShow alt), oder null */
export function peekAir(place) {
  const c = cacheGet('aq:' + placeKey(place));
  return c && Date.now() - c.fetchedAt < TTL_MIN.airShow * MIN_MS ? c.raw : null;
}


/** Gebiet des europäischen Pollenmodells (CAMS Europa, etwa 30–72° N, 25° W–45° O) */
export const inPollenDomain = (lat, lon) => num(lat) != null && num(lon) != null
  && lat >= POLLEN_AREA.lat[0] && lat <= POLLEN_AREA.lat[1] && lon >= POLLEN_AREA.lon[0] && lon <= POLLEN_AREA.lon[1];

/** Stufe 0…3 für einen Tagesmittelwert */
export const pollenLevel = (p, v) => (v == null ? null : p.lv.filter((x) => v >= x).length);

/**
 * Aufbereitung für die Kacheln.
 * @returns { aqi: { value, label, main, hours: Map(Zeit → Index) } | null, pollen, pollenTomorrow: { [id]: { value, level } } | null }
 *          Pollen: Tagesmittel heute bzw. morgen (Ortszeit); null außerhalb Europas
 */
export function computeAir(raw, now = Date.now() / 1000) {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw.current || {};
  let aqi = null;
  const v = num(c.european_aqi);
  if (v != null) {
    const label = AQI_LEVELS.filter(([x]) => v >= x).at(-1)[1];
    let main = null, best = -1;
    for (const [k, name] of AQI_PARTS) { const x = num(c[k]); if (x != null && x > best) { best = x; main = name; } }
    aqi = { value: Math.round(v), label, main: v >= AQI_MAIN ? main : null, hours: new Map((raw.hourly?.time || []).map((t, i) => [t, num(raw.hourly.european_aqi?.[i])])) };
  }
  // heutiger Tag in Ortszeit, dazu morgen (die Kachel schaltet abends wie die Sonnenkachel um). Tage nach der
  // Zeitzone, nicht nach dem festen Versatz des Abrufs: der stimmt am Tag der Zeitumstellung nur bis 2/3 Uhr
  const dayOf = dayFn(raw);
  const keys = Array.isArray(raw.hourly?.time) ? raw.hourly.time.map((t) => (Number.isFinite(t) ? dayOf(t) : null)) : [];
  const today = dayOf(now), tomorrow = keys.find((k) => k > today);
  const pollen = dayPollen(raw, keys, today), pollenTomorrow = dayPollen(raw, keys, tomorrow);
  return { aqi, pollen, pollenTomorrow };
}

/** Tag eines Zeitpunkts in Ortszeit (vergleichbar): nach Zeitzone, ohne gültige Zone nach dem Versatz */
function dayFn(raw) {
  const tz = raw.timezone;
  if (isZone(tz)) return (t) => dayKey(t, tz);
  const off = num(raw.utc_offset_seconds) || 0;
  return (t) => Math.floor((t + off) / DAY_S);
}

/** Tagesmittel je Art für den Tag key (Ortszeit); in Europa ohne Werte (außerhalb der Saison) Stufe 0 */
function dayPollen(raw, keys, key) {
  const h = raw.hourly;
  let pollen = null;
  if (Array.isArray(h?.time) && key != null) {
    for (const p of POLLEN) {
      const vals = (Array.isArray(h[p.v]) ? h[p.v] : []).map(num).filter((x, i) => x != null && keys[i] === key);
      if (!vals.length) continue;
      const avg = mean(vals);
      (pollen ||= {})[p.id] = { value: avg, level: pollenLevel(p, avg) };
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
  const ids = Array.isArray(setting) ? setting : DEFAULT_SETTINGS.pollen;
  return POLLEN.filter((p) => ids.includes(p.id)).slice(0, POLLEN_MAX);
}
