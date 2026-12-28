// Datenzugriff: Open-Meteo (Vorhersage + Geocoding), Nominatim (Ortsname für GPS).
// Antworten werden im Datenspeicher der App zwischengespeichert (js/state.js; Dauer: js/config/timing.js).
import { cacheGet, cachePut, cacheStamp, placeKey, storage } from './state.js';
import { spreadUrl, reduceSpread } from './spread.js';
import { ensembleUrl, reduceEnsemble, validEnsemble } from './ensemble.js';
import { isPrecipCode, cloudCode, dryCode, typeCode, effectiveCloud } from './wx.js';
import { dayCode, dailyFromHours, dayHours } from './days.js';
import { copyDayTemps, widenDay } from './temps.js';
import { coord, clampText, isOffline, lru } from './util.js';
import { max, min } from './stats.js';
import {
  APP_VERSION, FORECAST_URL, ENSEMBLE_URL, ENSEMBLE_MODELS, GEO_URL, REVERSE_URL, REVERSE_ZOOM, FORECAST_DAYS, M15_PAST_H, M15_AHEAD_H, SHORT_DAYS, GEO_RESULTS, GEO_FETCH, LANG, LIMITS, HTTP_TOO_MANY } from './config/sources.js';
import { TTL_MIN, LIVE_MAX_AGE_S, VIS_NEAR_H, RATE_RETRY_MIN, TIMEOUT_MS } from './config/timing.js';
import { STORE, QUOTA } from './config/tuning.js';
import { MIN_MS, validTz, validTimes, HOUR_S, DAY_S } from './time.js';
import { SEARCH_MIN_CHARS, LOCALE } from './config/display.js';
import { needsVariants, typoVariants, rankTypos, rankPlaces } from './typo.js';

/** ° – gültige geografische Breite (±) */
const MAX_LAT = 90;

/** So lange gilt eine Vorhersage als aktuell (danach lädt die App neu, auch wenn sie offen bleibt) */
export const FORECAST_TTL = TTL_MIN.forecast * MIN_MS;
/** Vorhersage (Ergebnis von getForecast/peekForecast) jünger als FORECAST_TTL? */
export const isFresh = (fc, now = Date.now()) => !!fc && !fc.stale && now - fc.fetchedAt < FORECAST_TTL;

export class ApiError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind; // offline | ratelimit | http | empty | timeout | aborted
    this.status = status;
  }
}

/** Uhrzeit auf dem Gerät: „01:00“ */
const clockAt = (ms) => new Date(ms).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
/** Tageslimit des Wetterdiensts erreicht: ab wann (Uhrzeit) es wieder geht, sonst '' */
export const dayLimit = (err) => (err?.kind === 'ratelimit' && err.scope === 'day' ? clockAt(retryAt(err)) : '');

export function errorText(err) {
  switch (err?.kind) {
    case 'offline': return 'Keine Internetverbindung.';
    case 'ratelimit': {
      const base = 'Zu viele Anfragen an den Wetterdienst';
      const at = retryAt(err);
      if (err.scope === 'minute') return `${base} (Minutenlimit). In etwa einer Minute wieder möglich.`;
      if (err.scope === 'hour') return `${base} (Stundenlimit). Ab ca. ${clockAt(at)} Uhr wieder möglich.`;
      if (err.scope === 'day') return `${base} (Tageslimit). Ab ${clockAt(at)} Uhr wieder möglich.`;
      if (err.scope === 'brake' || err.scope === 'paused') return `Pause bis ca. ${clockAt(at)} Uhr, damit Vorhersage und Radar weiter laden (Kontingent des Wetterdienstes).`;
      if (err.scope === 'month') return `${base} (Monatslimit). Erst im nächsten Monat wieder möglich.`;
      return `${base}. Bitte in ein paar Minuten erneut versuchen.`;
    }
    case 'timeout': return 'Der Wetterdienst antwortet gerade nicht (Zeitüberschreitung).';
    case 'empty': return 'Für diesen Ort liegen keine Wetterdaten vor.';
    case 'render': return 'Diese Ansicht konnte nicht angezeigt werden.';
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
    case 'brake': case 'paused': return err.until;
    default: return now + RATE_RETRY_MIN.unknown * MIN_MS;
  }
}

