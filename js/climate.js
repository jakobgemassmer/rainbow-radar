// Klima eines Ortes: Monatswerte 1991–2020 und des letzten vollen Jahres (Open-Meteo Archiv, ERA5-Reanalyse),
// dazu die Meerestemperatur (Open-Meteo Marine; Tageswerte gibt es dort erst seit 2023).
//
// Die Mittelwerte ändern sich nicht: sie werden je Ort dauerhaft gespeichert (nur die zwölf Monatswerte,
// nicht die Tagesdaten). Das letzte Jahr wird gespeichert, bis ein neues Jahr beginnt.
import { ApiError, fetchJSON } from './api.js';
import { placeKey, storage } from './state.js';
import { distKm } from './math.js';
import { isSnowy } from './wx.js';
import { WET_DAY_MM, SNOW_DAYS_MIN, MONTH_ICON, CLIMATE_SAME_KM, CLIMATE_FULL_MONTH_DAYS, CLIMATE_ANOMALY } from './config/thresholds.js';
import { ARCHIVE_URL, MARINE_URL, NORMAL_FROM, NORMAL_TO, SEA_FROM } from './config/sources.js';
import { TIMEOUT_MS, TTL_MIN } from './config/timing.js';
import { STORE } from './config/tuning.js';
import { coord, finite as num } from './util.js';
import { mean } from './stats.js';
import { localParts, MIN_MS, HOUR_S, DAY_S } from './time.js';
import { frozen } from './config/freeze.js';

/** Grad – Neigung der Erdachse; Sonnendeklination = TILT · sin(2π/365 · (Tag − SPRING_DAY)) */
const AXIAL_TILT = 23.44;
/** Tag im Jahr mit Deklination 0 (Frühlingsanfang ≈ 22. März) */
const SPRING_DAY = 81;
/** Tage je Jahr (ohne Schalttag) */
const YEAR_DAYS = 365;
/** Grad Erddrehung je Stunde */
const DEG_PER_HOUR = 15;
/** Tag im Jahr der Monatsmitte (Januar … Dezember, ohne Schalttag) */
const MONTH_MID_DAY = frozen([15.5, 45, 74.5, 105, 135.5, 166, 196.5, 227.5, 258, 288.5, 319, 349.5]);

const DAILY = ['temperature_2m_max', 'temperature_2m_min', 'precipitation_sum', 'snowfall_sum', 'sunshine_duration'];

// Tage mit Niederschlag ab WET_DAY_MM, Schnee als eigene Spalte ab SNOW_DAYS_MIN Schneetagen (js/config/thresholds.js)

export function archiveUrl(lat, lon, from, to) {
  const q = new URLSearchParams({
    latitude: coord(lat), longitude: coord(lon),
    start_date: from, end_date: to, daily: DAILY.join(','), timezone: 'auto',
  });
  return `${ARCHIVE_URL}?${q}`;
}

export function marineUrl(lat, lon, from, to) {
  const q = new URLSearchParams({
    latitude: coord(lat), longitude: coord(lon),
    start_date: from, end_date: to, daily: 'sea_surface_temperature_mean', timezone: 'auto', cell_selection: 'sea',
  });
  return `${MARINE_URL}?${q}`;
}


/**
 * Tageswerte → zwölf Monatswerte, gemittelt über alle Jahre im Zeitraum.
 * Je Monat: tmax/tmin (°C, Mittel der Tageswerte), precip (mm im Monat), rainDays/snowDays (Tage im Monat),
 * rainMm (mm je Regentag), snowCm (cm je Schneetag), sun (Sonnenstunden je Tag).
 * Ein Tag mit Niederschlag zählt als Schneetag, wenn mindestens die Hälfte als Schnee fiel – so zählt jeder
 * Tag nur einmal, und Regen- und Schneetage ergeben zusammen die Niederschlagstage.
 */
