// Datenzugriff: Open-Meteo (Vorhersage + Geocoding), Nominatim (Ortsname für GPS).
// Antworten werden in localStorage zwischengespeichert (Dauer: js/config/timing.js).
import { cacheGet, cachePut, placeKey, storage } from './state.js';
import { spreadUrl } from './spread.js';
import { WET_CODES, SNOW_CODES, isPrecipCode, cloudCode, dryCode } from './wx.js';
import { dayCode, dailyFromHours, dayHours } from './days.js';
import { coord } from './util.js';
import { MIN_PRECIP, SNOW_CM_PER_MM, SNOW_SHARE, KIND_SHARE, SNOW_TEMP } from './config/thresholds.js';
import {
  FORECAST_URL, GEO_URL, REVERSE_URL, REVERSE_ZOOM, FORECAST_DAYS, M15_PAST_H, M15_AHEAD_H, SHORT_DAYS, GEO_RESULTS, LANG, LIMITS, HTTP_TOO_MANY } from './config/sources.js';
import { TO_SNOW, TO_RAIN } from './weathercodes.js';
import { TTL_MIN, LIVE_MAX_AGE_S, RATE_RETRY_MIN, TIMEOUT_MS } from './config/timing.js';
import { SEARCH_MIN_CHARS, LOCALE } from './config/display.js';

/** ° – gültige geografische Breite (±) */
const MAX_LAT = 90;

const MIN_MS = 60 * 1000;
/** So lange gilt eine Vorhersage als aktuell (danach lädt die App neu, auch wenn sie offen bleibt) */
export const FORECAST_TTL = TTL_MIN.forecast * MIN_MS;
/** Vorhersage (Ergebnis von getForecast/peekForecast) jünger als FORECAST_TTL? */
export const isFresh = (fc, now = Date.now()) => !!fc && !fc.stale && now - fc.fetchedAt < FORECAST_TTL;

class ApiError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind; // offline | ratelimit | http | empty | timeout | aborted
    this.status = status;
  }
}

export function errorText(err) {
  switch (err?.kind) {
    case 'offline': return 'Keine Internetverbindung.';
    case 'ratelimit': {
      const base = 'Zu viele Anfragen an den Wetterdienst';
      const at = retryAt(err);
      if (err.scope === 'minute') return `${base} (Minutenlimit). In etwa einer Minute wieder möglich.`;
      if (err.scope === 'hour') return `${base} (Stundenlimit). Ab ca. ${new Date(at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })} Uhr wieder möglich.`;
      if (err.scope === 'day') return `${base} (Tageslimit). Ab morgen wieder möglich.`;
      if (err.scope === 'month') return `${base} (Monatslimit). Erst im nächsten Monat wieder möglich.`;
      return `${base}. Bitte in ein paar Minuten erneut versuchen.`;
    }
    case 'timeout': return 'Der Wetterdienst antwortet gerade nicht (Zeitüberschreitung).';
    case 'empty': return 'Für diesen Ort liegen keine Wetterdaten vor.';
    case 'http': return `Der Wetterdienst meldet einen Fehler (${err.status}).`;
    default: return 'Die Daten konnten nicht geladen werden.';
  }
}

/** Welches Kontingent erschöpft ist, laut Antwort von Open-Meteo („Hourly API request limit exceeded …“) */
export function limitScope(reason = '') {
  const m = /\b(minutely|hourly|daily|monthly)\b/i.exec(reason);
  return m ? { minutely: 'minute', hourly: 'hour', daily: 'day', monthly: 'month' }[m[1].toLowerCase()] : null;
}

/** Ab wann (ms) nach einem Ratenlimit wieder Anfragen sinnvoll sind (geschätzt) */
export function retryAt(err, now = Date.now()) {
  const d = new Date(now);
  switch (err?.scope) {
    case 'minute': return now + RATE_RETRY_MIN.minute * MIN_MS;
    case 'hour': d.setMinutes(60, 0, 0); return d.getTime(); // nächste volle Stunde
    case 'day': return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); // Mitternacht UTC
    case 'month': return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    default: return now + RATE_RETRY_MIN.unknown * MIN_MS;
  }
}

// Bis wann (ms) nach einem Ratenlimit nichts im Hintergrund abgerufen wird – gemeldet von jedem Abruf, auch
// von denen, die ihre Fehler selbst abfangen (Modellvergleich, Luft); js/preload.js richtet sich danach
let limitUntil = 0;
export const limitedUntil = () => limitUntil;