// ---------- Kontingent-Bremse ----------
// Gewichtete Open-Meteo-Abrufe je Minute (Minutenindex -> Gewicht), nur die letzte Stunde, und die Summe des Tages (UTC,
// so zählt auch Open-Meteo); überlebt Neustarts.
const QUOTA_HOST = /(^|\.)open-meteo\.com$/;
const MIN_PER_HOUR = HOUR_S / 60;
let quota = Object.fromEntries(Object.entries(storage.read('quota', {})).filter(([, w]) => Number.isFinite(w)));
let quotaDay = storage.read('quotaDay', null); // { day: Tage seit 1970 (UTC), used }
const DAY_MS = DAY_S * 1000;
const dayOf = (now) => Math.floor(now / DAY_MS);

/** Gewicht eines Abrufs wie bei Open-Meteo: Orte × Anteil Werte (je Modell) × Anteil Zeitraum; andere Dienste 0 */
export function callWeight(url) {
  let u;
  try { u = new URL(url); } catch { return 0; }
  if (!QUOTA_HOST.test(u.hostname)) return 0;
  const q = u.searchParams;
  const places = (q.get('latitude') || '').split(',').length;
  // jedes Modell liefert alle Werte; beim Ensemble zählt jeder Lauf wie ein eigenes Modell
  const models = (q.get('models') || '').split(',').reduce((n, m) => n + (ENSEMBLE_MODELS[m] ?? 1), 0);
  const vars = models * ['current', 'minutely_15', 'hourly', 'daily'].reduce((n, k) => n + (q.get(k) ? q.get(k).split(',').length : 0), 0);
  const from = Date.parse(q.get('start_date')), to = Date.parse(q.get('end_date'));
  const days = Number.isFinite(from) && Number.isFinite(to) ? (to - from) / DAY_MS + 1
    : (+q.get('forecast_days') || +q.get('forecast_hours') / 24 || 0) + (+q.get('past_days') || +q.get('past_hours') / 24 || 0);
  return places * Math.max(1, vars / QUOTA.perCallVars) * Math.max(1, days / QUOTA.perCallDays);
}
function countCall(url, now) {
  const w = callWeight(url);
  if (!w) return;
  const m = Math.floor(now / MIN_MS);
  quota = Object.fromEntries(Object.entries(quota).filter(([k, v]) => +k > m - MIN_PER_HOUR && Number.isFinite(v)));
  quota[m] = (quota[m] || 0) + w;
  storage.write('quota', quota);
  quotaDay = { day: dayOf(now), used: quotaToday(now) + w };
  storage.write('quotaDay', quotaDay);
}
/** Gewichtete Abrufe der letzten Stunde */
export function quotaUsed(now = Date.now()) {
  const m = Math.floor(now / MIN_MS);
  return Object.entries(quota).reduce((s, [k, w]) => s + (+k > m - MIN_PER_HOUR && Number.isFinite(w) ? w : 0), 0);
}
/** Gewichtete Abrufe heute (UTC) */
export const quotaToday = (now = Date.now()) => (quotaDay?.day === dayOf(now) && Number.isFinite(quotaDay.used) ? quotaDay.used : 0);
const BRAKE = QUOTA.hour * QUOTA.brake, DAY_BRAKE = QUOTA.day * QUOTA.brake, MINUTE_BRAKE = QUOTA.minute * QUOTA.brake;
/** ms, die Hintergrund-Abrufe warten sollen, weil diese Minute schon viel geladen wurde (0: nicht warten) */
export function minuteWait(now = Date.now()) {
  const m = Math.floor(now / MIN_MS);
  return (quota[m] ?? 0) >= MINUTE_BRAKE ? (m + 1) * MIN_MS - now : 0;
}
/** Ab wann (ms) die Bremse wieder löst: am nächsten Tag (UTC) bzw. wenn genug Abrufe aus der letzten Stunde herausgefallen sind */
function quotaFreeAt(now) {
  if (quotaToday(now) >= DAY_BRAKE) return (dayOf(now) + 1) * DAY_MS;
  let used = quotaUsed(now);
  const m = Math.floor(now / MIN_MS);
  for (const k of Object.keys(quota).map(Number).filter((k) => k > m - MIN_PER_HOUR).sort((a, b) => a - b)) {
    if (used < BRAKE) break;
    used -= quota[k];
    if (used < BRAKE) return (k + MIN_PER_HOUR) * MIN_MS;
  }
  return now;
}
/** Hintergrund-Abrufe (Vorladen, Modellraster) ruhen: nach einem Ratenlimit oder ab der Kontingent-Bremse */
export const backgroundPaused = (now = Date.now()) => now < limitUntil || quotaUsed(now) >= BRAKE || quotaToday(now) >= DAY_BRAKE;
/** Fehler für einen Hintergrund-Abruf, der wegen der Bremse ausfällt */
export function quotaError(now = Date.now()) {
  if (now < limitUntil) return Object.assign(new ApiError('ratelimit', 'paused'), { scope: 'paused', until: limitUntil });
  return Object.assign(new ApiError('ratelimit', 'brake'), { scope: 'brake', until: quotaFreeAt(now) });
}