export function monthlyFromDaily(daily) {
  const t = daily?.time || [];
  const acc = Array.from({ length: 12 }, () => ({ tmax: [], tmin: [], sun: [], years: new Map() }));
  for (let i = 0; i < t.length; i++) {
    if (typeof t[i] !== 'string') continue;
    const [y, mo] = t[i].split('-').map(Number), m = mo - 1; // „JJJJ-MM-TT“
    const a = acc[m];
    if (!a) continue;
    const hi = num(daily.temperature_2m_max?.[i]), lo = num(daily.temperature_2m_min?.[i]);
    const p = num(daily.precipitation_sum?.[i]), s = num(daily.snowfall_sum?.[i]) ?? 0, sun = num(daily.sunshine_duration?.[i]);
    if (hi != null) a.tmax.push(hi);
    if (lo != null) a.tmin.push(lo);
    if (sun != null) a.sun.push(sun / HOUR_S);
    if (p == null) continue;
    let ym = a.years.get(y);
    if (!ym) a.years.set(y, (ym = { len: new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), days: 0, precip: 0, rainDays: 0, snowDays: 0, rainMm: 0, snowCm: 0 }));
    ym.days++;
    ym.precip += p;
    if (p >= WET_DAY_MM) {
      if (isSnowy(p, s)) { ym.snowDays++; ym.snowCm += s; }
      else { ym.rainDays++; ym.rainMm += p; }
    }
  }
  return acc.map((a) => {
    // nur (fast) vollständige Monate zählen, damit fehlende Tage am Ende keine Summen verfälschen
    const full = [...a.years.values()].filter((v) => v.days >= CLIMATE_FULL_MONTH_DAYS);
    // auf die volle Monatslänge hochrechnen, falls einzelne Tage fehlen
    const per = (k) => mean(full.map((v) => (v[k] * v.len) / v.days));
    const sum = (k) => full.reduce((x, v) => x + v[k], 0);
    const rainDays = full.length ? per('rainDays') : null, snowDays = full.length ? per('snowDays') : null;
    const rd = sum('rainDays'), sd = sum('snowDays');
    return {
      tmax: mean(a.tmax), tmin: mean(a.tmin), sun: mean(a.sun),
      precip: full.length ? per('precip') : null,
      rainDays, snowDays,
      rainMm: rd ? sum('rainMm') / rd : null,
      snowCm: sd ? sum('snowCm') / sd : null,
    };
  });
}

/** Meerestemperatur je Monat (Mittel aller vorhandenen Tage); null, wenn der Ort nicht am Meer liegt */
export function seaFromDaily(daily) {
  const t = daily?.time || [], v = daily?.sea_surface_temperature_mean || [];
  const acc = Array.from({ length: 12 }, () => []);
  let any = false;
  for (let i = 0; i < t.length; i++) {
    const x = num(v[i]);
    const a = x == null || typeof t[i] !== 'string' ? null : acc[+t[i].split('-')[1] - 1];
    if (!a) continue;
    a.push(x);
    any = true;
  }
  return any ? acc.map(mean) : null;
}

/** Jahr, dessen Werte neben dem Mittel gezeigt werden: das letzte vollständige Kalenderjahr */
export const lastYear = (now = new Date()) => now.getFullYear() - 1;

/** Reichen die Tagesdaten bis zum 31.12. des Jahres? (ERA5 kommt einige Tage verzögert: Anfang Januar fehlt
 *  noch das Ende des Dezembers) */
export function yearComplete(daily, yr) {
  const t = daily?.time || [], v = daily?.temperature_2m_max || [];
  for (let i = t.length - 1; i >= 0; i--) if (num(v[i]) != null) return t[i] >= `${yr}-12-31`;
  return false;
}

const YEAR_RETRY_MS = TTL_MIN.climateYear * MIN_MS;
/** Gespeichertes Vorjahr weiter nutzen? Vollständig (ältere Einträge ohne Angabe gelten als vollständig) oder
 *  unvollständig, aber erst vor Kurzem geladen (dann nicht bei jedem Start erneut abrufen) */
