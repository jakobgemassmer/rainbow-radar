// Ersatz-Vorhersage (nur Deutschland), wenn Open-Meteo ausfällt und nichts Frisches gespeichert ist: die Stationsvorhersage
// des DWD (MOSMIX, rund 10 Tage) über Bright Sky, in die Form der Open-Meteo-Antwort gebracht – ab da läuft alles wie sonst.
// „Vereinfacht“ und so beschriftet: eine Station statt des genauen Orts, ohne UV-Index. Ensemble und
// Feinmodelle kommen dazu, soweit deren Server noch antworten.
import { ApiError, fetchJSON, getForecast, normalizeForecast, peekForecast } from './api.js';
import { inGermany, sunElevation, relHumidity } from './math.js';
import { cloudCode } from './wx.js';
import { WMO, SLEET } from './weathercodes.js';
import { dayKey, HOUR_S, DAY_S, MIN_S, MIN_MS } from './time.js';
import { coord, clampText, finite } from './util.js';
import { BRIGHTSKY_URL, LIMITS } from './config/sources.js';
import { FALLBACK, SNOW_CM_PER_MM, MIN_PRECIP } from './config/thresholds.js';

const ZONE = 'Europe/Berlin';
const HOUR_MS = 60 * MIN_MS;

function forecastAddr(lat, lon, now = Date.now() / 1000) {
  const iso = (t) => new Date(Math.floor(t / HOUR_S) * HOUR_S * 1000).toISOString();
  const p = new URLSearchParams({
    lat: coord(lat), lon: coord(lon), date: iso(now - DAY_S), last_date: iso(now + FALLBACK.days * DAY_S), max_dist: String(FALLBACK.maxKm * 1000),
  });
  return `${BRIGHTSKY_URL}?${p}`;
}

/** Wetterzustand von Bright Sky -> WMO-Code [bei Niederschlag, Schneeanteil der Menge] */
const WET = { rain: [WMO.lightRain, 0], sleet: [SLEET, 0.5], snow: [71, 1], hail: [WMO.lightRain, 0], thunderstorm: [WMO.thunder, 0] };
function codeOf(w) {
  if (w.condition === 'thunderstorm') return WMO.thunder;
  if (w.precipitation >= MIN_PRECIP) return (WET[w.condition] ?? WET.rain)[0];
  return w.condition === 'fog' ? WMO.fog : cloudCode(finite(w.cloud_cover));
}

const VAPOUR = { e0: 6.105, a: 17.27, b: 237.7 }; // Sättigungsdampfdruck (hPa) nach Steadman
const FEELS = { vapour: 0.33, wind: 0.7, offset: 4 }; // je hPa, je m/s, °C
const KMH_PER_MS = 3.6;
/** Gefühlte Temperatur (Steadman, im Schatten) aus Temperatur (°C), Feuchte (%) und Wind (km/h), wie bei Open-Meteo ohne Strahlung */
export function feelsLike(t, rh, kmh) {
  if (t == null || rh == null || kmh == null) return null;
  const vapour = (rh / 100) * VAPOUR.e0 * Math.exp((VAPOUR.a * t) / (VAPOUR.b + t)); // hPa
  return t + FEELS.vapour * vapour - (FEELS.wind * kmh) / KMH_PER_MS - FEELS.offset;
}

const HORIZON = -0.833; // Grad: Sonnenrand am Horizont, mit Lichtbrechung
const SUN_STEP_S = 10 * MIN_S;
/** Auf- und Untergang zwischen from und to (s): [auf, unter], null wenn es keinen gibt */
export function sunTimes(lat, lon, from, to) {
  const h = (t) => sunElevation(lat, lon, t) - HORIZON;
  let rise = null, set = null;
  for (let t = from; t < to; t += SUN_STEP_S) {
    const a = h(t), b = h(t + SUN_STEP_S), at = Math.round(t + (SUN_STEP_S * a) / (a - b));
    if (a < 0 && b >= 0) rise ??= at;
    if (a >= 0 && b < 0) set = at;
  }
  return [rise, set];
}

/**
 * Antwort von Bright Sky in der Form von Open-Meteo (js/api.js: normalizeForecast), ab heute 0 Uhr Ortszeit; Lücken bleiben null.
 * Beide geben Menge, Risiko, Böen und Sonnenschein für die Stunde VOR dem Zeitpunkt an.
 * @returns { raw, station, km } oder null
 */
