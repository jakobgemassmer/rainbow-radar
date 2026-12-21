// Unsicherheit der Vorhersage aus mehreren Wettermodellen (Open-Meteo, ein Aufruf mit "models").
//
// Angezeigt werden die ersten beiden Tage die Werte der automatischen Modellwahl von Open-Meteo
// (kurzfristig fein aufgelöste Modelle). Ab Tag MEDIAN_FROM_DAY (Index ab heute = 0, js/config/thresholds.js)
// zeigt die Vorschau die Temperatur als Median
// aller Modelle: Die automatische Wahl hängt dort an einem einzelnen Modell (für Deutschland ICON,
// nach ~7 Tagen ECMWF), dessen Ausreißer sonst voll durchschlagen (Beispiel: ICON 13°, die übrigen
// Modelle 0,5–8,7°). Zusätzlich wird verglichen, wie weit die Modelle auseinanderliegen:
//  - Spannbreite von Höchst-/Tiefstwert je Tag und Temperatur je Stunde,
//  - wie viele Modelle an einem Tag Niederschlag erwarten: angezeigt ab MIN_PRECIP mit der Spanne der Mengen,
//    für die Einstufung erst ab SPREAD_RAIN_MM (ein Hauch Niesel in einzelnen Modellen macht keinen Tag unsicher),
//  - daraus eine Einstufung: sicher / recht sicher / unsicher.
// Ab SPREAD_TRIM_FROM Modellen bleiben der jeweils höchste und tiefste Wert unberücksichtigt
// (einzelne Ausreißer sollen die Spannbreite nicht aufblähen). Alle Schwellen: js/config/thresholds.js.
// Mit dem Ensemble (js/ensemble.js, ENSEMBLE.on) liefert dieses die Werte in derselben Form; der Vergleich hier
// bleibt der Rückfall, wenn das Ensemble fehlt.
import { SPREAD_RAIN_MM as RAIN_MM, MEDIAN_FROM_DAY, BLEND, SPREAD_TRIM_FROM, SPREAD_LEVEL, MIN_PRECIP, SNOW_CM_PER_MM, SNOW_TEMP, RAIN_TEMP } from './config/thresholds.js';
import { typeCode, snowShare } from './wx.js';
import { dayHours, dayCode, dailyFromHours } from './days.js';
import { SPREAD_MODELS } from './config/sources.js';
import { coord } from './util.js';
import { relHumidity } from './math.js';
import { HOUR_S } from './time.js';

export function spreadUrl(base, lat, lon, days) {
  const p = new URLSearchParams({
    latitude: coord(lat), longitude: coord(lon),
    hourly: 'temperature_2m',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum',
    models: SPREAD_MODELS.join(','),
    timezone: 'auto', timeformat: 'unixtime', forecast_days: String(days),
  });
  return `${base}?${p}`;
}

/** Werte einer Größe aller Modelle an Position i (null = Modell reicht nicht so weit) */
function values(block, name, i) {
  const out = [];
  for (const m of SPREAD_MODELS) {
    const v = block?.[`${name}_${m}`]?.[i];
    if (v != null && Number.isFinite(v)) out.push(v);
  }
  return out;
}

