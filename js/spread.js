// Unsicherheit der Vorhersage und Median der Temperatur ab Tag 3.
//
// Angezeigt werden die ersten beiden Tage die Temperaturen der automatischen Modellwahl von Open-Meteo
// (kurzfristig fein aufgelöste Modelle). Ab Tag MEDIAN_FROM_DAY (Index ab heute = 0, js/config/thresholds.js)
// zeigt die Vorschau den Median: Die automatische Wahl hängt dort an einem einzelnen Modell (für Deutschland ICON,
// nach ~7 Tagen ECMWF), dessen Ausreißer sonst voll durchschlagen (Beispiel: ICON 13°, die übrigen Modelle 0,5–8,7°).
//
// Median, Spannen und Regenrisiko kommen aus dem Ensemble (js/ensemble.js). Fehlt es, treten einzelne Wettermodelle
// (SPREAD_MODELS, ein Aufruf mit "models") an seine Stelle: jedes Modell zählt wie ein Dienst mit einem Lauf, alles
// Weitere ist dieselbe Rechnung (js/runs.js) – so ändern sich nur die Werte, nicht die Regeln, wenn das Ensemble eintrifft.
import { MEDIAN_FROM_DAY, BLEND, MIN_PRECIP, SPREAD_LEVEL, SPREAD_RAIN_MODELS } from './config/thresholds.js';
import { dayHours, dayDrops } from './days.js';
import { withTemps, copyDayTemps, setDayTemp, widenDay } from './temps.js';
import { SPREAD_MODELS } from './config/sources.js';
import { coord, finite as num } from './util.js';
import { HOUR_S } from './time.js';
import { fromHourStart, validTimes } from './runs.js';
import { reduceFamilies, ensembleSpread, levelFor } from './ensemble.js';

export function spreadUrl(base, lat, lon, days) {
  const p = new URLSearchParams({
    latitude: coord(lat), longitude: coord(lon),
    hourly: 'temperature_2m,precipitation',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum', // Tageswerte je Modell: nur für das Repo „Rainbow Radar Messung“
    models: SPREAD_MODELS.join(','),
    timezone: 'auto', timeformat: 'unixtime', forecast_days: String(days),
  });
  return `${base}?${p}`;
}

/** Antwort mehrerer Modelle -> Kennzahlen wie beim Ensemble (js/ensemble.js: reduceEnsemble), Regen ab SPREAD_RAIN_MODELS Modellen */
export function reduceSpread(raw) {
  const h = raw?.hourly;
  if (!validTimes(h?.time)) return null;
  const col = (name, m) => { const a = h[`${name}_${m}`]; return Array.isArray(a) && a.length === h.time.length && a.some((v) => num(v) != null) ? a : null; };
  const fams = SPREAD_MODELS.map((m) => [col('temperature_2m', m), col('precipitation', m)]).filter(([temp, precip]) => temp && precip)
    .map(([temp, precip]) => ({ runs: [{ temp: temp.map(num), precip: fromHourStart(precip, h.time) }] }));
  const e = reduceFamilies(fams, raw), few = (n) => n < SPREAD_RAIN_MODELS;
  if (!e) return null;
  for (const key of ['p', 'mean', 'heavy']) e.hours[key] = e.hours[key].map((v, i) => (few(e.hours.n[i]) ? null : v));
  e.days = e.days.map((d) => (few(d.models) ? { ...d, p: null, day: { n: d.day.n, p: null }, wetSpan: null, wetMid: null, segs: d.segs.map(({ n }) => ({ n, p: null, mid: null })) } : d));
  return e;
}

/** Antwort mehrerer Modelle -> Spannen, Median und Kennzahlen (js/ensemble.js: ensembleSpread) oder null */
export function computeSpread(raw) {
  const e = reduceSpread(raw);
  return e && ensembleSpread(e);
}

