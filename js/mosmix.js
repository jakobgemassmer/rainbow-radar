// Stationsvorhersage (nur Deutschland; Schalter MOSMIX.on): Die DWD-Stationsvorhersage MOSMIX rechnet
// die Wettermodelle mit Statistik aus Jahren von Messungen auf einzelne Orte um. Bei der Temperatur trifft sie
// typische Fehler der Modelle besser (z. B. zu warme Nächte unter Wolken oder zu kalte Täler). Die App mischt sie
// zu MOSMIX.weight in die Modelltemperatur der nächsten Stunden; nach MOSMIX.fullH Stunden läuft der Anteil bis
// MOSMIX.endH aus. Danach gleicht die Messwert-Anpassung (js/station.js) die ersten Stunden noch an die
// aktuelle Messung an. Abruf über Bright Sky, nur mit nahem Vorhersagepunkt auf ähnlicher Höhe.
import { fetchJSON } from './api.js';
import { inGermany } from './math.js';
import { shiftTemps } from './station.js';
import { MOSMIX } from './config/thresholds.js';
import { BRIGHTSKY_URL, KEY_DECIMALS, LIMITS } from './config/sources.js';
import { TTL_MIN, TIMEOUT_MS } from './config/timing.js';
import { STORE } from './config/tuning.js';
import { MIN_MS, HOUR_S } from './time.js';
import { coord, coordKey, lru } from './util.js';

const TTL = TTL_MIN.mosmix * MIN_MS;
const cache = lru(STORE.memPlaces); // Ort -> { at, mos }

/** Abfrage der nächsten MOSMIX-Werte ab der Stunde von t (Unix-s) */
export function mosmixUrl(lat, lon, t = Date.now() / 1000) {
  const from = Math.floor(t / HOUR_S) * HOUR_S;
  const iso = (s) => new Date(s * 1000).toISOString().replace('.000Z', 'Z');
  const p = new URLSearchParams({
    lat: coord(lat), lon: coord(lon), date: iso(from), last_date: iso(from + MOSMIX.endH * HOUR_S), max_dist: String(MOSMIX.maxKm * 1000),
  });
  return `${BRIGHTSKY_URL}?${p}`;
}

/**
 * Temperaturen der Stationsvorhersage aus der Bright-Sky-Antwort: nur Werte einer Quelle vom Typ „forecast“
 * (die nächste; Messwerte für vergangene Stunden bleiben außen vor).
 * @returns { station, km, height, temps: Map(Unix-s -> °C) } oder null
 */
export function parseMosmix(j) {
  const srcs = (Array.isArray(j?.sources) ? j.sources : []).filter((s) => s?.observation_type === 'forecast' && Number.isFinite(s.distance));
  const src = srcs.sort((a, b) => a.distance - b.distance)[0];
  if (!src || !Number.isFinite(src.height) || !Array.isArray(j.weather)) return null;
  const temps = new Map();
  for (const w of j.weather) {
    const t = Date.parse(w?.timestamp) / 1000;
    if ((w?.fallback_source_ids?.temperature ?? w?.source_id) === src.id && Number.isFinite(t) && Number.isFinite(w.temperature)) temps.set(t, w.temperature);
  }
  if (!temps.size) return null;
  const station = typeof src.station_name === 'string' ? src.station_name.slice(0, LIMITS.station) : '';
  return { station, km: src.distance / 1000, height: src.height, temps };
}

/** Stationsvorhersage am Ort; ausgeschaltet, außerhalb Deutschlands oder bei Fehlern null */
export async function fetchMosmix(lat, lon, { force = false } = {}) {
  if (!MOSMIX.on || !inGermany(lat, lon)) return null;
  const key = coordKey(lat, lon, KEY_DECIMALS.place);
  const c = cache.get(key);
  if (c && !force && Date.now() - c.at < TTL) return c.mos;
  try {
    const mos = parseMosmix(await fetchJSON(mosmixUrl(lat, lon), { timeout: TIMEOUT_MS.mosmix }));
    cache.set(key, { at: Date.now(), mos });
    return mos;
  } catch {
    return c?.mos ?? null;
  }
}

/** Zuletzt geholte Stationsvorhersage am Ort ohne Abruf (für die Favoritenliste); sonst null */
export function peekMosmix(lat, lon) {
  return cache.get(coordKey(lat, lon, KEY_DECIMALS.place))?.mos ?? null;
}

/** Anteil der Stationsvorhersage lead Sekunden voraus */
export function mosmixWeight(lead) {
  const h = Math.max(0, lead) / HOUR_S;
  if (h <= MOSMIX.fullH) return MOSMIX.weight;
  return Math.max(0, MOSMIX.weight * (1 - (h - MOSMIX.fullH) / (MOSMIX.endH - MOSMIX.fullH)));
}

/**
 * Modelltemperatur mit der Stationsvorhersage mischen (ab der laufenden Stunde, Anteil mosmixWeight); „jetzt“
 * zwischen den Stunden passend. Ohne brauchbare Stationsvorhersage dasselbe Objekt.
 * @returns Vorhersage mit mosmixAdj: { station, km, max } – max: größte Änderung in °C (gelesen vom
 *   Repo „Rainbow Radar Messung“)
 */
export function withMosmix(d, mos, now = Date.now() / 1000) {
  if (!mos || mos.km > MOSMIX.maxKm || !Number.isFinite(d.elevation) || Math.abs(mos.height - d.elevation) > MOSMIX.maxDh) return d;
  const hl = d.hourly, start = Math.floor(now / HOUR_S) * HOUR_S;
  const shift = hl.time.map((t, k) => {
    const m = mos.temps.get(t), v = hl.temp[k];
    if (t < start || m == null || v == null) return 0;
    return mosmixWeight(t - now) * Math.max(-MOSMIX.maxDelta, Math.min(MOSMIX.maxDelta, m - v));
  });
  if (!shift.some(Boolean)) return d;
  // „jetzt“: zwischen den beiden Stunden um die aktuelle Zeit
  const k = hl.time.findLastIndex((t) => t <= d.current.time);
  const f = k >= 0 && hl.time[k + 1] != null ? (d.current.time - hl.time[k]) / (hl.time[k + 1] - hl.time[k]) : 0;
  const cur = k < 0 ? 0 : shift[k] + ((shift[k + 1] ?? shift[k]) - shift[k]) * f;
  const max = shift.reduce((a, x) => (Math.abs(x) > Math.abs(a) ? x : a), 0);
  return { ...shiftTemps(d, shift, cur), mosmixAdj: { station: mos.station, km: mos.km, max } };
}