// Bis wann (ms) nach einem Ratenlimit nichts im Hintergrund abgerufen wird – gemeldet von jedem Abruf, auch
// von denen, die ihre Fehler selbst abfangen (Modellvergleich, Luft); js/preload.js richtet sich danach
let limitUntil = 0;

function rateLimit(reason, status) {
  const e = new ApiError('ratelimit', reason || 'rate limit', status);
  e.scope = limitScope(reason);
  limitUntil = Math.max(limitUntil, retryAt(e));
  return e;
}

export async function fetchJSON(url, { signal, timeout = TIMEOUT_MS.fetch } = {}) {
  if (isOffline()) throw new ApiError('offline', 'offline');
  countCall(url, Date.now());
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort('timeout'), timeout);
  const onAbort = () => ctrl.abort('aborted');
  signal?.addEventListener('abort', onAbort, { once: true });
  // Das Zeitlimit gilt bis die Antwort ganz gelesen ist: ein stockender Inhalt hielte sonst den Abruf (und alle,
  // die auf ihn warten) für immer offen
  let res, body = null;
  try {
    try {
      res = await fetch(url, { signal: ctrl.signal });
    } catch (e) {
      if (signal?.aborted) throw new ApiError('aborted', 'aborted');
      if (ctrl.signal.aborted) throw new ApiError('timeout', 'timeout');
      throw new ApiError('offline', String(e));
    }
    try {
      body = await res.json();
    } catch {
      if (signal?.aborted) throw new ApiError('aborted', 'aborted');
      if (ctrl.signal.aborted) throw new ApiError('timeout', 'timeout');
      if (res.status === HTTP_TOO_MANY) throw rateLimit('', HTTP_TOO_MANY);
      if (res.ok) throw new ApiError('empty', 'invalid json', res.status);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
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
  'weather_code', 'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'pressure_msl', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'visibility'];
export const HOURLY = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'dew_point_2m',
  'precipitation_probability', 'precipitation', 'snowfall', 'weather_code', 'pressure_msl', 'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid',
  'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'uv_index', 'is_day', 'sunshine_duration', 'visibility'];
/** Viertelstunden: Sonnenschein für die Sonnenkachel (heute seit Aufgang bis Ende morgen) */
export const MINUTELY_15 = ['sunshine_duration'];
export const DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'apparent_temperature_max',
  'apparent_temperature_min', 'sunrise', 'sunset', 'sunshine_duration', 'uv_index_max',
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
  pressure_msl: 'pressure', wind_speed_10m: 'wind',
  wind_direction_10m: 'windDir', wind_gusts_10m: 'gust', uv_index: 'uv', is_day: 'isDay', visibility: 'vis',
  sunshine_duration: 'sunshine', // Sekunden Sonne in der VORHERGEHENDEN Stunde
};
const D_MAP = {
  weather_code: 'code', temperature_2m_max: 'tmax', temperature_2m_min: 'tmin', apparent_temperature_max: 'feelsMax',
  apparent_temperature_min: 'feelsMin', sunrise: 'sunrise', sunset: 'sunset',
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
  const vals = (arr, a, b) => arr.slice(a, b).filter((v) => v != null);
  let j = 0;
  for (let d = 0; d < n; d++) {
    if (daily.tmax[d] != null && daily.tmin[d] != null) continue;
    const t0 = daily.time[d], t1 = d + 1 < n ? daily.time[d + 1] : t0 + DAY_S;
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

/** Grobe Form der Open-Meteo-Antwort prüfen, bevor sie verwendet oder gespeichert wird */
function validForecast(raw) {
  return !!raw && typeof raw === 'object' && validTimes(raw.hourly?.time, LIMITS.hours)
    && (raw.daily == null || validTimes(raw.daily.time, LIMITS.days));
}
/** Viertelstundenwerte übernehmen, wenn vollständig in sich stimmig; sonst null (Stundenwerte genügen) */
function quarters(m) {
  const time = m?.time, sun = m?.sunshine_duration;
  if (!validTimes(time, LIMITS.quarters) || !Array.isArray(sun) || sun.length !== time.length) return null;
  return { time, sunshine: sun };
}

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
  const nx = (i) => i + 1 < n && t[i + 1] - t[i] === HOUR_S;
  const out = { ...hourly };
  for (const k of PRECEDING) out[k] = hourly[k].map((_, i) => (nx(i) ? hourly[k][i + 1] : null));
  out.code = hourly.code.map((c, i) => {
    const next = nx(i) ? hourly.code[i + 1] : null;
    if (isPrecipCode(next)) return next;
    return isPrecipCode(c) ? cloudCode(hourly.cloud[i]) : c; // Niederschlag gehörte zur Stunde davor
  });
  return out;
}

/** Effektive Bewölkung (%) aus einer Stunde oder den Werten „jetzt“ von Open-Meteo (Feldnamen der API) */
const cloudOf = (get) => effectiveCloud(get('cloud_cover'), get('cloud_cover_low'), get('cloud_cover_mid'));
/** Taupunkt höchstens so hoch wie die Temperatur */
const dewUnder = (dew, temp) => (dew == null || temp == null ? dew : Math.min(dew, temp));
/** Stundenwerte von Open-Meteo -> internes Modell; cloud ist überall die effektive Bewölkung */
function hourlyFrom(raw) {
  const h = remap(raw, H_MAP);
  h.cloud = h.time.map((_, i) => cloudOf((k) => raw?.[k]?.[i]));
  h.dew = h.dew.map((v, i) => dewUnder(v, h.temp[i])); // beide einzeln gerundet
  return toHourStart(h);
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
  const hourly = hourlyFrom(raw.hourly);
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
  // ohne einen einzigen Tag lässt sich nichts zeigen (Heute, Vorschau und Sonne brauchen Tageswerte)
  if (!daily.time.length) throw new ApiError('empty', 'no daily data');
  // Niederschlag, Risiko und Böen je Tag aus denselben Stunden wie Stundenleiste und Diagramm (0–24 Uhr)
  d.daily = copyDayTemps(dailyFromHours(d));
  // Höchst- und Tiefstwert von Open-Meteo stammen teils aus einem anderen Lauf als die Stunden
  dayHours(d).forEach(({ hours }, i) => widenDay(d.daily, i, hours.map((x) => hourly.temp[x.i]).filter((v) => v != null)));
  // Tagessymbol aus den Tagesabschnitten (Open-Meteo nimmt die „schlechteste“ Stunde des Tages)
  d.daily.code = d.daily.code.map((c, di) => dayCode(d, di) ?? c);
  return Object.assign(d, nowParts(d, nowMs));
}

/** Fehlt die Sicht in dieser Stunde (Open-Meteo lässt einzelne aus), die der nächstgelegenen Stunde; höchstens VIS_NEAR_H entfernt, sonst null */
function nearValue(list, idx) {
  for (let n = 1; n <= VIS_NEAR_H; n++) { const v = list[idx + n] ?? list[idx - n]; if (v != null) return v; }
  return null;
}

/** „Jetzt“ zum Zeitpunkt nowMs: { current, hourIndex, liveUsed } */
function nowParts(d, nowMs) {
  const { hourly, live } = d;
  const realNow = Math.floor(nowMs / 1000);
  // Index der aktuellen Stunde (letzter Zeitpunkt <= jetzt) – immer nach der Uhr, nicht nach dem Zeitpunkt der
  // Werte „jetzt“: die stammen aus dem 15-min-Raster und lägen nach dem Stundenwechsel noch in der alten Stunde
  let idx = hourly.time.findIndex((t) => t > realNow) - 1;
  if (idx < 0) idx = realNow < hourly.time[0] ? 0 : hourly.time.length - 1;
  // Werte „jetzt“ nur, solange sie höchstens LIVE_MAX_AGE_S alt sind und in diese Stunde fallen
  const end = hourly.time[idx + 1] ?? Infinity;
  const c = live && realNow - live.time < LIVE_MAX_AGE_S && live.time >= hourly.time[idx] && live.time < end ? live : {};
  const now = c.time || realNow;
  const h = (k) => hourly[k][idx];
  const pick = (v, k) => (v == null ? h(k) : v);
  const cloud = pick(cloudOf((k) => c[k]), 'cloud');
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
      code: typeCode(dryCode(pick(c.weather_code, 'code'), maxOf(c.precipitation, h('precip')), cloud), h('precip'), h('snow')),
      cloud,
      pressure: pick(c.pressure_msl, 'pressure'),
      wind: pick(c.wind_speed_10m, 'wind'),
      windDir: pick(c.wind_direction_10m, 'windDir'),
      gust: pick(c.wind_gusts_10m, 'gust'),
      dew: dewUnder(pick(c.dew_point_2m, 'dew'), pick(c.temperature_2m, 'temp')),
      vis: pick(c.visibility, 'vis') ?? nearValue(hourly.vis, idx),
      uv: h('uv'),
      pop: h('pop'),
    },
    hourIndex: idx,
  };
}

