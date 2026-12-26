// Messwert-Anpassung der ersten Stunden (nur Deutschland): aktuelle Temperatur der nächsten DWD-Station über
// Bright Sky. Weicht sie von der Vorhersage ab, zählt der Unterschied jetzt voll und läuft über STATION.decayH
// Stunden aus – so beginnen Hero, Stundenleiste und Tageswerte von heute bei dem, was gerade gemessen wird.
// Nur bei naher Station auf ähnlicher Höhe und frischem Messwert; der Unterschied ist gedeckelt.
import { fetchJSON } from './api.js';
import { staticStation } from './daten.js';
import { inGermany } from './math.js';
import { withTemps, moistureAt, copyDayTemps, setDayTemp } from './temps.js';
import { dayHours } from './days.js';
import { STATION } from './config/thresholds.js';
import { BRIGHTSKY_CURRENT_URL, KEY_DECIMALS, LIMITS } from './config/sources.js';
import { TTL_MIN, TIMEOUT_MS } from './config/timing.js';
import { MIN_S, HOUR_S } from './time.js';
import { coord, coordKey } from './util.js';
import { placeCache } from './place-cache.js';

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
  return { t, temp, station, km, height: src.height, vis: Number.isFinite(w.visibility) ? w.visibility : null };
}

// Bright Sky misst alle 10 min; antwortet es nicht, der letzte Stundenwert aus dem Zweig „data“
const cache = placeCache('station', (lat, lon) => fetchJSON(stationUrl(lat, lon), { timeout: TIMEOUT_MS.station })
  .then(parseStation, () => staticStation(lat, lon)), TTL_MIN.station);
const keyOf = (lat, lon) => coordKey(lat, lon, KEY_DECIMALS.place);

/** Aktueller Messwert der nächsten Station; außerhalb Deutschlands oder bei Fehlern null */
export async function fetchStation(lat, lon, { force = false } = {}) {
  if (!STATION.on || !inGermany(lat, lon)) return null;
  return cache.get(keyOf(lat, lon), { force }, lat, lon).catch(() => null);
}

/** Zuletzt geholter Messwert am Ort ohne Abruf (Start, offline, Favoritenliste); sonst null */
export const peekStation = (lat, lon) => cache.peek(keyOf(lat, lon));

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

/** Gemessene Sicht, wenn die Vorhersage gerade keine nennt; sonst dasselbe Objekt */
export function withSight(d, obs, now = Date.now() / 1000) {
  if (d.current.vis != null || obs?.vis == null || now - obs.t > STATION.maxAgeMin * MIN_S || obs.km > STATION.maxKm) return d;
  return { ...d, current: { ...d.current, vis: obs.vis } };
}

/**
 * Temperatur je Stunde um shift[k] °C verschieben (js/temps.js), „jetzt“ um cur °C, Höchst- und Tiefstwerte der Tage
 * um die Änderung des Stunden-Maximums/-Minimums. Für Messwert-Anpassung und Stationsvorhersage (js/mosmix.js).
 */
export function shiftTemps(d, shift, cur) {
  const old = d.hourly.temp, temp = old.map((v, k) => (v == null ? v : v + shift[k]));
  const c = d.current, daily = copyDayTemps(d.daily);
  const now = c.temp == null ? c.temp : c.temp + cur;
  const current = { ...c, temp: now, feels: c.feels == null ? c.feels : c.feels + cur, ...(cur ? moistureAt(now, c.rh, c.dew) : {}) };
  dayHours(d).forEach(({ hours }, i) => {
    const idx = hours.map((x) => x.i).filter((k) => old[k] != null);
    if (!idx.some((k) => shift[k])) return;
    for (const [key, f] of [['tmax', Math.max], ['tmin', Math.min]]) {
      if (daily[key][i] != null) setDayTemp(daily, i, key, daily[key][i] + f(...idx.map((k) => temp[k])) - f(...idx.map((k) => old[k])));
    }
  });
  return { ...d, hourly: withTemps(d.hourly, temp), current, daily };
}

/**
 * Vorhersage an den Messwert angleichen: Temperatur und gefühlte Temperatur ab dem Messzeitpunkt, voll beim
 * Messwert, nach STATION.decayH Stunden nicht mehr; relative Feuchte passend (der Taupunkt bleibt); „jetzt“ und
 * Höchst-/Tiefstwert von heute entsprechend. Ohne brauchbaren Messwert dasselbe Objekt.
 * @returns Vorhersage mit stationAdj: { delta, station, km, t } – gelesen vom Repo „Rainbow Radar Messung“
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
