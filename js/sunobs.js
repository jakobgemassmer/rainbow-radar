// Gemessener Sonnenschein der nächsten DWD-Station (nur Deutschland), über Bright Sky.
// Ersetzt in der Sonnenkachel die bereits vergangenen Stunden von heute (Modell → Messung).
import { fetchJSON } from './api.js';
import { inGermany } from './math.js';
import { SUN_STATION_KM } from './config/thresholds.js';
import { BRIGHTSKY_URL, KEY_DECIMALS, LIMITS } from './config/sources.js';
import { TTL_MIN, TIMEOUT_MS } from './config/timing.js';
import { MIN_MS } from './time.js';
import { coord, coordKey, lru } from './util.js';
import { STORE } from './config/tuning.js';

const MAX_DIST = SUN_STATION_KM * 1000; // m: weiter entfernte Stationen sagen über den Ort zu wenig aus
const TTL = TTL_MIN.sunObs * MIN_MS;
const cache = lru(STORE.memPlaces); // Ort und Beginn -> { at, obs }

export function sunObsUrl(lat, lon, from, to) {
  const p = new URLSearchParams({
    lat: coord(lat), lon: coord(lon),
    date: new Date(from * 1000).toISOString(), last_date: new Date(to * 1000).toISOString(),
    max_dist: String(MAX_DIST),
  });
  return `${BRIGHTSKY_URL}?${p}`;
}

/**
 * Messwerte aus der Bright-Sky-Antwort: nur Sonnenschein, der von einer Station stammt
 * (nicht aus der DWD-Vorhersage) und höchstens MAX_DIST entfernt ist.
 * @returns { hours: [{ t, sec }], station } – t = Ende der Stunde (Unixzeit), sec = Sekunden Sonne
 */
export function parseSunObs(j) {
  const sources = new Map((Array.isArray(j?.sources) ? j.sources : []).map((s) => [s.id, s]));
  const hours = [];
  let station = null;
  for (const w of Array.isArray(j?.weather) ? j.weather : []) {
    const src = sources.get(w?.fallback_source_ids?.sunshine ?? w?.source_id);
    if (!src || src.observation_type === 'forecast' || !(src.distance <= MAX_DIST)) continue;
    const t = Date.parse(w.timestamp) / 1000, min = w.sunshine;
    if (!Number.isFinite(t) || !Number.isFinite(min) || min < 0 || min > 60) continue;
    hours.push({ t, sec: min * 60 });
    station = typeof src.station_name === 'string' ? src.station_name.slice(0, LIMITS.station) : station;
  }
  return hours.length ? { hours, station } : null;
}

/** Messwerte von `from` bis jetzt; außerhalb Deutschlands oder bei Fehlern null */
export async function fetchSunObs(lat, lon, from, { force = false } = {}) {
  if (!inGermany(lat, lon)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (from >= now) return null;
  const key = `${coordKey(lat, lon, KEY_DECIMALS.place)},${from}`;
  const c = cache.get(key);
  if (c && !force && Date.now() - c.at < TTL) return c.obs;
  try {
    const obs = parseSunObs(await fetchJSON(sunObsUrl(lat, lon, from, now), { timeout: TIMEOUT_MS.sunObs }));
    cache.set(key, { at: Date.now(), obs });
    return obs;
  } catch {
    return c?.obs ?? null;
  }
}