/**
 * Vorhersage auf die Uhrzeit bringen (App bleibt offen): beginnt eine neue Stunde oder verfallen die
 * „jetzt“-Werte, ein neues Objekt mit neuem current/hourIndex; sonst dasselbe Objekt.
 */
export function atNow(d, nowMs = Date.now()) {
  const p = nowParts(d, nowMs);
  return p.hourIndex === d.hourIndex && p.liveUsed === d.liveUsed ? d : { ...d, ...p };
}

// Zuletzt aufbereitete Vorhersage je Ort: gespeicherte Daten nur einmal je Abruf lesen und aufbereiten
// (Favoritenliste und Vorladen fragen oft), danach nur die Stunde „jetzt“ nachführen. Ob der Speicher noch
// denselben Abruf hält, zeigt seine Abrufzeit (js/state.js: cacheStamp) – ohne die ganze Vorhersage zu lesen.
const prepared = lru(STORE.memPlaces); // 'fc:<Ort>' -> { fetchedAt, data }
function stored(key) {
  let m = prepared.get(key);
  if (!m || m.fetchedAt !== cacheStamp(key)) {
    const cached = cacheGet(key);
    if (!cached || !Number.isFinite(cached.fetchedAt)) return null;
    if (m?.fetchedAt !== cached.fetchedAt) {
      // unbrauchbarer Speicherstand (beschädigt, ältere Form): wie nicht gespeichert – dann wird neu geladen
      try { m = { fetchedAt: cached.fetchedAt, data: normalizeForecast(cached.raw) }; } catch { return null; }
      prepared.set(key, m);
    }
  }
  m.data = atNow(m.data);
  return m;
}

