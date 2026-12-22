// Tageseinteilung aus Stundenwerten: Tage (Ortszeit) und Tagesabschnitte
// Nacht 0–6, Vormittag 6–12, Nachmittag 12–18, Abend 18–24.
import { localParts, dayKey, HOUR_S } from './time.js';
import { max, min, mean, sum, pick as vals } from './stats.js';
import { isPrecipCode, dryCode, cloudCode, codeForRate, isSnowy } from './wx.js';
import { MIN_PRECIP, SHOW_PRECIP, RISK_WET, DROPS_MM, DRY_DAY_FROM } from './config/thresholds.js';
import { DAY_SEGMENTS, DAY_MID_H } from './config/display.js';
import { LIMITS } from './config/sources.js';
import { WMO, WET_CODES, FEW_CODES, isThunder, isFog, isCloudCode } from './weathercodes.js';

/** Tagesabschnitte (js/config/display.js) */
export const SEGMENTS = DAY_SEGMENTS;

/** Zeitstempel eines Tages (daily.time, Mitternacht Ortszeit) + DAY_MID liegt sicher in diesem Tag, auch bei
 *  Zeitumstellung und ungenauen Mitternachts-Zeitstempeln */
export const DAY_MID = DAY_MID_H * HOUR_S;

// gemerkt an den Zeitachsen: Kopien (atNow, withRadar, blendForecast …) teilen dieselben Arrays
const memo = new WeakMap(); // hourly.time -> WeakMap(daily.time -> Map(tz -> Ergebnis))

/** Erster Tag (Index in daily.time) ab heute (Ortszeit); 0, wenn die Vorhersage mit heute beginnt */
export function todayIndex(d, now = Date.now() / 1000) {
  const today = dayKey(now, d.tz);
  const i = d.daily.time.findIndex((t) => dayKey(t + DAY_MID, d.tz) >= today);
  return Math.max(0, i);
}

/** Vorhersage ab heute: Tage vor heute (App über Mitternacht offen, noch nicht neu geladen) fallen weg */
export function fromToday(d, now) {
  const first = todayIndex(d, now);
  if (!first) return d;
  return { ...d, daily: Object.fromEntries(Object.entries(d.daily).map(([k, v]) => [k, Array.isArray(v) ? v.slice(first) : v])) };
}

/** Stundenindizes je Tag: [{ key, hours:[{i,h}] }] passend zu daily.time */
export function dayHours(d) {
  let byDaily = memo.get(d.hourly.time);
  if (!byDaily) memo.set(d.hourly.time, (byDaily = new WeakMap()));
  let byTz = byDaily.get(d.daily.time);
  if (!byTz) byDaily.set(d.daily.time, (byTz = new Map()));
  if (!byTz.has(d.tz)) byTz.set(d.tz, computeDayHours(d));
  return byTz.get(d.tz);
}

function computeDayHours(d) {
  const map = new Map();
  d.hourly.time.forEach((t, i) => {
    const k = dayKey(t, d.tz);
    const h = localParts(t, d.tz).h;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push({ i, h });
  });
  return d.daily.time.map((t) => {
    const k = dayKey(t + DAY_MID, d.tz);
    return { key: k, hours: map.get(k) || [] };
  });
}

const sumPrecip = (h, idx) => idx.reduce((s, i) => s + (h.precip[i] || 0), 0);