function rateLimit(reason, status) {
  const e = new ApiError('ratelimit', reason || 'rate limit', status);
  e.scope = limitScope(reason);
  limitUntil = Math.max(limitUntil, retryAt(e));
  return e;
}

export async function fetchJSON(url, { signal, timeout = TIMEOUT_MS.fetch } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ApiError('offline', 'offline');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort('timeout'), timeout);
  const onAbort = () => ctrl.abort('aborted');
  signal?.addEventListener('abort', onAbort, { once: true });
  let res;
  try {
    res = await fetch(url, { signal: ctrl.signal });
  } catch (e) {
    if (signal?.aborted) throw new ApiError('aborted', 'aborted');
    if (ctrl.signal.aborted) throw new ApiError('timeout', 'timeout');
    throw new ApiError('offline', String(e));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    if (res.status === HTTP_TOO_MANY) throw rateLimit('', HTTP_TOO_MANY);
    if (res.ok) throw new ApiError('empty', 'invalid json', res.status);
  }
  if (res.status === HTTP_TOO_MANY) throw rateLimit(body?.reason || '', HTTP_TOO_MANY);
  if (!res.ok || body?.error) {
    const reason = body?.reason || '';
    if (/limit/i.test(reason)) throw rateLimit(reason, res.status);
    throw new ApiError('http', reason || res.statusText, res.status);
  }
  if (body == null) throw new ApiError('empty', 'empty body', res.status);
  return body;
}

// ---------- Vorhersage ----------

export const CURRENT = ['temperature_2m', 'relative_humidity_2m', 'dew_point_2m', 'apparent_temperature', 'is_day', 'precipitation',
  'weather_code', 'cloud_cover', 'pressure_msl', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];
export const HOURLY = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'dew_point_2m',
  'precipitation_probability', 'precipitation', 'snowfall', 'weather_code', 'pressure_msl', 'cloud_cover',
  'visibility', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'uv_index', 'is_day', 'cape', 'sunshine_duration'];
/** Viertelstunden: Sonnenschein für die Sonnenkachel (heute seit Aufgang bis Ende morgen) */
export const MINUTELY_15 = ['sunshine_duration'];
export const DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'apparent_temperature_max',
  'apparent_temperature_min', 'sunrise', 'sunset', 'daylight_duration', 'sunshine_duration', 'uv_index_max',
  'precipitation_sum', 'precipitation_hours', 'precipitation_probability_max', 'snowfall_sum',
  'wind_speed_10m_max', 'wind_gusts_10m_max', 'wind_direction_10m_dominant'];

const QUARTERS_PER_H = 4;

export function forecastUrl(lat, lon) {
  const p = new URLSearchParams({
    latitude: coord(lat),
    longitude: coord(lon),
    current: CURRENT.join(','),
    hourly: HOURLY.join(','),
    daily: DAILY.join(','),
    timezone: 'auto',
    timeformat: 'unixtime',
    forecast_days: String(FORECAST_DAYS),
    minutely_15: MINUTELY_15.join(','),
    past_minutely_15: String(M15_PAST_H * QUARTERS_PER_H),     // heute ab Sonnenaufgang
    forecast_minutely_15: String(M15_AHEAD_H * QUARTERS_PER_H), // bis Ende morgen
    wind_speed_unit: 'kmh',
  });
  return `${FORECAST_URL}?${p}`;
}

const H_MAP = {
  temperature_2m: 'temp', apparent_temperature: 'feels', relative_humidity_2m: 'rh', dew_point_2m: 'dew',
  precipitation_probability: 'pop', precipitation: 'precip', snowfall: 'snow', weather_code: 'code', // vorhergehende Stunde: toHourStart
  pressure_msl: 'pressure', cloud_cover: 'cloud', visibility: 'vis', wind_speed_10m: 'wind',
  wind_direction_10m: 'windDir', wind_gusts_10m: 'gust', uv_index: 'uv', is_day: 'isDay', cape: 'cape',
  sunshine_duration: 'sunshine', // Sekunden Sonne in der VORHERGEHENDEN Stunde
};
const D_MAP = {
  weather_code: 'code', temperature_2m_max: 'tmax', temperature_2m_min: 'tmin', apparent_temperature_max: 'feelsMax',
  apparent_temperature_min: 'feelsMin', sunrise: 'sunrise', sunset: 'sunset', daylight_duration: 'daylight',
  sunshine_duration: 'sunshine', uv_index_max: 'uvMax', precipitation_sum: 'precip', precipitation_hours: 'precipHours',
  precipitation_probability_max: 'popMax', snowfall_sum: 'snow', wind_speed_10m_max: 'windMax',
  wind_gusts_10m_max: 'gustMax', wind_direction_10m_dominant: 'windDir',
};

