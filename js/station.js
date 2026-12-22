// Messwert-Anpassung der ersten Stunden (nur Deutschland): aktuelle Temperatur der nächsten DWD-Station über
// Bright Sky. Weicht sie von der Vorhersage ab, zählt der Unterschied jetzt voll und läuft über STATION.decayH
// Stunden aus – so beginnen Hero, Stundenleiste und Tageswerte von heute bei dem, was gerade gemessen wird.
// Nur bei naher Station auf ähnlicher Höhe und frischem Messwert; der Unterschied ist gedeckelt.
import { fetchJSON } from './api.js';
import { inGermany, relHumidity } from './math.js';
import { dayHours } from './days.js';
import { STATION } from './config/thresholds.js';
import { BRIGHTSKY_CURRENT_URL, KEY_DECIMALS, LIMITS } from './config/sources.js';
import { TTL_MIN, TIMEOUT_MS } from './config/timing.js';
import { STORE } from './config/tuning.js';
import { MIN_MS, MIN_S, HOUR_S } from './time.js';
import { coord, coordKey, lru } from './util.js';

const TTL = TTL_MIN.station * MIN_MS;
const cache = lru(STORE.memPlaces); // Ort -> { at, obs }

export function stationUrl(lat, lon) {
  const p = new URLSearchParams({ lat: coord(lat), lon: coord(lon), max_dist: String(STATION.maxKm * 1000) });
  return `${BRIGHTSKY_CURRENT_URL}?${p}`;
}

/**
 * Messwert aus der Bright-Sky-Antwort (current_weather): nur von einer Station (nicht aus der DWD-Vorhersage).
 * @returns { t, temp, station, km, height } oder null
 */
export function parseStation(j) {
  // Meldet die nächste Station gerade keine Temperatur, nimmt Bright Sky sie von einer anderen (fallback_source_ids),
  // auch aus einer ganz anderen Höhe (Feldberg: vom Tal bei Freiburg): Entfernung und Höhe dieser Station zählen
  const w = j?.weather, id = w?.fallback_source_ids?.temperature ?? w?.source_id;
  const src = (Array.isArray(j?.sources) ? j.sources : []).find((s) => s?.id === id);
  if (!w || !src || src.observation_type === 'forecast') return null;
  const t = Date.parse(w.timestamp) / 1000, temp = w.temperature, km = src.distance / 1000;
  if (!Number.isFinite(t) || !Number.isFinite(temp) || !Number.isFinite(km) || !Number.isFinite(src.height)) return null;
  const station = typeof src.station_name === 'string' ? src.station_name.slice(0, LIMITS.station) : '';
  return { t, temp, station, km, height: src.height };
}

/** Aktueller Messwert der nächsten Station; außerhalb Deutschlands oder bei Fehlern null */
export async function fetchStation(lat, lon, { force = false } = {}) {
  if (!STATION.on || !inGermany(lat, lon)) return null;
  const key = coordKey(lat, lon, KEY_DECIMALS.place);
  const c = cache.get(key);
  if (c && !force && Date.now() - c.at < TTL) return c.obs;
  try {
    const obs = parseStation(await fetchJSON(stationUrl(lat, lon), { timeout: TIMEOUT_MS.station }));
    cache.set(key, { at: Date.now(), obs });
    return obs;
  } catch {
    return c?.obs ?? null;
  }
}

/** Zuletzt geholter Messwert am Ort ohne Abruf (für die Favoritenliste); sonst null */
export function peekStation(lat, lon) {
  return cache.get(coordKey(lat, lon, KEY_DECIMALS.place))?.obs ?? null;
}

/** Vorhersage-Temperatur zum Zeitpunkt t (zwischen zwei Stunden linear) oder null */
function tempAt(h, t) {
  const k = h.time.findLastIndex((x) => x <= t);
  if (k < 0 || h.temp[k] == null) return null;
  const n = h.time[k + 1], b = h.temp[k + 1];
  return n == null || b == null ? h.temp[k] : h.temp[k] + ((b - h.temp[k]) * (t - h.time[k])) / (n - h.time[k]);
}