// Repräsentativer Wettercode einer Stundengruppe: Gewitter vor „Vereinzelt …“ vor Niederschlag (ab
// SHOW_PRECIP in Summe oder RISK_WET Risiko, häufigster nasser Code) vor trockenem Mittel. „Vereinzelt …“ (nur jetzt, aus dem
// Radarabgleich) gilt nur, solange die übrigen Stunden der Gruppe keinen nennenswerten Niederschlag bringen –
// sonst stünde es über einem späteren Starkregen und passte nicht zu Menge und Tropfen.
function repCode(d, idx) {
  const h = d.hourly;
  const codes = idx.map((i) => h.code[i]).filter((c) => c != null);
  if (!codes.length) return null;
  const storm = codes.filter(isThunder);
  if (storm.length) return Math.max(...storm);
  const few = codes.filter((c) => FEW_CODES.has(c)); // „Vereinzelt …“ aus dem Radarabgleich (jetzt): wie im Hero
  if (few.length && sumPrecip(h, idx.filter((i) => !FEW_CODES.has(h.code[i]))) < SHOW_PRECIP) return Math.max(...few);
  // Laut Radar in dieser Stunde sehr wahrscheinlich Regen, das Symbol sagt aber noch „jetzt trocken“ oder Nebel:
  // zählt für den Abschnitt als nass
  const soon = (i) => h.code[i] != null && !isPrecipCode(h.code[i]) && h.pop?.[i] >= RISK_WET;
  const codeOf = (i) => (soon(i) ? codeForRate(h.precip[i], isSnowy(h.precip[i], h.snow?.[i])) : h.code[i]);
  const wet = idx.filter((i) => (h.precip[i] || 0) >= MIN_PRECIP && (WET_CODES.has(h.code[i]) || soon(i)));
  if (wet.length && (sumPrecip(h, idx) >= SHOW_PRECIP || wet.some((i) => h.pop?.[i] >= RISK_WET))) {
    const cnt = new Map();
    wet.map(codeOf).forEach((c) => cnt.set(c, (cnt.get(c) || 0) + 1));
    return [...cnt.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  }
  return dryRep(d, idx);
}

// Trockenes Mittel: Nebel, wenn überwiegend, sonst die Stufe der mittleren Bewölkung (%) der Stunden ohne Nebel
// (Stunden mit Regen-Code unter SHOW_PRECIP zählen mit ihrer Bewölkung)
function dryRep(d, idx) {
  const h = d.hourly;
  const hours = idx.filter((i) => h.code[i] != null).map((i) => ({ code: dryCode(h.code[i], 0, h.cloud[i]), cloud: h.cloud[i] }));
  if (!hours.length) return null;
  if (hours.filter((x) => isFog(x.code)).length > hours.length / 2) return WMO.fog;
  const dry = hours.filter((x) => isCloudCode(x.code));
  if (!dry.length) return Math.max(...hours.map((x) => x.code));
  const cloud = mean(dry.map((x) => x.cloud).filter((v) => v != null));
  return cloud == null ? dry[Math.floor(dry.length / 2)].code : cloudCode(cloud); // ohne Bewölkung: mittlere Stunde
}

/**
 * Tagessymbol passend zu den Abschnitten: Gewitter oder Niederschlag nur, wenn ein Abschnitt es zeigt
 * (dann der Code des nassesten Abschnitts), sonst das trockene Mittel von 6 bis 24 Uhr (die Nacht zählt
 * nicht). Ohne Stundenwerte null (dann bleibt der Tageswert von Open-Meteo).
 */
export function dayCode(d, di) {
  const day = dayHours(d)[di];
  if (!day?.hours.length) return null;
  const segs = SEGMENTS.map((seg) => day.hours.filter((x) => x.h >= seg.from && x.h < seg.to).map((x) => x.i)).filter((idx) => idx.length);
  const coded = segs.map((idx) => ({ code: repCode(d, idx), mm: sumPrecip(d.hourly, idx) }));
  const storm = coded.filter((s) => isThunder(s.code));
  if (storm.length) return Math.max(...storm.map((s) => s.code));
  const wet = coded.filter((s) => isPrecipCode(s.code)).sort((a, b) => b.mm - a.mm || b.code - a.code);
  if (wet.length) return wet[0].code;
  const daytime = day.hours.filter((x) => x.h >= DRY_DAY_FROM).map((x) => x.i);
  return dryRep(d, daytime.length ? daytime : day.hours.map((x) => x.i));
}

/** Vektor-Mittel der Windrichtung */
function meanDir(dirs, weights) {
  let x = 0, y = 0;
  dirs.forEach((dd, k) => {
    if (dd == null) return;
    const w = weights?.[k] ?? 1;
    x += Math.sin((dd * Math.PI) / 180) * w;
    y += Math.cos((dd * Math.PI) / 180) * w;
  });
  if (!x && !y) return null;
  return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
}


/** Kennzahlen für eine Liste von Stundenindizes */
export function aggregate(d, idx) {
  const h = d.hourly;
  if (!idx.length) return null;
  const winds = idx.map((i) => h.wind[i]);
  return {
    code: repCode(d, idx),
    isDay: idx.filter((i) => h.isDay[i] === 1).length * 2 >= idx.length,
    tmax: max(vals(h.temp, idx)),
    tmin: min(vals(h.temp, idx)),
    tmean: mean(vals(h.temp, idx)),
    pop: max(vals(h.pop, idx)),
    precip: sumPrecip(h, idx),
    snow: sum(vals(h.snow, idx)),
    wind: max(vals(h.wind, idx)),
    gust: max(vals(h.gust, idx)),
    windDir: meanDir(idx.map((i) => h.windDir[i]), winds),
    uv: max(vals(h.uv, idx)),
    rh: mean(vals(h.rh, idx)),
    pressure: mean(vals(h.pressure, idx)),
    cloud: mean(vals(h.cloud, idx)),
  };
}

// Tageswerte aus den Stunden: Open-Meteo bildet Tagessumme, Niederschlagsstunden, höchstes Risiko und
// stärkste Böe über die Zeitstempel 0–23 Uhr – das sind Werte der jeweils vorhergehenden Stunde, also 23–23 Uhr.
// Die App liest Stunden ab dem Zeitpunkt (api.js: toHourStart), Tage also 0–24 Uhr. Damit Tageszeile,
// Tagesdetail, Stundenbalken und Abschnitte zusammenpassen, kommen diese Tageswerte aus denselben Stunden.
const round = (x, f) => Math.round(x * f) / f;
// gerundet wie die Tagessummen von Open-Meteo (mm auf eine, cm auf zwei Nachkommastellen) – keine Einstellung,
// sonst wichen die selbst gebildeten Tageswerte von denen des Dienstes ab
const PRECIP_DIGITS = 10, SNOW_DIGITS = 100;
/** Tageswert aus den Stunden: [Tageswert, Stundenwert, Zusammenfassung] */
const DAY_FROM_HOURS = [
  ['precip', 'precip', (v) => round(sum(v), PRECIP_DIGITS)],
  ['snow', 'snow', (v) => round(sum(v), SNOW_DIGITS)],
  ['precipHours', 'precip', (v) => v.filter((x) => x >= MIN_PRECIP).length],
  ['popMax', 'pop', (v) => Math.max(...v)],
  ['gustMax', 'gust', (v) => Math.max(...v)],
];
/**
 * Tageswerte (DAY_FROM_HOURS) der Tage `which` (Standard: alle) aus den Stunden neu bilden. Hat ein Tag zu
 * wenige Stundenwerte (LIMITS.dayHours, z. B. der letzte Tag), bleibt der Wert von Open-Meteo.
 * @returns neues daily (d.daily bleibt unverändert)
 */
export function dailyFromHours(d, which = null, keys = DAY_FROM_HOURS.map(([k]) => k)) {
  const days = dayHours(d);
  const daily = { ...d.daily };
  for (const [k, src, agg] of DAY_FROM_HOURS) {
    if (!keys.includes(k) || !Array.isArray(daily[k])) continue;
    daily[k] = daily[k].slice();
    days.forEach((day, di) => {
      if (which && !which.has(di)) return;
      const v = vals(d.hourly[src], day.hours.map((x) => x.i));
      if (v.length >= LIMITS.dayHours) daily[k][di] = agg(v);
    });
  }
  return daily;
}

/** Vier Tagesabschnitte für Tag di; past=true, wenn Abschnitt schon vorbei ist */
export function daySegments(d, di) {
  const day = dayHours(d)[di];
  if (!day) return [];
  const nowTs = Date.now() / 1000;
  return SEGMENTS.map((seg) => {
    const idx = day.hours.filter((x) => x.h >= seg.from && x.h < seg.to).map((x) => x.i);
    const agg = aggregate(d, idx);
    const lastT = idx.length ? d.hourly.time[idx[idx.length - 1]] + HOUR_S : 0;
    return { ...seg, idx, agg, past: lastT <= nowTs };
  });
}

/** Tropfen eines Tages (0–3): genau dann, wenn das Tagessymbol Niederschlag zeigt – passend zu den Abschnitten */
export const dayDrops = (daily, i) => (isPrecipCode(daily.code[i]) ? Math.max(1, dropCount(daily.precip[i])) : 0);

/** Regen-Kategorie für 1–3 Tropfen */
function dropCount(mm) {
  if (mm == null || mm < SHOW_PRECIP) return 0;
  if (mm < DROPS_MM.two) return 1;
  if (mm < DROPS_MM.three) return 2;
  return 3;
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