/**
 * Vorhersage laden. Liefert { data, fetchedAt, fromCache, stale, error }.
 * Bei Netzfehler mit vorhandenem Cache wird der Cache mit error zurückgegeben.
 */
export async function getForecast(place, { force = false, signal } = {}) {
  const key = 'fc:' + placeKey(place);
  const at = cacheStamp(key) ?? cacheGet(key)?.fetchedAt; // ältere Speicherstände ohne Abrufzeit: einmal lesen
  const cached = !force && at != null && Date.now() - at < FORECAST_TTL ? stored(key) : null;
  if (cached) return { data: cached.data, fetchedAt: cached.fetchedAt, fromCache: true, stale: false };
  try {
    const raw = await fetchJSON(forecastUrl(place.lat, place.lon), { signal });
    const data = normalizeForecast(raw);
    const fetchedAt = Date.now();
    cachePut(key, { raw, fetchedAt });
    prepared.set(key, { fetchedAt, data });
    return { data, fetchedAt, fromCache: false, stale: false };
  } catch (err) {
    if (err.kind === 'aborted') throw err;
    const old = stored(key);
    if (old) return { data: old.data, fetchedAt: old.fetchedAt, fromCache: true, stale: true, error: err };
    throw err;
  }
}

/**
 * Gecachte Vorhersage sofort (ohne Netz), oder null. maxAgeMs: ältere gar nicht erst lesen (Favoritenliste).
 */