function remap(block, map) {
  const out = { time: block?.time || [] };
  const n = out.time.length;
  for (const [k, v] of Object.entries(map)) {
    const arr = block?.[k];
    out[v] = Array.isArray(arr) && arr.length === n ? arr : new Array(n).fill(null);
  }
  return out;
}

// Open-Meteo liefert für den letzten Tag oft keine Tageswerte (null), obwohl ein Großteil
// der Stunden vorhanden ist. Fehlende Tageswerte aus den Stunden ergänzen (ab LIMITS.dayHours Stunden);
// Tage am Ende, für die das nicht reicht, entfallen. Niederschlag, Risiko und Böen bildet dailyFromHours
// (js/days.js) für alle Tage aus den Stunden.
function fillDaily(daily, hourly) {
  const n = daily.time.length;
  const vals = (arr, a, b) => { const o = []; for (let i = a; i < b; i++) if (arr[i] != null) o.push(arr[i]); return o; };
  const max = (a) => (a.length ? Math.max(...a) : null), min = (a) => (a.length ? Math.min(...a) : null);
  let j = 0;
  for (let d = 0; d < n; d++) {
    if (daily.tmax[d] != null && daily.tmin[d] != null) continue;
    const t0 = daily.time[d], t1 = d + 1 < n ? daily.time[d + 1] : t0 + 86400;
    while (j < hourly.time.length && hourly.time[j] < t0) j++;
    let e = j;
    while (e < hourly.time.length && hourly.time[e] < t1) e++;
    const temps = vals(hourly.temp, j, e);
    if (temps.length < LIMITS.dayHours) continue;
    const fill = (k, v) => { if (daily[k][d] == null) daily[k][d] = v; };
    fill('tmax', max(temps)); fill('tmin', min(temps));
    const feels = vals(hourly.feels, j, e); fill('feelsMax', max(feels)); fill('feelsMin', min(feels));
    fill('code', max(vals(hourly.code, j, e)));
    fill('uvMax', max(vals(hourly.uv, j, e)));
    fill('windMax', max(vals(hourly.wind, j, e)));
  }
  let keep = n;
  while (keep > 0 && (daily.tmax[keep - 1] == null || daily.tmin[keep - 1] == null)) keep--;
  if (keep < n) for (const k of Object.keys(daily)) daily[k] = daily[k].slice(0, keep);
  return daily;
}