export function yearUsable(entry, yr, nowMs) {
  if (!entry?.year || entry.yearNo !== yr) return false;
  return entry.yearFull !== false || nowMs - (entry.yearAt || 0) < YEAR_RETRY_MS;
}

// ---------- Laden und Speichern ----------

const KEY = 'climate';
const KEEP = STORE.climate; // so viele Orte bleiben gespeichert (alle Favoriten werden vorgeladen)
const VERSION = 1;

// Klimadaten eines anderen gespeicherten Ortes werden bis CLIMATE_SAME_KM (js/config/thresholds.js) mitbenutzt: Die
// Reanalyse hat ein Raster von 9–25 km, nahe Orte haben praktisch dieselben Werte – ein neuer Abruf der 30 Jahre
// kostet dagegen rund 890 gewertete Open-Meteo-Aufrufe (zählt mehrfach, weil länger als 2 Wochen).

/** Mittelwerte für alle zwölf Monate da? Eine leere oder lückenhafte Antwort darf nicht dauerhaft gelten */
const whole = (normal) => normal?.length === 12 && normal.every((m) => [m?.tmax, m?.tmin, m?.precip].every((v) => num(v) != null));
const usable = (e) => e?.v === VERSION && whole(e.normal);

const keyPos = (k) => { const [lat, lon] = k.split(',').map(Number); return { lat, lon }; };

/** Gespeicherter Eintrag für den Ort: { key, entry } – eigener Schlüssel, sonst der nächste Ort bis CLIMATE_SAME_KM */
export function storedFor(place, all = storage.read(KEY, {})) {
  const own = placeKey(place);
  if (usable(all[own])) return { key: own, entry: all[own] };
  let best = null, bestKm = CLIMATE_SAME_KM;
  for (const [k, e] of Object.entries(all)) {
    if (!usable(e)) continue;
    const km = distKm(place, keyPos(k));
    if (km <= bestKm) { best = { key: k, entry: e }; bestKm = km; }
  }
  return best || { key: own, entry: null };
}
const saved = (place) => storedFor(place).entry;
function save(key, entry) {
  const all = storage.read(KEY, {});
  delete all[key];
  all[key] = { ...entry, v: VERSION };
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete all[k];
  storage.write(KEY, all);
}

/** Gespeicherte Klimadaten sofort (ohne Netz), oder null. yearNo ist immer das letzte volle Jahr, auch wenn es noch fehlt */
export function peekClimate(place, now = new Date()) {
  const c = saved(place), yearNo = lastYear(now);
  return c?.normal ? { ...c, year: c.yearNo === yearNo ? c.year : null, yearNo } : null;
}

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// laufende Abrufe je Ort: Vorladen und Klima-Ansicht teilen sich einen
const inflight = new Map();
/**
 * Klimadaten eines Ortes: { normal, year, yearNo, sea: { normal, year } | null }.
 * Fehlt die Meerestemperatur (kein Meer, Dienst nicht erreichbar), bleibt sea null.
 * Wirft bei Fehlern des Archivs (ohne gespeicherte Mittelwerte), damit die Ansicht den Grund zeigen kann. Mit Mittelwerten
 * steht der Fehler des Vorjahrs in yearError – die Ansicht darf dann nicht gleich wieder fragen.
 */
export function getClimate(place, { signal, now = new Date() } = {}) {
  if (signal) return fetchClimate(place, { signal, now });
  const { key } = storedFor(place);
  if (!inflight.has(key)) {
    inflight.set(key, fetchClimate(place, { now }).finally(() => inflight.delete(key)));
  }
  return inflight.get(key);
}

/** Klimadaten vollständig und aktuell gespeichert? (dann ist kein Abruf nötig) */
export function climateComplete(place, now = new Date()) {
  const c = saved(place);
  const yr = lastYear(now);
  return !!(c?.normal && c.yearNo === yr && c.year && c.yearFull !== false && (c.sea === null || c.sea?.yearNo === yr));
}