export function peekForecast(place, { maxAgeMs = Infinity } = {}) {
  const key = 'fc:' + placeKey(place);
  if (Date.now() - (cacheStamp(key) ?? Date.now()) > maxAgeMs) return null;
  try {
    const m = stored(key);
    return m && { data: m.data, fetchedAt: m.fetchedAt, fromCache: true, stale: Date.now() - m.fetchedAt >= FORECAST_TTL };
  } catch {
    return null;
  }
}

/** Höhe des Orts (m) aus dem, was gespeichert ist (Vorhersage, sonst Sammelabfrage der Favoriten), oder null. Die Ersatz-Vorhersage
 *  (js/dwd-forecast.js) kennt nur die Höhe ihrer Station, und die steht oft auf dem Berg */
export const placeHeight = (place) => peekForecast(place)?.data.elevation ?? storage.read('favcur', {})?.map?.[placeKey(place)]?.elevation ?? null;

/** Vorhersage nur für heute und morgen: angetippter Ort auf der Radarkarte. Sie enthält alles, woraus „Heute“ Temperatur, Regen und
 *  Symbol ableitet, damit beide dasselbe sagen; nichts davon wird gespeichert */
export async function getShortForecast({ lat, lon }) {
  const p = new URLSearchParams({
    latitude: coord(lat), longitude: coord(lon), current: CURRENT_SHORT,
    hourly: 'temperature_2m,precipitation,snowfall,precipitation_probability,weather_code,cloud_cover,cloud_cover_low,cloud_cover_mid,is_day,sunshine_duration',
    daily: 'temperature_2m_max,temperature_2m_min', forecast_days: String(SHORT_DAYS), timezone: 'auto', timeformat: 'unixtime',
  });
  return normalizeForecast(await fetchJSON(`${FORECAST_URL}?${p}`));
}

const CURRENT_SHORT = 'temperature_2m,weather_code,is_day,precipitation,cloud_cover,cloud_cover_low,cloud_cover_mid';
const FAV_MAX_AGE = TTL_MIN.favForecast * MIN_MS;
/** Aktuelle Kurzwerte für mehrere Orte in EINEM Aufruf (Favoritenliste); bei Fehlern die gespeicherten, solange sie jung genug sind */
export async function getCurrentMany(places) {
  if (!places.length) return {};
  const ids = places.map(placeKey).join('|');
  const saved = storage.read('favcur', {});
  const cached = saved.map && typeof saved.map === 'object' ? saved : null;
  if (cached && cached.ids === ids && Date.now() - cached.at < FORECAST_TTL) return cached.map;
  const p = new URLSearchParams({
    latitude: places.map((x) => coord(x.lat)).join(','),
    longitude: places.map((x) => coord(x.lon)).join(','),
    current: CURRENT_SHORT,
    hourly: 'precipitation,snowfall',
    daily: 'temperature_2m_max,temperature_2m_min',
    forecast_days: String(SHORT_DAYS),
    timezone: 'auto',
    timeformat: 'unixtime',
  });
  try {
    let res = await fetchJSON(`${FORECAST_URL}?${p}`);
    if (!Array.isArray(res)) res = [res];
    const map = {};
    res.forEach((r, i) => {
      if (!places[i] || !r?.current) return;
      // dieselben Regeln wie für „Heute“ (Zeitbasis, ohne Menge kein Regen-Code, Regen/Schnee nach Anteil)
      const hourly = hourlyFrom(r.hourly), { current: c } = nowParts({ hourly, live: r.current }, Date.now()), tz = r.timezone ? validTz(r.timezone) : '';
      map[placeKey(places[i])] = {
        temp: c.temp, code: c.code, isDay: c.isDay, cloud: c.cloud,
        tmax: r.daily?.temperature_2m_max?.[0], tmin: r.daily?.temperature_2m_min?.[0], tz, elevation: r.elevation,
      };
    });
    storage.write('favcur', { ids, at: Date.now(), map });
    return map;
  } catch (e) {
    if (cached && Date.now() - cached.at < FAV_MAX_AGE) return cached.map;
    throw e;
  }
}

// ---------- Ortssuche ----------

export function geoUrl(q, count = GEO_FETCH) {
  const p = new URLSearchParams({ name: q, count: String(count), language: LANG, format: 'json' });
  return `${GEO_URL}?${p}`;
}

