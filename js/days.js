// Tageseinteilung aus Stundenwerten: Tage (Ortszeit) und Tagesabschnitte
// Nacht 0–6, Vormittag 6–12, Nachmittag 12–18, Abend 18–24.
import { localParts, dayKey } from './time.js';
import { isPrecipCode, dryCode } from './wx.js';
import { MIN_PRECIP, SHOW_PRECIP, DROPS_MM, DRY_DAY_FROM } from './config/thresholds.js';

export const SEGMENTS = [
  { key: 'night', label: 'Nacht', from: 0, to: 6 },
  { key: 'morning', label: 'Vormittag', from: 6, to: 12 },
  { key: 'afternoon', label: 'Nachmittag', from: 12, to: 18 },
  { key: 'evening', label: 'Abend', from: 18, to: 24 },
];

/** Zeitstempel eines Tages (daily.time, Mitternacht Ortszeit) + DAY_MID liegt sicher in diesem Tag, auch bei
 *  Zeitumstellung und ungenauen Mitternachts-Zeitstempeln */
export const DAY_MID = 3 * 3600;

const memo = new WeakMap();

/** Stundenindizes je Tag: [{ key, start, end, hours:[{i,h}] }] passend zu daily.time */
export function dayHours(d) {
  if (memo.has(d)) return memo.get(d);
  const map = new Map();
  d.hourly.time.forEach((t, i) => {
    const k = dayKey(t, d.tz);
    const h = localParts(t, d.tz).h;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push({ i, h });
  });
  const res = d.daily.time.map((t) => {
    const k = dayKey(t + DAY_MID, d.tz);
    return { key: k, hours: map.get(k) || [] };
  });
  memo.set(d, res);
  return res;
}

const sumPrecip = (h, idx) => idx.reduce((s, i) => s + (h.precip[i] || 0), 0);

// Repräsentativer Wettercode einer Stundengruppe: Gewitter vor „Vereinzelt …“ vor Niederschlag (ab
// SHOW_PRECIP in Summe, häufigster nasser Code) vor trockenem Mittel
function repCode(d, idx) {
  const h = d.hourly;
  const codes = idx.map((i) => h.code[i]).filter((c) => c != null);
  if (!codes.length) return null;
  const storm = codes.filter((c) => c >= 95 && c < 100);
  if (storm.length) return Math.max(...storm);
  const few = codes.filter((c) => c >= 100); // „Vereinzelt …“ aus dem Radarabgleich (jetzt): wie im Hero
  if (few.length) return Math.max(...few);
  const wet = idx.filter((i) => (h.precip[i] || 0) >= MIN_PRECIP && h.code[i] >= 51);
  if (wet.length && sumPrecip(h, idx) >= SHOW_PRECIP) {
    const cnt = new Map();
    wet.forEach((i) => cnt.set(h.code[i], (cnt.get(h.code[i]) || 0) + 1));
    return [...cnt.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  }
  return dryRep(d, idx);
}

// Trockenes Mittel: Nebel, wenn überwiegend, sonst gerundetes Mittel der Bewölkungs-Codes 0…3
// (Stunden mit Regen-Code unter SHOW_PRECIP zählen nach ihrer Bewölkung)
function dryRep(d, idx) {
  const h = d.hourly;
  const codes = idx.filter((i) => h.code[i] != null).map((i) => dryCode(h.code[i], 0, h.cloud[i]));
  if (!codes.length) return null;
  if (codes.filter((c) => c === 45 || c === 48).length > codes.length / 2) return 45;
  const dry = codes.filter((c) => c <= 3);
  if (!dry.length) return Math.max(...codes);
  return Math.round(dry.reduce((a, b) => a + b, 0) / dry.length);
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
  const storm = coded.filter((s) => s.code >= 95 && s.code < 100);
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

const max = (a) => (a.length ? Math.max(...a) : null);
const min = (a) => (a.length ? Math.min(...a) : null);
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const vals = (arr, idx) => idx.map((i) => arr[i]).filter((v) => v != null);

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
    feelsMax: max(vals(h.feels, idx)),
    feelsMin: min(vals(h.feels, idx)),
    pop: max(vals(h.pop, idx)),
    precip: idx.reduce((s, i) => s + (h.precip[i] || 0), 0),
    precipHours: idx.filter((i) => (h.precip[i] || 0) >= MIN_PRECIP).length,
    snow: idx.reduce((s, i) => s + (h.snow[i] || 0), 0),
    wind: max(vals(h.wind, idx)),
    windMean: mean(vals(h.wind, idx)),
    gust: max(vals(h.gust, idx)),
    windDir: meanDir(idx.map((i) => h.windDir[i]), winds),
    uv: max(vals(h.uv, idx)),
    rh: mean(vals(h.rh, idx)),
    pressure: mean(vals(h.pressure, idx)),
    cloud: mean(vals(h.cloud, idx)),
    dew: mean(vals(h.dew, idx)),
    vis: min(vals(h.vis, idx)),
  };
}

/** Vier Tagesabschnitte für Tag di; past=true, wenn Abschnitt schon vorbei ist */
export function daySegments(d, di) {
  const day = dayHours(d)[di];
  if (!day) return [];
  const nowTs = Date.now() / 1000;
  return SEGMENTS.map((seg) => {
    const idx = day.hours.filter((x) => x.h >= seg.from && x.h < seg.to).map((x) => x.i);
    const agg = aggregate(d, idx);
    const lastT = idx.length ? d.hourly.time[idx[idx.length - 1]] + 3600 : 0;
    return { ...seg, idx, agg, past: lastT <= nowTs };
  });
}

/** Tropfen eines Tages (0–3): nur, wenn das Tagessymbol Niederschlag zeigt – passend zu den Abschnitten */
export const dayDrops = (daily, i) => (isPrecipCode(daily.code[i]) ? dropCount(daily.precip[i]) : 0);

/** Regen-Kategorie für 1–3 Tropfen */
export function dropCount(mm) {
  if (mm == null || mm < SHOW_PRECIP) return 0;
  if (mm < DROPS_MM.two) return 1;
  if (mm < DROPS_MM.three) return 2;
  return 3;
}