const isTimes = (t, max) => Array.isArray(t) && t.length > 0 && t.length <= max && t.every(Number.isFinite);
/** Grobe Form der Open-Meteo-Antwort prüfen, bevor sie verwendet oder gespeichert wird */
function validForecast(raw) {
  return !!raw && typeof raw === 'object' && isTimes(raw.hourly?.time, LIMITS.hours)
    && (raw.daily == null || isTimes(raw.daily.time, LIMITS.days));
}
/** Viertelstundenwerte übernehmen, wenn vollständig in sich stimmig; sonst null (Stundenwerte genügen) */
function quarters(m) {
  const time = m?.time, sun = m?.sunshine_duration;
  if (!isTimes(time, LIMITS.quarters) || !Array.isArray(sun) || sun.length !== time.length) return null;
  return { time, sunshine: sun };
}
/** Nur gültige IANA-Zeitzonen übernehmen (ungültige würden Intl werfen lassen) */
function validTz(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > LIMITS.tz) return 'UTC';
  try { new Intl.DateTimeFormat('de', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}

export { dryCode } from './wx.js';

// Zeitbasis: Open-Meteo liefert Niederschlag, Schnee, Regenrisiko, Böen und den Niederschlagsteil des
// Wetter-Codes für die VORHERGEHENDE Stunde (Wert um 10:00 = 9–10 Uhr; Doku „Preceding hour sum“). Die App
// liest eine Stunde überall als die Stunde AB dem Zeitpunkt (Stundenleiste „10“ = 10–11 Uhr, Abschnitte,
// Tagesgrenzen, Warnzeiten, Radarabgleich). Darum hier einmal umstellen: Wert i = Wert der Folgestunde.
// Bewölkung und Nebel im Code gelten zum Zeitpunkt selbst und bleiben; Sonnenschein bleibt rückwärts
// (Sonnenstunden je Stunde werden in sun.js so verrechnet). Für die letzte Stunde gibt es keinen Wert.
const PRECEDING = ['precip', 'snow', 'pop', 'gust'];
/** Stundenwerte auf „Stunde ab Zeitpunkt“ umstellen (normalisierte Stunden, siehe H_MAP) */
export function toHourStart(hourly) {
  const t = hourly.time, n = t.length;
  const nx = (i) => i + 1 < n && t[i + 1] - t[i] === 3600;
  const out = { ...hourly };
  for (const k of PRECEDING) out[k] = hourly[k].map((_, i) => (nx(i) ? hourly[k][i + 1] : null));
  out.code = hourly.code.map((c, i) => {
    const next = nx(i) ? hourly.code[i + 1] : null;
    if (isPrecipCode(next)) return next;
    return isPrecipCode(c) ? cloudCode(hourly.cloud[i]) : c; // Niederschlag gehörte zur Stunde davor
  });
  return out;
}

// Regen oder Schnee: Die Modelle melden bei Mischniederschlag um 0–3 °C oft einen Regen-Code, obwohl der
// Großteil der Menge als Schnee fällt (Schneeanteil = Schneehöhe ÷ 0,7 cm je mm). Das Symbol folgt dann
// dem überwiegenden Anteil – passend zu den Balken (blau/lila). Gefrierender Regen und Gewitter bleiben.
/** Gleiche Stärke, anderer Typ: snow true -> Schnee-Code, false -> Regen-Code */
export const precipType = (code, snow) => (snow ? TO_SNOW : TO_RAIN)[code] ?? code;
/** Anteil Schnee an der Menge (0…1) */
export const snowShare = (mm, cm) => (mm > 0 && cm > 0 ? Math.min(1, cm / SNOW_CM_PER_MM / mm) : 0);
/** Wetter-Code nach dem überwiegenden Anteil (Regen/Schnee) der Menge; ohne Menge oder Schneeangabe unverändert */
export function typeCode(code, mm, cm) {
  if (!WET_CODES.has(code) || !(mm >= MIN_PRECIP) || cm == null) return code;
  return precipType(code, snowShare(mm, cm) >= SNOW_SHARE);
}
/**
 * Art des Niederschlags für die Risiko-Angabe: 'rain' | 'snow' | 'mix'. Mit Menge nach dem Schneeanteil
 * (≥ 80 % Schnee, ≤ 20 % Regen, dazwischen gemischt), ohne Menge nach Symbol bzw. Temperatur (≤ 0 °C: Schnee).
 */
export function precipKind(mm, cm, code, temp) {
  if (mm >= MIN_PRECIP) { const s = snowShare(mm, cm); return s >= KIND_SHARE.snow ? 'snow' : s <= KIND_SHARE.rain ? 'rain' : 'mix'; }
  return SNOW_CODES.has(code) || (temp != null && temp <= SNOW_TEMP) ? 'snow' : 'rain';
}
const maxOf = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b));
function fixCodes(hourly) {
  hourly.code = hourly.code.map((c, i) => typeCode(dryCode(c, hourly.precip[i], hourly.cloud[i]), hourly.precip[i], hourly.snow[i]));
}

/**
 * Rohantwort -> internes Modell. „Jetzt“ (current, hourIndex) gilt für den Zeitpunkt nowMs; bleibt
 * die App offen, bringt atNow es auf die Uhrzeit.
 */