/** Eigenes Land für die Reihenfolge der Treffer: Region der Browsersprache, wenn sie Deutsch ist (de-AT, de-CH), sonst Deutschland */
function homeCountry() {
  const [lang, region] = String(globalThis.navigator?.language || '').split('-');
  return lang === LANG && /^[A-Z]{2}$/.test(region || '') ? region : 'DE';
}

export async function searchPlaces(query, { signal } = {}) {
  const q = query.trim();
  if (q.length < SEARCH_MIN_CHARS) return [];
  const s = (v, max = LIMITS.name) => clampText(v, max);
  const valid = (r) => r && s(r.name) && Number.isFinite(r.latitude) && Number.isFinite(r.longitude)
    && Math.abs(r.latitude) <= MAX_LAT && Math.abs(r.longitude) <= 180;
  const find = async (name, timeout = TIMEOUT_MS.search, count = GEO_FETCH) => {
    const res = await fetchJSON(geoUrl(name, count), { signal, timeout });
    return (Array.isArray(res?.results) ? res.results : []).filter(valid);
  };
  let results = rankPlaces(q, await find(q), homeCountry());
  // Tippfehler (js/typo.js): einige Varianten nachfragen (scheitert eine, zählen die übrigen) und die
  // naheliegendsten Orte nach vorn
  if (needsVariants(q, results)) {
    const more = await Promise.all(typoVariants(q).map((v) => find(v, TIMEOUT_MS.searchVariant, GEO_RESULTS).catch((e) => { if (e.kind === 'aborted') throw e; return []; })));
    const key = (r) => r.id ?? `${r.latitude},${r.longitude}`;
    const seen = new Set(results.map(key));
    const extra = more.flat().filter((r) => !seen.has(key(r)) && seen.add(key(r)));
    results = rankTypos(q, results, extra);
  }
  results = results.slice(0, GEO_RESULTS);
  return results
    .map((r) => ({
      id: r.id,
      name: s(r.name),
      area: s(placeArea(r, results)),
      admin: s(r.admin1),
      country: s(r.country),
      cc: s(r.country_code, LIMITS.country),
      lat: r.latitude,
      lon: r.longitude,
      tz: r.timezone ? validTz(r.timezone) : '',
    }));
}

/** „Stadt München“, „City of Berlin“, „Hutthurm, Markt“ → nur der Name */
const bare = (v) => (typeof v === 'string' ? v.replace(/,.*$/, '').trim() : '');
const OFFICE = /^(kreisfreie stadt|stadt|gemeinde|gemeente|city of|town of|township of|borough of|village of)\s+/i;
/**
 * Heißen mehrere Treffer gleich: Gemeinde und Landkreis, in denen dieser liegt („Hutthurm, Landkreis Passau“), sonst ''. Was nur den Namen
 * wiederholt, fällt weg: Bei der Stadt München bleibt nichts übrig. admin2 ist in Deutschland der Regierungsbezirk, wo es
 * keine vierte Ebene gibt, der Kreis
 */
export function placeArea(r, all) {
  const low = (v) => bare(v).toLowerCase(), name = low(r.name);
  if (all.filter((x) => low(x.name) === name).length < 2) return '';
  const parts = (bare(r.admin4) ? [r.admin4, r.admin3] : [r.admin3, r.admin2]).map(bare);
  return [...new Set(parts)].filter((v) => v && v !== bare(r.admin1) && v.replace(OFFICE, '').toLowerCase() !== name).join(', ');
}

export function reverseUrl(lat, lon) {
  const p = new URLSearchParams({
    format: 'jsonv2', lat: coord(lat), lon: coord(lon), zoom: String(REVERSE_ZOOM), 'accept-language': LANG,
  });
  return `${REVERSE_URL}?${p}`;
}

/** Ortsname für Koordinaten (GPS-Standort und auf der Radarkarte angetippte Orte). Fällt still auf null zurück. */
export async function reverseGeocode(lat, lon, { signal } = {}) {
  try {
    const r = await fetchJSON(reverseUrl(lat, lon), { signal, timeout: TIMEOUT_MS.reverse });
    const a = r.address || {};
    const s = (v, max = LIMITS.name) => clampText(v, max);
    const name = s(a.city || a.town || a.village || a.municipality || a.suburb || a.county || r.name);
    if (!name) return null;
    return { name, admin: s(a.state), country: s(a.country), cc: s(a.country_code, LIMITS.country).toUpperCase() };
  } catch {
    return null;
  }
}