/** Median der Werte (bei gerader Anzahl Mittel der beiden mittleren); null ohne Werte */
export function median(vals) {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export { tempSnow } from './temps.js'; // das Repo „Rainbow Radar Messung“ holt es hier ab (tests/messung.test.mjs)

/**
 * Übergang zur Median-Temperatur (js/config/thresholds.js: BLEND): die letzten blend.hours Stunden vor Tag
 * MEDIAN_FROM_DAY gleiten linear zum Median der Stunde (Gewicht des Medians von 0 bis knapp 1); gefühlte Temperatur
 * und Taupunkt folgen, Tiefst- und Höchstwert des Vortags werden so weit, dass die Kurve hineinpasst. Gilt für „Heute“
 * und die Vorschau gleichermaßen (js/view-data.js). Gibt eine Kopie zurück (oder d unverändert).
 */
export function blendRamp(d, sp, blend = BLEND) {
  const t0 = d.daily.time[MEDIAN_FROM_DAY];
  if (!blend.on || !sp?.hourlyMid || !sp.daily.get(t0)) return d;
  const hl = d.hourly, ramp = blend.hours * HOUR_S;
  const temp = hl.temp.map((v, k) => {
    const t = hl.time[k], m = t >= t0 - ramp && t < t0 ? sp.hourlyMid.get(t) : null;
    return m == null || v == null ? v : v + (1 - (t0 - t) / ramp) * (m - v);
  });
  if (temp.every((v, k) => v === hl.temp[k])) return d;
  const daily = copyDayTemps(d.daily);
  const i = MEDIAN_FROM_DAY - 1, idx = dayHours(d)[i]?.hours.map((x) => x.i).filter((k) => temp[k] != null) || [];
  widenDay(daily, i, idx.map((j) => temp[j]));
  return { ...d, hourly: withTemps(hl, temp, 'rh'), daily };
}

/**
 * Vorschau-Daten mit dem Median der Modelle ab Tag MEDIAN_FROM_DAY. Gibt eine Kopie zurück.
 *  - Höchst-/Tiefstwert je Tag: Median der Tageswerte.
 *  - Temperatur je Stunde: Median je Stunde, je Tag so gestreckt, dass die Kurve genau Höchst- und Tiefstwert
 *    erreicht (der Median je Stunde glättet die Spitzen, wenn die Modelle beim Zeitpunkt uneins sind).
 *  - Gefühlte Temperatur und Taupunkt folgen, die relative Feuchte bleibt (js/temps.js); Regen: js/rain.js.
 * Tage ohne Median bleiben bei der automatischen Modellwahl. Den Übergang davor macht blendRamp.
 */
export function blendForecast(d, sp) {
  if (!sp || d.daily.time.length <= MEDIAN_FROM_DAY) return d;
  const dl = d.daily, hl = d.hourly;
  const daily = copyDayTemps(dl);
  const temp = [...hl.temp], days = dayHours(d);
  for (let i = MEDIAN_FROM_DAY; i < dl.time.length; i++) {
    const m = sp.daily.get(dl.time[i])?.mid;
    if (m?.tmax == null || m.tmin == null) continue; // ganzer Tag oder gar nicht: Stunden und Tageswerte aus einer Quelle
    setDayTemp(daily, i, 'tmax', m.tmax);
    setDayTemp(daily, i, 'tmin', m.tmin);
    const idx = days[i].hours.map((x) => x.i).filter((k) => temp[k] != null);
    for (const k of idx) temp[k] = sp.hourlyMid?.get(hl.time[k]) ?? temp[k];
    // Kurve in die Tagesspanne einpassen
    const lo = Math.min(...idx.map((k) => temp[k])), hi = Math.max(...idx.map((k) => temp[k]));
    if (!(hi > lo)) continue;
    const f = (m.tmax - m.tmin) / (hi - lo);
    for (const k of idx) temp[k] = m.tmin + (temp[k] - lo) * f;
  }
  return { ...d, daily, hourly: withTemps(hl, temp, 'rh') };
}

export const LEVEL_TEXT = { hi: 'sicher', mid: 'recht sicher', lo: 'unsicher' };
export const LEVEL_DETAIL = { hi: 'Wettermodelle einig', mid: 'Wettermodelle weitgehend einig', lo: 'Wettermodelle uneinig' };

/** Spanne, bis zum angezeigten Wert v erweitert */
const upTo = ([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)];

const LEVELS = Object.keys(LEVEL_TEXT); // von einig bis uneinig
/** Einigkeit nach Temperatur und Risiko (level) mit der Spanne der Regenmenge rain (mm, null: trockener Tag): siehe SPREAD_LEVEL */
function withRainLevel(level, rain) {
  const { gapMm, factor: [some, much] } = SPREAD_LEVEL, at = LEVELS.indexOf(level);
  if (!rain || rain[1] - rain[0] < gapMm) return level;
  const times = rain[1] / Math.max(MIN_PRECIP, rain[0]);
  return times < some ? level : LEVELS[times < much ? Math.max(at, 1) : Math.min(at + 1, LEVELS.length - 1)];
}

/**
 * Spannen je Tag passend zur Anzeige: { tmax: [u, o], tmin: [u, o], rain, level, ens, carried }; rain: Menge des ganzen Tages
 * [u, o] in mm, nur an Regentagen, sonst null. Heute und morgen zeigt die App nicht den Median (fein aufgelöstes Modell,
 * Stationsvorhersage, Messwert): Die Spanne reicht dann bis zum angezeigten Wert, und die Einigkeit folgt aus dieser Breite –
 * sonst stünde „7°“ neben „8 bis 11°“ oder „einig“ neben einem Wert, den kaum ein Lauf erreicht. Auch das Regenrisiko ist das
 * angezeigte. Tage, die kaum noch ein Modell erreicht, übernehmen die letzte Spanne (carried), um den angezeigten Wert gelegt.
 */
export function daySpreads(daily, sp) {
  if (!sp) return null;
  let last = null;
  return daily.time.map((t, i) => {
    const s = sp.daily.get(t) ?? last;
    if (!s || daily.tmax[i] == null || daily.tmin[i] == null) return null;
    last = s;
    const own = sp.daily.has(t), around = (key) => (own ? upTo(s[key], daily[key][i]) : s[key].map((x) => x + daily[key][i] - s.mid[key]));
    const tmax = around('tmax'), tmin = around('tmin'), pop = daily.popMax?.[i], mm = daily.precip?.[i];
    const rain = own && mm >= MIN_PRECIP && dayDrops(daily, i) && s.ens.wetSpan ? upTo(s.ens.wetSpan, mm) : null;
    const level = pop == null ? levelFor(tmax, tmin, s.ens.p, s.ens.models >= SPREAD_LEVEL.rainModels) : levelFor(tmax, tmin, pop / 100);
    return { tmax, tmin, rain, level: withRainLevel(level, rain), ens: own ? s.ens : null, carried: !own };
  });
}

/**
 * Band je Stunde [u, o] für die Stunden idx eines Tages, bis zur angezeigten Temperatur erweitert wie die Spanne des
 * Tages (daySpreads). Fehlen Stundenwerte der Modelle, gilt die halbe Spanne des Tages (ds) zu beiden Seiten.
 */
export function hourBand(hourly, idx, sp, ds) {
  if (!ds) return null;
  // halbe Spanne, gemittelt über Höchst- und Tiefstwert
  const half = ((ds.tmax[1] - ds.tmax[0]) / 2 + (ds.tmin[1] - ds.tmin[0]) / 2) / 2;
  return idx.map((k) => {
    const v = hourly.temp[k], r = sp?.hourly.get(hourly.time[k]);
    if (v == null) return null;
    return r ? upTo(r, v) : [v - half, v + half];
  });
}