/** Median der Werte (bei gerader Anzahl Mittel der beiden mittleren); null ohne Werte */
export function median(vals) {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** [unten, oben] der Werte; ab SPREAD_TRIM_FROM Werten ohne den äußersten auf jeder Seite */
export function range(vals) {
  if (vals.length < 2) return null;
  const s = [...vals].sort((a, b) => a - b);
  const k = s.length >= SPREAD_TRIM_FROM ? 1 : 0;
  return [s[k], s[s.length - 1 - k]];
}

/** Einstufung eines Tages: 'hi' sicher, 'mid' recht sicher, 'lo' unsicher (rainN von n Modellen mit Regen) */
export const level = (tmaxR, tminR, rainN, n) => levelFor(tmaxR, tminR, n ? rainN / n : 0, n >= SPREAD_LEVEL.rainModels);

/** Einstufung nach Temperaturspanne und Anteil mit Regen (0…1); enough: genug Modelle/Läufe, um beim Regen strittig zu sein */
export function levelFor(tmaxR, tminR, share, enough = true) {
  const spreadT = Math.max(tmaxR ? tmaxR[1] - tmaxR[0] : 0, tminR ? tminR[1] - tminR[0] : 0);
  const { unsure, unsureRain, sure, rainSplit: [lo, hi] } = SPREAD_LEVEL;
  const rainSplit = enough && share > lo && share < hi;
  if (spreadT >= unsure || (spreadT >= unsureRain && rainSplit)) return 'lo';
  if (spreadT <= sure && !rainSplit) return 'hi';
  return 'mid';
}

/**
 * Rohantwort -> { daily: Map(Tageszeit -> {tmax:[lo,hi], tmin:[lo,hi], mid:{tmax,tmin}, nT, rainN, wetN, wetMm, n, level}),
 *   nT: Modelle mit Temperatur (Median); n: Modelle mit Niederschlag; rainN: davon ab SPREAD_RAIN_MM (Einstufung);
 *   wetN: davon ab MIN_PRECIP (Anzeige), wetMm: [kleinste, größte] Menge dieser Modelle oder null
 *                 hourly: Map(Zeit -> [lo,hi]), hourlyMid: Map(Zeit -> Median) }
 */
export function computeSpread(raw) {
  const daily = new Map(), hourly = new Map(), hourlyMid = new Map();
  const d = raw?.daily, h = raw?.hourly;
  (d?.time || []).forEach((t, i) => {
    const tx = values(d, 'temperature_2m_max', i), tn = values(d, 'temperature_2m_min', i), pr = values(d, 'precipitation_sum', i);
    const n = Math.min(tx.length, tn.length);
    if (n < 2) return;
    const tmax = range(tx), tmin = range(tn);
    const rainN = pr.filter((v) => v >= RAIN_MM).length;
    // Mengen der Modelle mit Niederschlag: ganze Spanne, ohne Ausreißer wegzulassen (ein Modell mit viel Regen zählt)
    const wet = pr.filter((v) => v >= MIN_PRECIP);
    daily.set(t, { tmax, tmin, mid: { tmax: median(tx), tmin: median(tn) }, nT: n, rainN, wetN: wet.length,
      wetMm: wet.length ? [Math.min(...wet), Math.max(...wet)] : null, n: pr.length, level: level(tmax, tmin, rainN, pr.length) });
  });
  (h?.time || []).forEach((t, i) => {
    const v = values(h, 'temperature_2m', i), r = range(v);
    if (r) { hourly.set(t, r); hourlyMid.set(t, median(v)); }
  });
  return { daily, hourly, hourlyMid };
}

/** Schneeanteil nach der Temperatur: 1 bis SNOW_TEMP, 0 ab RAIN_TEMP, dazwischen linear */
export const tempSnow = (t) => Math.min(1, Math.max(0, (RAIN_TEMP - t) / (RAIN_TEMP - SNOW_TEMP)));

/**
 * Übergang zur Median-Temperatur (js/config/thresholds.js: BLEND): die letzten blend.hours Stunden vor Tag
 * MEDIAN_FROM_DAY gleiten linear zum Median der Stunde (Gewicht des Medians von 0 bis knapp 1); gefühlte Temperatur
 * und Feuchte folgen, Tiefst- und Höchstwert des Vortags werden so weit, dass die Kurve hineinpasst. Gilt für „Heute“
 * und die Vorschau gleichermaßen (js/view-data.js). Gibt eine Kopie zurück (oder d unverändert).
 */
export function blendRamp(d, sp, blend = BLEND) {
  const t0 = d.daily.time[MEDIAN_FROM_DAY];
  if (!blend.on || !sp?.hourlyMid || t0 == null) return d;
  const hl = d.hourly, ramp = blend.hours * HOUR_S;
  const temp = hl.temp.map((v, k) => {
    const t = hl.time[k], m = t >= t0 - ramp && t < t0 ? sp.hourlyMid.get(t) : null;
    return m == null || v == null ? v : v + (1 - (t0 - t) / ramp) * (m - v);
  });
  if (temp.every((v, k) => v === hl.temp[k])) return d;
  const dl = d.daily, daily = { ...dl, tmax: [...dl.tmax], tmin: [...dl.tmin], feelsMax: dl.feelsMax && [...dl.feelsMax], feelsMin: dl.feelsMin && [...dl.feelsMin] };
  const i = MEDIAN_FROM_DAY - 1, idx = dayHours(d)[i]?.hours.map((x) => x.i).filter((k) => temp[k] != null) || [];
  for (const [k, f, pick] of [['tmax', 'feelsMax', Math.max], ['tmin', 'feelsMin', Math.min]]) {
    if (!idx.length || daily[k][i] == null) continue;
    const v = pick(daily[k][i], ...idx.map((j) => temp[j]));
    if (daily[f]?.[i] != null) daily[f][i] += v - daily[k][i];
    daily[k][i] = v;
  }
  const moved = (k) => temp[k] != null && hl.temp[k] != null && temp[k] !== hl.temp[k];
  const hourly = { ...hl, temp, feels: hl.feels ? hl.feels.map((v, k) => (v != null && moved(k) ? v + temp[k] - hl.temp[k] : v)) : hl.feels,
    rh: hl.rh && hl.dew ? hl.rh.map((v, k) => (moved(k) && hl.dew[k] != null ? Math.round(relHumidity(temp[k], hl.dew[k])) : v)) : hl.rh };
  return { ...d, hourly, daily };
}

/**
 * Vorschau-Daten mit dem Median der Modelle ab Tag MEDIAN_FROM_DAY. Gibt eine Kopie zurück.
 *  - Höchst-/Tiefstwert je Tag: Median der Tageswerte.
 *  - Temperatur je Stunde: Median je Stunde, je Tag so gestreckt, dass die Kurve genau Höchst- und Tiefstwert
 *    erreicht (der Median je Stunde glättet die Spitzen, wenn die Modelle beim Zeitpunkt uneins sind).
 *  - Gefühlte Temperatur: um dieselbe Differenz verschoben; relative Feuchte aus dem Taupunkt neu berechnet.
 *  - Regen oder Schnee: Schneeanteil der Stunde um so viel verschoben, wie die neue Temperatur den Anteil nach
 *    Temperatur (tempSnow) ändert; Schneemenge, Symbol und Tagessymbol folgen.
 * Tage und Stunden ohne Modellvergleich bleiben bei der automatischen Modellwahl. Den Übergang davor macht blendRamp.
 */
export function blendForecast(d, sp) {
  if (!sp || d.daily.time.length <= MEDIAN_FROM_DAY) return d;
  const dl = d.daily, hl = d.hourly;
  const daily = { ...dl, tmax: [...dl.tmax], tmin: [...dl.tmin], feelsMax: [...(dl.feelsMax || [])], feelsMin: [...(dl.feelsMin || [])] };
  const fit = new Set(); // Tage mit Median-Höchst- und -Tiefstwert
  for (let i = MEDIAN_FROM_DAY; i < dl.time.length; i++) {
    const m = sp.daily.get(dl.time[i])?.mid;
    if (!m) continue;
    for (const [k, f] of [['tmax', 'feelsMax'], ['tmin', 'feelsMin']]) {
      if (m[k] == null || daily[k][i] == null) continue;
      if (daily[f][i] != null) daily[f][i] += m[k] - daily[k][i];
      daily[k][i] = m[k];
    }
    if (m.tmax != null && m.tmin != null) fit.add(i);
  }
  const t0 = dl.time[MEDIAN_FROM_DAY];
  const temp = [...hl.temp];
  hl.time.forEach((t, k) => {
    const m = t >= t0 ? sp.hourlyMid?.get(t) : null;
    if (m != null && temp[k] != null) temp[k] = m;
  });
  // Kurve in die Tagesspanne einpassen
  const days = dayHours(d);
  for (const i of fit) {
    const idx = days[i].hours.map((x) => x.i).filter((k) => temp[k] != null);
    const lo = Math.min(...idx.map((k) => temp[k])), hi = Math.max(...idx.map((k) => temp[k]));
    if (!(hi > lo)) continue;
    const f = (daily.tmax[i] - daily.tmin[i]) / (hi - lo);
    for (const k of idx) temp[k] = daily.tmin[i] + (temp[k] - lo) * f;
  }
  // Relative Feuchte passend zur neuen Temperatur: der Taupunkt (Wassergehalt der Luft) bleibt, wie das Modell ihn sagt
  const moved = (k) => temp[k] != null && hl.temp[k] != null && temp[k] !== hl.temp[k];
  const hourly = { ...hl, temp, feels: hl.feels ? hl.feels.map((v, k) => (v != null && moved(k) ? v + temp[k] - hl.temp[k] : v)) : hl.feels,
    rh: hl.rh && hl.dew ? hl.rh.map((v, k) => (moved(k) && hl.dew[k] != null ? Math.round(relHumidity(temp[k], hl.dew[k])) : v)) : hl.rh };
  // Regen oder Schnee passend zur neuen Temperatur
  const wetDays = new Set();
  days.forEach((day, i) => {
    if (i < MEDIAN_FROM_DAY) return;
    for (const { i: k } of day.hours) {
      const mm = hl.precip?.[k], cm = hl.snow?.[k];
      if (!(mm >= MIN_PRECIP) || cm == null || hl.temp[k] == null) continue;
      const shift = tempSnow(temp[k]) - tempSnow(hl.temp[k]);
      if (!shift) continue;
      if (!wetDays.size) { hourly.snow = [...hl.snow]; hourly.code = [...hl.code]; }
      wetDays.add(i);
      hourly.snow[k] = Math.min(1, Math.max(0, snowShare(mm, cm) + shift)) * mm * SNOW_CM_PER_MM;
      hourly.code[k] = typeCode(hl.code[k], mm, hourly.snow[k]);
    }
  });
  const out = { ...d, daily, hourly };
  if (wetDays.size) {
    out.daily = { ...daily, snow: dailyFromHours(out, wetDays, ['snow']).snow, code: [...daily.code] };
    for (const i of wetDays) out.daily.code[i] = dayCode(out, i) ?? out.daily.code[i];
  }
  return out;
}

export const LEVEL_TEXT = { hi: 'sicher', mid: 'recht sicher', lo: 'unsicher' };
export const LEVEL_DETAIL = { hi: 'Wettermodelle einig', mid: 'Wettermodelle weitgehend einig', lo: 'Wettermodelle uneinig' };

/**
 * Spannen je Tag passend zur Anzeige: { tmax:[u,o], tmin:[u,o], level, rainN, wetN, wetMm, n, carried } (computeSpread).
 * Tage, die kaum noch ein Modell erreicht, übernehmen die zuletzt bekannte Unsicherheit
 * (Abstände zum angezeigten Wert). Die Spanne schließt den angezeigten Wert immer ein.
 */
export function daySpreads(daily, sp) {
  if (!sp) return null;
  let last = null;
  return daily.time.map((t, i) => {
    const vx = daily.tmax[i], vn = daily.tmin[i];
    if (vx == null || vn == null) return null;
    const s = sp.daily.get(t);
    let out;
    if (s) {
      out = { ...s, carried: false };
      last = { dxl: vx - s.tmax[0], dxh: s.tmax[1] - vx, dnl: vn - s.tmin[0], dnh: s.tmin[1] - vn, level: s.level };
    } else if (last) {
      out = { tmax: [vx - last.dxl, vx + last.dxh], tmin: [vn - last.dnl, vn + last.dnh], level: last.level, rainN: 0, wetN: 0, wetMm: null, n: 0, carried: true };
    } else return null;
    out.tmax = [Math.min(out.tmax[0], vx), Math.max(out.tmax[1], vx)];
    out.tmin = [Math.min(out.tmin[0], vn), Math.max(out.tmin[1], vn)];
    return out;
  });
}

/**
 * Band je Stunde [u, o] für die Stunden idx eines Tages. Fehlen Stundenwerte der Modelle,
 * wird die Tages-Spanne (ds) als Abstand zur angezeigten Temperatur verwendet.
 */
export function hourBand(hourly, idx, sp, ds) {
  if (!ds) return null;
  // halbe Spanne, gemittelt über Höchst- und Tiefstwert
  const wl = Math.max(0, ((ds.tmax[1] - ds.tmax[0]) / 2 + (ds.tmin[1] - ds.tmin[0]) / 2) / 2);
  return idx.map((k) => {
    const v = hourly.temp[k];
    if (v == null) return null;
    const r = sp?.hourly.get(hourly.time[k]) || [v - wl, v + wl];
    return [Math.min(r[0], v), Math.max(r[1], v)];
  });
}