// ---------- Zusatzdaten mit Zwischenspeicher ----------

/**
 * Rohdaten einer optionalen Zusatzabfrage (Modellvergleich, Luft): gespeicherte nehmen, solange jünger als ttl,
 * sonst abrufen und prüfen (valid). Fehler -> lieber ältere Werte als keine, ohne gespeicherte null.
 * sameUrl: nur Gespeichertes derselben Abfrage gilt (sonst fehlen z. B. nach einem Update neu abgefragte Werte).
 * reduce: Antwort vor dem Prüfen und Speichern verdichten (gespeichert und zurückgegeben wird das Ergebnis). Das
 *   Ergebnis gehört zur App-Version, die es gerechnet hat: Nach einem Update gilt es als nicht gespeichert, damit eine
 *   geänderte Rechnung sofort greift und nicht erst, wenn die alten Werte ablaufen.
 */
export async function cachedRaw(key, url, { ttl, valid, sameUrl = false, force = false, signal, reduce = null } = {}) {
  const c = cacheGet(key);
  const cached = c && (!reduce || c.v === APP_VERSION) ? c : null;
  if (cached && (!sameUrl || cached.url === url) && !force && Date.now() - cached.fetchedAt < ttl) return cached.raw;
  try {
    const res = await fetchJSON(url, { signal });
    const raw = reduce ? reduce(res) : res;
    if (!valid(raw)) throw new ApiError('empty', 'invalid data');
    cachePut(key, { raw, fetchedAt: Date.now(), ...(sameUrl ? { url } : {}), ...(reduce ? { v: APP_VERSION } : {}) });
    return raw;
  } catch (err) {
    if (err.kind === 'aborted') throw err;
    return cached ? cached.raw : null;
  }
}

/** Gespeichertes Ergebnis einer Zusatzabfrage mit reduce, ohne Abruf (Favoritenliste); nichts Passendes: null */
export function peekReduced(key, url, { maxAgeMs = Infinity } = {}) {
  const at = cacheStamp(key);
  if (at == null || Date.now() - at >= maxAgeMs) return null;
  const c = cacheGet(key);
  return c?.url === url && c.v === APP_VERSION ? c.raw : null;
}

// ---------- Einzelne Modelle (wo das Ensemble fehlt) ----------

const SPREAD_TTL = TTL_MIN.spread * MIN_MS;
const spreadKey = (place) => 'sp:' + placeKey(place);
const spreadAddr = (place) => spreadUrl(FORECAST_URL, place.lat, place.lon, FORECAST_DAYS);
/** Kennzahlen mehrerer Modelle (js/spread.js: reduceSpread); Fehler -> ältere gespeicherte oder null (optional) */
export const getSpread = (place, { force = false, signal } = {}) => cachedRaw(spreadKey(place), spreadAddr(place),
  { ttl: SPREAD_TTL, valid: validEnsemble, reduce: reduceSpread, sameUrl: true, force, signal });

// ---------- Ensemble (viele Läufe je Modell) ----------

const ENSEMBLE_TTL = TTL_MIN.ensemble * MIN_MS;
const ensembleKey = (place) => 'ens:' + placeKey(place);
const ensembleAddr = (place) => ensembleUrl(ENSEMBLE_URL, place.lat, place.lon, FORECAST_DAYS);
/** Kennzahlen des Ensembles (js/ensemble.js: reduceEnsemble); Fehler -> ältere gespeicherte oder null (optional) */
export const getEnsemble = (place, { force = false, signal } = {}) => cachedRaw(ensembleKey(place), ensembleAddr(place),
  { ttl: ENSEMBLE_TTL, valid: validEnsemble, reduce: reduceEnsemble, sameUrl: true, force, signal });
/** Noch frisch gespeichertes Ensemble ohne Abruf (dann kostet es nichts), sonst null */
export const peekEnsemble = (place) => peekReduced(ensembleKey(place), ensembleAddr(place), { maxAgeMs: ENSEMBLE_TTL });
/** Noch frisch gespeicherte Kennzahlen ohne Abruf: das Ensemble, sonst die einzelnen Modelle, sonst null */
export const peekRuns = (place) => peekEnsemble(place) ?? peekReduced(spreadKey(place), spreadAddr(place), { maxAgeMs: SPREAD_TTL });