export function normalizeForecast(raw, nowMs = Date.now()) {
  if (!validForecast(raw)) throw new ApiError('empty', 'no hourly data');
  const hourly = toHourStart(remap(raw.hourly, H_MAP));
  const daily = fillDaily(remap(raw.daily, D_MAP), hourly);
  fixCodes(hourly);
  const d = {
    lat: raw.latitude,
    lon: raw.longitude,
    elevation: raw.elevation,
    tz: validTz(raw.timezone),
    tzAbbr: typeof raw.timezone_abbreviation === 'string' ? raw.timezone_abbreviation.slice(0, LIMITS.tzAbbr) : '',
    offset: raw.utc_offset_seconds || 0,
    live: raw.current && Number.isFinite(raw.current.time) ? raw.current : null, // Werte „jetzt“ von Open-Meteo
    m15: quarters(raw.minutely_15),
    hourly,
    daily,
  };
  // Niederschlag, Risiko und Böen je Tag aus denselben Stunden wie Stundenleiste und Diagramm (0–24 Uhr)
  d.daily = dailyFromHours(d);
  // Tagessymbol aus den Tagesabschnitten (Open-Meteo nimmt die „schlechteste“ Stunde des Tages)
  d.daily.code = d.daily.code.map((c, di) => dayCode(d, di) ?? c);
  return Object.assign(d, nowParts(d, nowMs));
}

/** „Jetzt“ zum Zeitpunkt nowMs: { current, hourIndex, liveUsed } */
function nowParts(d, nowMs) {
  const { hourly, live } = d;
  const realNow = Math.floor(nowMs / 1000);
  const c = live && realNow - live.time < LIVE_MAX_AGE_S ? live : {};
  const now = c.time || realNow;
  // Index der aktuellen Stunde (letzter Zeitpunkt <= jetzt)
  let idx = hourly.time.findIndex((t) => t > now) - 1;
  if (idx < 0) idx = now < hourly.time[0] ? 0 : hourly.time.length - 1;
  const h = (k) => hourly[k][idx];
  const pick = (v, k) => (v == null ? h(k) : v);
  return {
    liveUsed: c === live,
    current: {
      time: now,
      temp: pick(c.temperature_2m, 'temp'),
      feels: pick(c.apparent_temperature, 'feels'),
      rh: pick(c.relative_humidity_2m, 'rh'),
      isDay: (c.is_day ?? h('isDay') ?? 1) === 1,
      precip: pick(c.precipitation, 'precip'),
      // jetzt ohne Niederschlag (letzte 15 min und laufende Stunde): kein Regen-Code
      // Regen oder Schnee nach dem Anteil der laufenden Stunde
      code: typeCode(dryCode(pick(c.weather_code, 'code'), maxOf(c.precipitation, h('precip')), pick(c.cloud_cover, 'cloud')), h('precip'), h('snow')),
      cloud: pick(c.cloud_cover, 'cloud'),
      pressure: pick(c.pressure_msl, 'pressure'),
      wind: pick(c.wind_speed_10m, 'wind'),
      windDir: pick(c.wind_direction_10m, 'windDir'),
      gust: pick(c.wind_gusts_10m, 'gust'),
      dew: pick(c.dew_point_2m, 'dew'),
      vis: h('vis'),
      uv: h('uv'),
      pop: h('pop'),
    },
    hourIndex: idx,
  };
}

// Werte, die „jetzt“ als Augenblickswert hat (current, letzte 15 min) und die Stundenspalte als Stundenwert.
// Beide sind Modellwerte aus verschiedenen Reihen und weichen oft um 0–2 °C bzw. einige km/h voneinander ab.
const NOW_FIELDS = ['temp', 'feels', 'rh', 'dew', 'cloud', 'wind', 'windDir', 'gust', 'pressure'];
// Tageswerte, die „jetzt“ einschließen müssen: Wert, Höchst-, Tiefstwert (Wind und Böen nur Höchstwert)
const NOW_DAY = [['temp', 'tmax', 'tmin'], ['feels', 'feelsMax', 'feelsMin'], ['wind', 'windMax'], ['gust', 'gustMax']];
/**
 * Stundenspalte „Jetzt“ mit den Augenblickswerten (current) – so zeigen Kopf, Stundenleiste, Stundendetail,
 * Diagramm und Kacheln für „Jetzt“ dieselbe Zahl. Höchst- und Tiefstwert (auch gefühlt) sowie stärkster Wind
 * und stärkste Böe des Tages schließen „jetzt“ ein. Nur für die Anzeige: Warnungen und die übrigen Tageswerte
 * rechnen mit den Stundenwerten des Modells. Liefert ein neues Objekt (d bleibt unverändert) oder d selbst.
 */