async function fetchClimate(place, { signal, now }) {
  // ein naher gespeicherter Ort wird ergänzt (unter seinem Schlüssel, mit seinen Koordinaten), nicht verdoppelt
  const { key, entry } = storedFor(place);
  if (entry) place = keyPos(key);
  const yr = lastYear(now);
  const have = entry || {};
  const keepYear = yearUsable(have, yr, now.getTime());
  const out = { normal: have.normal || null, year: keepYear ? have.year : null, yearNo: yr, sea: have.sea ?? undefined,
    yearFull: keepYear ? have.yearFull : undefined, yearAt: keepYear ? have.yearAt : undefined };
  const jobs = [];
  if (!out.normal) {
    jobs.push(fetchJSON(archiveUrl(place.lat, place.lon, iso(NORMAL_FROM, 1, 1), iso(NORMAL_TO, 12, 31)), { signal, timeout: TIMEOUT_MS.climateNormal })
      .then((raw) => {
        const normal = monthlyFromDaily(raw.daily);
        if (!whole(normal)) throw new ApiError('empty', 'Klimadaten unvollständig');
        out.normal = normal;
      }));
  }
  if (!out.year) {
    jobs.push(fetchJSON(archiveUrl(place.lat, place.lon, iso(yr, 1, 1), iso(yr, 12, 31)), { signal, timeout: TIMEOUT_MS.climateYear })
      .then((raw) => { out.year = monthlyFromDaily(raw.daily); out.yearFull = yearComplete(raw.daily, yr); out.yearAt = now.getTime(); }));
  }
  if (out.sea === undefined || (out.sea && out.sea.yearNo !== yr)) {
    jobs.push(fetchJSON(marineUrl(place.lat, place.lon, iso(SEA_FROM, 1, 1), iso(yr, 12, 31)), { signal, timeout: TIMEOUT_MS.climateYear })
      .then((raw) => {
        const t = raw.daily?.time || [];
        const cut = String(yr);
        const pick = (keep) => ({ time: t.filter(keep), sea_surface_temperature_mean: raw.daily.sea_surface_temperature_mean.filter((_, i) => keep(t[i])) });
        const normal = seaFromDaily(raw.daily);
        // ohne Meer kommen alle Tage mit leeren Werten; ganz ohne Tage ist die Antwort unbrauchbar
        if (!t.length) throw new ApiError('empty', 'Meer: keine Tage');
        out.sea = normal ? { normal, year: seaFromDaily(pick((d) => d.startsWith(cut))), from: SEA_FROM, yearNo: yr } : null;
      })
      .catch((err) => { if (err.kind === 'aborted') throw err; out.sea = have.sea ?? undefined; /* Meer optional, beim nächsten Mal neu fragen */ }));
  }
  const res = await Promise.allSettled(jobs);
  const fail = res.find((r) => r.status === 'rejected');
  // Vorjahr nicht neu geladen (Fehler): das bisher gespeicherte behalten
  const year = out.year ? { year: out.year, yearNo: yr, yearFull: out.yearFull, yearAt: out.yearAt }
    : { year: have.year ?? null, yearNo: have.yearNo, yearFull: have.yearFull, yearAt: have.yearAt };
  if (out.normal) save(key, { normal: out.normal, ...year, sea: out.sea });
  if (fail && (!out.normal || fail.reason?.kind === 'aborted')) throw fail.reason;
  return { ...out, year: out.year ?? (have.yearNo === yr ? have.year ?? null : null), sea: out.sea ?? null, yearError: fail?.reason ?? null };
}

// ---------- Auswertung für die Ansicht ----------

/** Schnee zeigen? (im Mittel mindestens SNOW_DAYS_MIN Schneetage im Jahr) */
export const hasSnow = (normal) => normal.reduce((a, m) => a + (m.snowDays || 0), 0) >= SNOW_DAYS_MIN;

const avgTemp = (months) => mean(months.filter((m) => m.tmax != null && m.tmin != null).map((m) => (m.tmax + m.tmin) / 2));