/**
 * Abweichung Messung – Vorhersage, wenn der Messwert taugt: frisch, Station nah und auf ähnlicher Höhe wie der
 * Ort, Unterschied spürbar. Gedeckelt auf ±STATION.maxDelta. Sonst null.
 */
export function stationDelta(d, obs, now = Date.now() / 1000) {
  if (!obs || now - obs.t > STATION.maxAgeMin * MIN_S || obs.t > now + MIN_S) return null;
  if (obs.km > STATION.maxKm || !Number.isFinite(d.elevation) || Math.abs(obs.height - d.elevation) > STATION.maxDh) return null;
  const model = tempAt(d.hourly, obs.t);
  if (model == null) return null;
  const delta = obs.temp - model;
  if (Math.abs(delta) < STATION.minDelta) return null;
  return Math.max(-STATION.maxDelta, Math.min(STATION.maxDelta, delta));
}

/**
 * Temperatur je Stunde um shift[k] °C verschieben (gefühlte Temperatur ebenso), relative Feuchte passend zum
 * gleichbleibenden Taupunkt, „jetzt“ um cur °C, Höchst- und Tiefstwerte der Tage um die Änderung des
 * Stunden-Maximums/-Minimums. Für Messwert-Anpassung und Stationsvorhersage (js/mosmix.js).
 */
export function shiftTemps(d, shift, cur) {
  const hl = d.hourly;
  const temp = hl.temp.map((v, k) => (v == null ? v : v + shift[k]));
  const hourly = {
    ...hl, temp,
    feels: hl.feels?.map((v, k) => (v == null ? v : v + shift[k])),
    rh: hl.rh && hl.dew ? hl.rh.map((v, k) => (shift[k] && hl.dew[k] != null ? Math.round(relHumidity(temp[k], hl.dew[k])) : v)) : hl.rh,
  };
  const c = d.current;
  const current = { ...c, temp: c.temp == null ? c.temp : c.temp + cur, feels: c.feels == null ? c.feels : c.feels + cur };
  const daily = { ...d.daily, tmax: [...d.daily.tmax], tmin: [...d.daily.tmin],
    feelsMax: d.daily.feelsMax && [...d.daily.feelsMax], feelsMin: d.daily.feelsMin && [...d.daily.feelsMin] };
  dayHours(d).forEach(({ hours }, i) => {
    const idx = hours.map((x) => x.i).filter((k) => hl.temp[k] != null);
    if (!idx.some((k) => shift[k])) return;
    const ext = (a, f) => f(...idx.map((k) => a[k]));
    const up = ext(temp, Math.max) - ext(hl.temp, Math.max), down = ext(temp, Math.min) - ext(hl.temp, Math.min);
    if (daily.tmax[i] != null) daily.tmax[i] += up;
    if (daily.tmin[i] != null) daily.tmin[i] += down;
    if (daily.feelsMax?.[i] != null) daily.feelsMax[i] += up;
    if (daily.feelsMin?.[i] != null) daily.feelsMin[i] += down;
  });
  return { ...d, hourly, current, daily };
}

/**
 * Vorhersage an den Messwert angleichen: Temperatur und gefühlte Temperatur ab dem Messzeitpunkt, voll beim
 * Messwert, nach STATION.decayH Stunden nicht mehr; relative Feuchte passend (der Taupunkt bleibt); „jetzt“ und
 * Höchst-/Tiefstwert von heute entsprechend. Ohne brauchbaren Messwert dasselbe Objekt.
 * @returns Vorhersage mit stationAdj: { delta, station, km, t } – für den Hinweis in „Heute“
 */
export function withStation(d, obs, now = Date.now() / 1000) {
  const delta = stationDelta(d, obs, now);
  if (delta == null) return d;
  const span = STATION.decayH * HOUR_S;
  const w = (t) => Math.max(0, Math.min(1, 1 - (t - obs.t) / span));
  const hl = d.hourly;
  const shift = hl.time.map((t, k) => (t + HOUR_S > obs.t && hl.temp[k] != null ? delta * w(Math.max(t, obs.t)) : 0));
  return { ...shiftTemps(d, shift, delta * w(d.current.time)), stationAdj: { delta, station: obs.station, km: obs.km, t: obs.t } };
}