export function nowColumn(d) {
  const i = d.hourIndex, c = d.current;
  const keys = NOW_FIELDS.filter((k) => c[k] != null && Array.isArray(d.hourly[k]) && d.hourly[k][i] !== c[k]);
  const di = dayHours(d).findIndex((day) => day.hours.some((x) => x.i === i));
  const day = (k) => d.daily[k]?.[di];
  const above = (k, v) => day(k) != null && v > day(k), below = (k, v) => day(k) != null && v < day(k);
  const wide = di < 0 ? [] : NOW_DAY.filter(([k, hi, lo]) => c[k] != null && (above(hi, c[k]) || below(lo, c[k])));
  if (!keys.length && !wide.length) return d;
  const hourly = { ...d.hourly };
  for (const k of keys) { hourly[k] = hourly[k].slice(); hourly[k][i] = c[k]; }
  const daily = wide.length ? { ...d.daily } : d.daily;
  for (const [k, hi, lo] of wide) {
    if (above(hi, c[k])) { daily[hi] = daily[hi].slice(); daily[hi][di] = c[k]; }
    if (below(lo, c[k])) { daily[lo] = daily[lo].slice(); daily[lo][di] = c[k]; }
  }
  return { ...d, hourly, daily };
}

/**
 * Vorhersage auf die Uhrzeit bringen (App bleibt offen): beginnt eine neue Stunde oder verfallen die
 * „jetzt“-Werte, ein neues Objekt mit neuem current/hourIndex; sonst dasselbe Objekt.
 */
export function atNow(d, nowMs = Date.now()) {
  const p = nowParts(d, nowMs);
  return p.hourIndex === d.hourIndex && p.liveUsed === d.liveUsed ? d : { ...d, ...p };
}

// Zuletzt aufbereitete Vorhersage je Ort: gespeicherte Daten nur einmal je Abruf aufbereiten (Favoritenliste
// zeichnet oft neu), danach nur die Stunde „jetzt“ nachführen
const prepared = new Map(); // 'fc:<Ort>' -> { fetchedAt, data }
function fromCache(key, cached) {
  let m = prepared.get(key);
  if (m?.fetchedAt !== cached.fetchedAt) prepared.set(key, (m = { fetchedAt: cached.fetchedAt, data: normalizeForecast(cached.raw) }));
  else m.data = atNow(m.data);
  return m.data;
}

/**
 * Vorhersage laden. Liefert { data, fetchedAt, fromCache, stale, error }.
 * Bei Netzfehler mit vorhandenem Cache wird der Cache mit error zurückgegeben.
 */
export async function getForecast(place, { force = false, signal } = {}) {
  const key = 'fc:' + placeKey(place);
  const cached = cacheGet(key);
  const fresh = cached && Date.now() - cached.fetchedAt < FORECAST_TTL;
  if (cached && fresh && !force) {
    return { data: fromCache(key, cached), fetchedAt: cached.fetchedAt, fromCache: true, stale: false };
  }
  try {
    const raw = await fetchJSON(forecastUrl(place.lat, place.lon), { signal });
    const data = normalizeForecast(raw);
    const fetchedAt = Date.now();
    cachePut(key, { raw, fetchedAt });
    prepared.set(key, { fetchedAt, data });
    return { data, fetchedAt, fromCache: false, stale: false };
  } catch (err) {
    if (err.kind === 'aborted') throw err;
    if (cached) {
      return { data: fromCache(key, cached), fetchedAt: cached.fetchedAt, fromCache: true, stale: true, error: err };
    }
    throw err;
  }
}

/** Gecachte Vorhersage sofort (ohne Netz), oder null */
export function peekForecast(place) {
  const key = 'fc:' + placeKey(place);
  const cached = cacheGet(key);
  if (!cached) return null;
  try {
    return { data: fromCache(key, cached), fetchedAt: cached.fetchedAt, fromCache: true,
      stale: Date.now() - cached.fetchedAt >= FORECAST_TTL };
  } catch {
    return null;
  }
}