export function fromBrightSky(j, lat, lon, tz = ZONE, now = Date.now() / 1000) {
  const src = (Array.isArray(j?.sources) ? j.sources : []).filter((s) => s?.observation_type === 'forecast' && Number.isFinite(s.distance))
    .sort((a, b) => a.distance - b.distance)[0];
  const today = dayKey(now, tz), days = [], hours = [];
  for (const w of src && Array.isArray(j.weather) ? j.weather : []) {
    const t = Date.parse(w?.timestamp) / 1000;
    if (!Number.isFinite(t) || finite(w.temperature) == null || (hours.length && t <= hours.at(-1).t)) continue;
    const key = dayKey(t, tz);
    if (!days.length && key !== today) continue;
    if (days.at(-1)?.key !== key) days.push({ key, t });
    hours.push({ ...w, t });
  }
  if (hours.length > LIMITS.hours || !(hours.at(-1)?.t > now + DAY_S)) return null; // reicht nicht bis morgen
  const col = (f) => hours.map((w) => f(w) ?? null), num = (k, f = 1) => col((w) => (finite(w[k]) == null ? null : w[k] * f));
  const rh = col((w) => finite(w.relative_humidity) ?? (finite(w.dew_point) == null ? null : Math.min(100, Math.round(relHumidity(w.temperature, w.dew_point)))));
  const sun = days.map((d, i) => sunTimes(lat, lon, d.t, days[i + 1]?.t ?? d.t + DAY_S));
  const sunshine = num('sunshine', MIN_S);
  const raw = {
    latitude: lat, longitude: lon, elevation: finite(src.height), timezone: tz,
    hourly: {
      time: hours.map((w) => w.t),
      temperature_2m: num('temperature'), relative_humidity_2m: rh, dew_point_2m: num('dew_point'),
      // vergangene Stunden sind gemessen und haben kein Risiko: 100 oder 0 % wie in js/sunobs.js
      precipitation_probability: col((w) => finite(w.precipitation_probability) ?? (w.t <= now && finite(w.precipitation) != null ? (w.precipitation >= MIN_PRECIP ? 100 : 0) : null)), precipitation: num('precipitation'),
      snowfall: col((w) => (finite(w.precipitation) == null ? null : w.precipitation * (WET[w.condition] ?? WET.rain)[1] * SNOW_CM_PER_MM)),
      weather_code: col(codeOf), pressure_msl: num('pressure_msl'), cloud_cover: num('cloud_cover'),
      wind_speed_10m: num('wind_speed'), wind_direction_10m: num('wind_direction'), wind_gusts_10m: num('wind_gust_speed'),
      apparent_temperature: hours.map((w, k) => feelsLike(w.temperature, rh[k], finite(w.wind_speed))),
      is_day: hours.map((w) => (sunElevation(lat, lon, w.t) > HORIZON ? 1 : 0)), sunshine_duration: sunshine, visibility: num('visibility'),
    },
    daily: {
      time: days.map((d) => d.t), sunrise: sun.map((s) => s[0]), sunset: sun.map((s) => s[1]),
      sunshine_duration: days.map((d, i) => hours.reduce((s, w, k) => (w.t > d.t && w.t <= (days[i + 1]?.t ?? Infinity) ? s + (sunshine[k] ?? 0) : s), 0)),
    },
  };
  return { raw, station: clampText(src.station_name, LIMITS.station), km: src.distance / 1000 };
}

/** Ersatz-Vorhersage für den Ort oder null (keine Station, Bright Sky gestört, abgebrochen) */
async function substitute(place, signal) {
  try {
    const f = fromBrightSky(await fetchJSON(forecastAddr(place.lat, place.lon), { signal }), place.lat, place.lon, place.tz || ZONE);
    return f && { data: normalizeForecast(f.raw), fetchedAt: Date.now(), fromCache: false, stale: true, simple: { station: f.station, km: f.km } };
  } catch {
    return null;
  }
}

/**
 * Vorhersage laden wie js/api.js: getForecast. Ist das Gespeicherte älter als FALLBACK.afterH Stunden (oder fehlt) und
 * meldet Open-Meteo einen Fehler oder nach FALLBACK.waitS Sekunden noch nichts, die Ersatz-Vorhersage mit
 * simple: { station, km }; geht auch die nicht, wie getForecast. Kommt Open-Meteo doch noch, geht das Ergebnis an onLate.
 */
export async function loadForecast(place, { onLate, ...opts } = {}) {
  const main = getForecast(place, opts).then((res) => ({ res, error: res.error }), (error) => ({ error }));
  const needed = inGermany(place.lat, place.lon) && !peekForecast(place, { maxAgeMs: FALLBACK.afterH * HOUR_MS });
  let timer;
  const slow = new Promise((done) => { timer = setTimeout(done, FALLBACK.waitS * 1000); });
  let first = await (needed ? Promise.race([main, slow]) : main);
  clearTimeout(timer);
  if (needed && (!first || first.error)) {
    const sub = substitute(place, opts.signal);
    if (!first) first = await Promise.race([main, sub.then((r) => (r ? null : main))]); // wer zuerst da ist
    if (!first || (first.error && first.error.kind !== 'aborted')) {
      const res = await sub;
      if (res && !opts.signal?.aborted) {
        if (!first) main.then((late) => { if (late.res && !late.error) onLate?.(late.res); });
        return { ...res, error: first?.error ?? new ApiError('timeout', 'timeout') };
      }
      first = await main;
    }
  }
  if (opts.signal?.aborted) throw new ApiError('aborted', 'aborted');
  if (first.res) return first.res;
  throw first.error;
}
