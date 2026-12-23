// Messwerte der nächsten DWD-Station für die vergangenen Stunden von heute (nur Deutschland), über Bright Sky: Sonnenschein,
// Bewölkung und Niederschlag aus einer Antwort. withPast setzt sie statt der Vorhersage ein – einmal, vor allen anderen
// Schritten (js/view-data.js), so passen Sonnenkachel, Tagesmenge und Symbol von heute zueinander.
import { fetchJSON } from './api.js';
import { staticPast } from './daten.js';
import { inGermany } from './math.js';
import { SUN_STATION_KM, STATION, MIN_PRECIP } from './config/thresholds.js';
import { BRIGHTSKY_URL, KEY_DECIMALS } from './config/sources.js';
import { TTL_MIN, TIMEOUT_MS } from './config/timing.js';
import { HOUR_S } from './time.js';
import { dayHours } from './days.js';
import { coord, coordKey } from './util.js';
import { placeCache } from './place-cache.js';

const MAX_DIST = SUN_STATION_KM * 1000; // m: weiter entfernte Stationen sagen über den Ort zu wenig aus

export function sunObsUrl(lat, lon, from, to) {
  const p = new URLSearchParams({
    lat: coord(lat), lon: coord(lon),
    date: new Date(from * 1000).toISOString(), last_date: new Date(to * 1000).toISOString(),
    max_dist: String(MAX_DIST),
  });
  return `${BRIGHTSKY_URL}?${p}`;
}

/**
 * Messwerte aus der Bright-Sky-Antwort: nur, was von einer Station stammt (nicht aus der DWD-Vorhersage) und nah genug ist –
 * Sonne und Wolken bis SUN_STATION_KM, Regen bis STATION.maxKm (Schauer fallen örtlich).
 * @returns { hours: [{ t, sec, cloud, mm }] } oder null – t = Zeitpunkt der Messung (Unixzeit); sec Sekunden Sonne und mm
 *  Niederschlag der Stunde davor, cloud Bewölkung (%) zum Zeitpunkt; null: nicht gemessen
 */
export function parseSunObs(j) {
  const sources = new Map((Array.isArray(j?.sources) ? j.sources : []).map((s) => [s.id, s]));
  const hours = [];
  for (const w of Array.isArray(j?.weather) ? j.weather : []) {
    const read = (key, max, dist) => {
      const src = sources.get(w?.fallback_source_ids?.[key] ?? w?.source_id), v = w?.[key];
      return src && src.observation_type !== 'forecast' && src.distance <= dist && Number.isFinite(v) && v >= 0 && v <= max ? v : null;
    };
    const min = read('sunshine', 60, MAX_DIST), cloud = read('cloud_cover', 100, MAX_DIST), mm = read('precipitation', Infinity, STATION.maxKm * 1000);
    const t = Date.parse(w?.timestamp) / 1000;
    if (Number.isFinite(t) && [min, cloud, mm].some((v) => v != null)) hours.push({ t, sec: min == null ? null : min * 60, cloud, mm });
  }
  return hours.length ? { hours } : null;
}

/**
 * Vergangene Stunden von heute mit den Messwerten: Risiko 100 oder 0 %, gemessene Menge, Sonne (auch in der Summe des Tages)
 * und Bewölkung. Durch dünne hohe Wolken scheint die Sonne: Die Bewölkung zählt höchstens so viel, wie ihr zur vollen
 * Sonnenstunde fehlt. rainSeen, skySeen: gemessene Stunden, die folgenden Schritte lassen sie, wie sie sind.
 */
export function withPast(d, obs) {
  if (!obs) return d;
  const h = d.hourly, at = new Map(obs.hours.map((x) => [x.t, x]));
  const out = { ...h, pop: [...h.pop], precip: [...h.precip], cloud: [...h.cloud], sunshine: [...(h.sunshine ?? [])], rainSeen: [], skySeen: [] };
  const daily = { ...d.daily, sunshine: [...(d.daily.sunshine ?? [])] };
  dayHours(d).forEach(({ hours }, i) => {
    for (const { i: k } of hours) {
      const start = at.get(h.time[k]), end = at.get(h.time[k] + HOUR_S); // Zeitpunkt und Summe der Stunde ab k
      if (k >= d.hourIndex) return;
      if (end?.mm != null) { out.precip[k] = end.mm; out.pop[k] = end.mm >= MIN_PRECIP ? 100 : 0; out.rainSeen[k] = true; }
      if (end?.sec == null) continue;
      if (h.sunshine?.[k + 1] != null) { // Sonnenschein steht am Ende der Stunde
        out.sunshine[k + 1] = end.sec;
        if (daily.sunshine[i] != null) daily.sunshine[i] = Math.max(0, daily.sunshine[i] + end.sec - h.sunshine[k + 1]);
      }
      if (start?.cloud != null) { out.cloud[k] = Math.min(start.cloud, 100 - Math.round((100 * end.sec) / HOUR_S)); out.skySeen[k] = true; }
    }
  });
  return { ...d, hourly: out, daily };
}

// antwortet Bright Sky nicht: dieselben Messwerte aus dem Zweig „data“
const cache = placeCache('sunObs', (lat, lon, from, now) => fetchJSON(sunObsUrl(lat, lon, from, now), { timeout: TIMEOUT_MS.sunObs })
  .then(parseSunObs, () => staticPast(lat, lon, from)), TTL_MIN.sunObs);
const keyOf = (lat, lon, from) => `${coordKey(lat, lon, KEY_DECIMALS.place)},${from}`;

/** Messwerte von `from` bis jetzt; außerhalb Deutschlands oder bei Fehlern null */
export async function fetchSunObs(lat, lon, from, { force = false } = {}) {
  if (!inGermany(lat, lon)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (from >= now) return null;
  return cache.get(keyOf(lat, lon, from), { force }, lat, lon, from, now).catch(() => null);
}

/** Zuletzt geholte Messwerte ohne Abruf (Start, offline); sonst null */
export const peekSunObs = (lat, lon, from) => cache.peek(keyOf(lat, lon, from));
