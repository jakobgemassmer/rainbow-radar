// Unsicherheit der Vorhersage aus mehreren Wettermodellen (Open-Meteo, ein Aufruf mit "models").
//
// Angezeigt werden die ersten beiden Tage die Werte der automatischen Modellwahl von Open-Meteo
// (kurzfristig fein aufgelöste Modelle). Ab Tag 3 zeigt die Vorschau die Temperatur als Median
// aller Modelle: Die automatische Wahl hängt dort an einem einzelnen Modell (für Deutschland ICON,
// nach ~7 Tagen ECMWF), dessen Ausreißer sonst voll durchschlagen (Beispiel: ICON 13°, die übrigen
// Modelle 0,5–8,7°). Zusätzlich wird verglichen, wie weit die Modelle auseinanderliegen:
//  - Spannbreite von Höchst-/Tiefstwert je Tag und Temperatur je Stunde,
//  - wie viele Modelle an einem Tag Regen (ab SPREAD_RAIN_MM) erwarten,
//  - daraus eine Einstufung: sicher / recht sicher / unsicher.
// Ab SPREAD_TRIM_FROM Modellen bleiben der jeweils höchste und tiefste Wert unberücksichtigt
// (einzelne Ausreißer sollen die Spannbreite nicht aufblähen). Alle Schwellen: js/config/thresholds.js.
import { SPREAD_RAIN_MM as RAIN_MM, MEDIAN_FROM_DAY, SPREAD_TRIM_FROM, SPREAD_LEVEL } from './config/thresholds.js';

export const SPREAD_MODELS = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'jma_seamless', 'ukmo_seamless', 'meteofrance_seamless'];

export function spreadUrl(base, lat, lon, days) {
  const p = new URLSearchParams({
    latitude: (+lat).toFixed(4), longitude: (+lon).toFixed(4),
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

/** Einstufung eines Tages: 'hi' sicher, 'mid' recht sicher, 'lo' unsicher */
export function level(tmaxR, tminR, rainN, n) {
  const spreadT = Math.max(tmaxR ? tmaxR[1] - tmaxR[0] : 0, tminR ? tminR[1] - tminR[0] : 0);
  const share = n ? rainN / n : 0;
  const { unsure, unsureRain, sure, rainSplit: [lo, hi], rainModels } = SPREAD_LEVEL;
  const rainSplit = n >= rainModels && share > lo && share < hi;
  if (spreadT >= unsure || (spreadT >= unsureRain && rainSplit)) return 'lo';
  if (spreadT <= sure && !rainSplit) return 'hi';
  return 'mid';
}

/**
 * Rohantwort -> { daily: Map(Tageszeit -> {tmax:[lo,hi], tmin:[lo,hi], mid:{tmax,tmin}, rainN, n, level}),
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
    daily.set(t, { tmax, tmin, mid: { tmax: median(tx), tmin: median(tn) }, rainN, n: pr.length, level: level(tmax, tmin, rainN, pr.length) });
  });
  (h?.time || []).forEach((t, i) => {
    const v = values(h, 'temperature_2m', i), r = range(v);
    if (r) { hourly.set(t, r); hourlyMid.set(t, median(v)); }
  });
  return { daily, hourly, hourlyMid };
}

/**
 * Vorschau-Daten mit dem Median der Modelle ab Tag MEDIAN_FROM_DAY (Höchst-/Tiefstwert je Tag,
 * Temperatur je Stunde). Die gefühlte Temperatur wird um dieselbe Differenz verschoben. Tage und
 * Stunden ohne Modellvergleich bleiben bei der automatischen Modellwahl. Gibt eine Kopie zurück.
 */
export function blendForecast(d, sp) {
  if (!sp || d.daily.time.length <= MEDIAN_FROM_DAY) return d;
  const dl = d.daily, hl = d.hourly;
  const daily = { ...dl, tmax: [...dl.tmax], tmin: [...dl.tmin], feelsMax: [...(dl.feelsMax || [])], feelsMin: [...(dl.feelsMin || [])] };
  for (let i = MEDIAN_FROM_DAY; i < dl.time.length; i++) {
    const m = sp.daily.get(dl.time[i])?.mid;
    if (!m) continue;
    for (const [k, f] of [['tmax', 'feelsMax'], ['tmin', 'feelsMin']]) {
      if (m[k] == null || daily[k][i] == null) continue;
      if (daily[f][i] != null) daily[f][i] += m[k] - daily[k][i];
      daily[k][i] = m[k];
    }
  }
  const t0 = dl.time[MEDIAN_FROM_DAY];
  const hourly = { ...hl, temp: [...hl.temp], feels: hl.feels ? [...hl.feels] : hl.feels };
  hl.time.forEach((t, k) => {
    const m = t >= t0 ? sp.hourlyMid?.get(t) : null;
    if (m == null || hourly.temp[k] == null) return;
    if (hourly.feels?.[k] != null) hourly.feels[k] += m - hourly.temp[k];
    hourly.temp[k] = m;
  });
  return { ...d, daily, hourly };
}

export const LEVEL_TEXT = { hi: 'sicher', mid: 'recht sicher', lo: 'unsicher' };
export const LEVEL_DETAIL = { hi: 'Modelle einig', mid: 'Modelle weitgehend einig', lo: 'Modelle uneinig' };

/**
 * Spannen je Tag passend zur Anzeige: { tmax:[u,o], tmin:[u,o], level, rainN, n, carried }.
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
      out = { tmax: [vx - last.dxl, vx + last.dxh], tmin: [vn - last.dnl, vn + last.dnh], level: last.level, rainN: 0, n: 0, carried: true };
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
  const wl = Math.max(0, ((ds.tmax[1] - ds.tmax[0]) + (ds.tmin[1] - ds.tmin[0])) / 4);
  return idx.map((k) => {
    const v = hourly.temp[k];
    if (v == null) return null;
    const r = sp?.hourly.get(hourly.time[k]) || [v - wl, v + wl];
    return [Math.min(r[0], v), Math.max(r[1], v)];
  });
}