/** Aktuelle Kurzwerte für mehrere Orte in EINEM Aufruf (Favoritenliste) */
export async function getCurrentMany(places, { signal } = {}) {
  if (!places.length) return {};
  const ids = places.map(placeKey).join('|');
  const cached = storage.read('favcur', null);
  if (cached && cached.ids === ids && Date.now() - cached.at < FORECAST_TTL) return cached.map;
  const p = new URLSearchParams({
    latitude: places.map((x) => coord(x.lat)).join(','),
    longitude: places.map((x) => coord(x.lon)).join(','),
    current: 'temperature_2m,weather_code,is_day,precipitation,cloud_cover',
    hourly: 'precipitation,snowfall',
    daily: 'temperature_2m_max,temperature_2m_min',
    forecast_days: String(SHORT_DAYS),
    timezone: 'auto',
    timeformat: 'unixtime',
  });
  try {
    let res = await fetchJSON(`${FORECAST_URL}?${p}`, { signal });
    if (!Array.isArray(res)) res = [res];
    const map = {};
    res.forEach((r, i) => {
      if (!places[i] || !r?.current) return;
      // dieselben Regeln wie für „Heute“ (Zeitbasis, ohne Menge kein Regen-Code, Regen/Schnee nach Anteil)
      const { current: c } = nowParts({ hourly: toHourStart(remap(r.hourly, H_MAP)), live: r.current }, Date.now());
      map[placeKey(places[i])] = {
        temp: c.temp, code: c.code, isDay: c.isDay,
        tmax: r.daily?.temperature_2m_max?.[0], tmin: r.daily?.temperature_2m_min?.[0], tz: r.timezone ? validTz(r.timezone) : '',
      };
    });
    storage.write('favcur', { ids, at: Date.now(), map });
    return map;
  } catch (e) {
    if (cached) return cached.map;
    throw e;
  }
}

// ---------- Ortssuche ----------

export function geoUrl(q) {
  const p = new URLSearchParams({ name: q, count: String(GEO_RESULTS), language: LANG, format: 'json' });
  return `${GEO_URL}?${p}`;
}

export async function searchPlaces(query, { signal } = {}) {
  const q = query.trim();
  if (q.length < SEARCH_MIN_CHARS) return [];
  const res = await fetchJSON(geoUrl(q), { signal, timeout: TIMEOUT_MS.search });
  const s = (v, max = LIMITS.name) => (typeof v === 'string' ? v.slice(0, max) : '');
  const results = Array.isArray(res.results) ? res.results : [];
  return results
    .filter((r) => r && s(r.name) && Number.isFinite(r.latitude) && Number.isFinite(r.longitude)
      && Math.abs(r.latitude) <= MAX_LAT && Math.abs(r.longitude) <= 180)
    .map((r) => ({
      id: r.id,
      name: s(r.name),
      admin: s(r.admin1),
      country: s(r.country),
      cc: s(r.country_code, LIMITS.country),
      lat: r.latitude,
      lon: r.longitude,
      tz: r.timezone ? validTz(r.timezone) : '',
    }));
}

export function reverseUrl(lat, lon) {
  const p = new URLSearchParams({
    format: 'jsonv2', lat: coord(lat), lon: coord(lon), zoom: String(REVERSE_ZOOM), 'accept-language': LANG,
  });
  return `${REVERSE_URL}?${p}`;
}

/** Ortsname für Koordinaten (nur für den GPS-Standort). Fällt still auf null zurück. */
export async function reverseGeocode(lat, lon, { signal } = {}) {
  try {
    const r = await fetchJSON(reverseUrl(lat, lon), { signal, timeout: TIMEOUT_MS.reverse });
    const a = r.address || {};
    const s = (v, max = LIMITS.name) => (typeof v === 'string' ? v.slice(0, max) : '');
    const name = s(a.city || a.town || a.village || a.municipality || a.suburb || a.county || r.name);
    if (!name) return null;
    return { name, admin: s(a.state), country: s(a.country), cc: s(a.country_code, LIMITS.country).toUpperCase() };
  } catch {
    return null;
  }
}

// ---------- Unsicherheit (mehrere Modelle) ----------

const SPREAD_TTL = TTL_MIN.spread * MIN_MS;
/** Rohdaten mehrerer Modelle für die Unsicherheit; Fehler -> null (die Anzeige ist optional) */
export async function getSpreadRaw(place, { force = false, signal } = {}) {
  const key = 'sp:' + placeKey(place);
  const cached = cacheGet(key);
  if (cached && !force && Date.now() - cached.fetchedAt < SPREAD_TTL) return cached.raw;
  try {
    const raw = await fetchJSON(spreadUrl(FORECAST_URL, place.lat, place.lon, FORECAST_DAYS), { signal });
    if (!validForecast(raw)) throw new ApiError('empty', 'invalid spread data');
    cachePut(key, { raw, fetchedAt: Date.now() });
    return raw;
  } catch (err) {
    if (err.kind === 'aborted') throw err;
    return cached ? cached.raw : null;
  }
}