/** Wie viel wärmer (positiv) war das Jahr als das Mittel? (°C, Mittel aus Höchst- und Tiefstwerten) */
export function yearAnomaly(year, normal) {
  const a = avgTemp(year), b = avgTemp(normal);
  return a == null || b == null ? null : a - b;
}

/**
 * Üblicher Höchst- und Tiefstwert an einem Kalendertag, zwischen den Monatsmitten linear verteilt.
 * @param doy Tag im Jahr (0 = 1. Januar)
 */
export function normalOnDay(normal, doy) {
  const mid = (m) => MONTH_MID_DAY[m];
  let m1 = normal.findIndex((_, m) => mid(m) > doy);
  if (m1 < 0) m1 = 12;
  const m0 = m1 - 1;
  const x0 = m0 < 0 ? mid(12 - 1) - YEAR_DAYS : mid(m0), x1 = m1 >= 12 ? mid(0) + YEAR_DAYS : mid(m1);
  const a = normal[(m0 + 12) % 12], b = normal[m1 % 12];
  const f = (doy - x0) / (x1 - x0);
  return { tmax: a.tmax + (b.tmax - a.tmax) * f, tmin: a.tmin + (b.tmin - a.tmin) * f };
}

/**
 * Wie viel wärmer als üblich werden die nächsten Tage? Mittel aus Höchst- und Tiefstwerten der Vorhersage
 * gegenüber dem Mittel NORMAL_FROM–NORMAL_TO an denselben Kalendertagen. daily: { time (Unix-s), tmax, tmin }.
 */
export function forecastAnomaly(daily, normal, tz, days = CLIMATE_ANOMALY.days) {
  if (!daily?.time?.length) return null;
  const diffs = [];
  for (let i = 0; i < Math.min(days, daily.time.length); i++) {
    const hi = num(daily.tmax[i]), lo = num(daily.tmin[i]);
    if (hi == null || lo == null) continue;
    const { y, m, d } = localParts(daily.time[i] + 12 * HOUR_S, tz || 'UTC');
    const doy = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / (DAY_S * 1000));
    const n = normalOnDay(normal, Math.min(YEAR_DAYS - 1, doy));
    diffs.push((hi + lo) / 2 - (n.tmax + n.tmin) / 2);
  }
  return diffs.length >= CLIMATE_ANOMALY.minDays ? mean(diffs) : null;
}

/** Tageslänge in Stunden (Sonnenstand, ohne Refraktion) – für das Wettersymbol eines Monats */
function dayLength(lat, m) {
  const doy = Math.floor(MONTH_MID_DAY[m]);
  const decl = AXIAL_TILT * Math.sin(((2 * Math.PI) / YEAR_DAYS) * (doy - SPRING_DAY));
  const x = -Math.tan((lat * Math.PI) / 180) * Math.tan((decl * Math.PI) / 180);
  return x <= -1 ? 24 : x >= 1 ? 0 : (2 * Math.acos(x) * 180) / Math.PI / DEG_PER_HOUR;
}

/** Wettersymbol, das einen Monat typisch beschreibt (Sonnenanteil, Regen- und Schneetage) */
export function monthIcon(mo, lat, m) {
  const wet = (mo.rainDays || 0) + (mo.snowDays || 0);
  const { snowDays, showers, sun } = MONTH_ICON;
  if ((mo.snowDays || 0) >= snowDays.few && mo.snowDays >= wet / 2) return mo.snowDays >= snowDays.many ? 'snow' : 'snow-light';
  const len = dayLength(lat, m);
  const frac = len > 0 && mo.sun != null ? mo.sun / len : 0;
  if (wet >= showers.wetDays && frac < showers.sunBelow) return 'showers-day';
  // ERA5 schätzt die Sonnenstunden eher hoch – die Grenzen liegen deshalb höher als bei Messwerten
  if (frac >= sun.clear) return 'clear-day';
  if (frac >= sun.mostlyClear) return 'mostly-clear-day';
  if (frac >= sun.partly) return 'partly-day';
  if (frac >= sun.mostlyCloudy) return 'mostly-cloudy-day';
  return 'cloudy';
}
