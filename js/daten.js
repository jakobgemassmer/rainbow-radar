// Aufbereitete DWD-Daten aus dem Zweig „data“ dieses Repos (js/config/sources.js: DATEN_URL; geschrieben alle 15 min von
// tools/daten/): Stationsvorhersage MOSMIX, Messwerte der Stationen und das Satellitenbild als Kacheln – statische Dateien,
// kein Server. Je 1°-Zelle eine Datei: Abgefragt wird die Zelle, nicht der genaue Ort.
//   MOSMIX, Satellit: zuerst von hier, sonst Bright Sky bzw. Geodienst des DWD (js/mosmix.js, js/radar-satellite.js)
//   Messwerte: zuerst Bright Sky (frischer), sonst von hier (js/station.js, js/sunobs.js)
// Die Auswertung (…Of) ist ohne Netz testbar (tests/quellen.test.mjs).
import { fetchJSON } from './api.js';
import { cellName, distKm } from './math.js';
import { clampText, finite } from './util.js';
import { HOUR_S } from './time.js';
import { DATEN_URL, LIMITS } from './config/sources.js';
import { DATEN_MAX_AGE_H, TIMEOUT_MS } from './config/timing.js';
import { MOSMIX, STATION, SUN_STATION_KM } from './config/thresholds.js';

const load = (path) => fetchJSON(DATEN_URL + path, { timeout: TIMEOUT_MS.daten });
const cell = (kind, lat, lon) => load(`${kind}/${cellName(lat, lon)}.json`);

/** Nächste Station der Zelle bis maxKm, für die usable(station) gilt: { s, km } oder null */
function nearest(j, lat, lon, maxKm, usable) {
  let best = null;
  for (const s of Array.isArray(j?.stations) ? j.stations : []) {
    if (!Number.isFinite(s?.lat) || !Number.isFinite(s.lon) || !Number.isFinite(s.h)) continue;
    const km = distKm({ lat, lon }, s);
    if (km <= maxKm && (!best || km < best.km) && usable(s)) best = { s, km };
  }
  return best;
}
const about = ({ s, km }) => ({ station: clampText(s.name, LIMITS.station), km, height: s.h });
const has = (list) => Array.isArray(list) && list.some((v) => finite(v) != null);

/** Stationsvorhersage aus einer Zelldatei, Form wie js/mosmix.js: parseMosmix; null, wenn sie zu alt ist oder die laufende
 *  Stunde fehlt */
export function mosmixOf(j, lat, lon, now = Date.now() / 1000) {
  if (!Number.isFinite(j?.t0) || !(now - j.issued < DATEN_MAX_AGE_H.mosmix * HOUR_S)) return null;
  const hour = Math.floor((now - j.t0) / HOUR_S);
  const hit = nearest(j, lat, lon, MOSMIX.maxKm, (s) => Array.isArray(s.temp) && finite(s.temp[hour]) != null);
  if (!hit) return null;
  const temps = new Map();
  hit.s.temp.forEach((v, i) => { if (finite(v) != null) temps.set(j.t0 + i * HOUR_S, v); });
  return { ...about(hit), temps };
}
export const staticMosmix = async (lat, lon) => mosmixOf(await cell('mosmix', lat, lon), lat, lon);

/** Letzte gemessene Temperatur, Form wie js/station.js: parseStation, oder null */
export function stationOf(j, lat, lon) {
  if (!Number.isFinite(j?.t0)) return null;
  const hit = nearest(j, lat, lon, STATION.maxKm, (s) => has(s.temp));
  if (!hit) return null;
  const i = hit.s.temp.findLastIndex((v) => finite(v) != null);
  return { t: j.t0 + i * HOUR_S, temp: hit.s.temp[i], ...about(hit) };
}
export const staticStation = async (lat, lon) => stationOf(await cell('obs', lat, lon), lat, lon);

/** Messwerte der Stunden ab from, Form wie js/sunobs.js: parseSunObs, oder null */
export function pastOf(j, lat, lon, from) {
  if (!Number.isFinite(j?.t0)) return null;
  const list = (key, km) => nearest(j, lat, lon, km, (s) => has(s[key]))?.s[key] ?? [];
  const sun = list('sun', SUN_STATION_KM), cloud = list('cloud', SUN_STATION_KM), rain = list('rain', STATION.maxKm);
  const hours = [];
  for (let i = 0; i < Math.max(sun.length, cloud.length, rain.length); i++) {
    const t = j.t0 + i * HOUR_S, min = finite(sun[i]), x = { t, sec: min == null ? null : min * 60, cloud: finite(cloud[i]), mm: finite(rain[i]) };
    if (t >= from && [x.sec, x.cloud, x.mm].some((v) => v != null)) hours.push(x);
  }
  return hours.length ? { hours } : null;
}
export const staticPast = async (lat, lon, from) => pastOf(await cell('obs', lat, lon), lat, lon, from);

/** Satellitenbild: { t (s), ranges: { zoom: [x0, x1, y0, y1] } }; wirft, wenn es fehlt oder zu alt ist (dann der Geodienst) */
export async function staticSat(now = Date.now() / 1000) {
  const { t, ranges } = (await load('meta.json'))?.sat ?? {};
  if (!Number.isFinite(t) || now - t > DATEN_MAX_AGE_H.sat * HOUR_S || !ranges) throw new Error('Satellitenkacheln fehlen oder sind zu alt');
  return { t, ranges };
}
/** Adresse einer Kachel des Satellitenbilds zur Zeit t */
export const satTileUrl = (t, { z, x, y }) => `${DATEN_URL}sat/${t}/${z}/${x}/${y}.jpg`;
