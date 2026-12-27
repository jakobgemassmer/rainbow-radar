// Tageseinteilung aus Stundenwerten: Tage (Ortszeit) und Tagesabschnitte
// Nacht 0–6, Vormittag 6–12, Nachmittag 12–18, Abend 18–24.
import { localParts, dayKey, HOUR_S } from './time.js';
import { max, min, mean, sum, pick as vals } from './stats.js';
import { isPrecipCode, dryCode, cloudCode, codeForRate, isSnowy, snowShare, kindOf, kindCode, codeKind, lightCode } from './wx.js';
import { MIN_PRECIP, RAIN_FROM, DROPS_MM, DRY_DAY_FROM, HIRES, LONG_RAIN, SHOWER_SUN } from './config/thresholds.js';
import { DAY_SEGMENTS, DAY_MID_H } from './config/display.js';
import { LIMITS } from './config/sources.js';
import { WMO, DAY, WET_CODES, FEW_CODES, LIGHT_CODES, TO_STEADY, TO_SHOWERS, isThunder, isFog, isFreezing, isCloudCode } from './weathercodes.js';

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

/** Stundenindizes je Tagesabschnitt (SEGMENTS) aus den Stunden eines Tages (dayHours) */
export const segmentHours = (hours) => SEGMENTS.map((seg) => hours.filter((x) => x.h >= seg.from && x.h < seg.to).map((x) => x.i));

/**
 * Stunden von idx ab der laufenden; ist alles vorbei, alle. Was die App über Regen sagt (Symbol, Risiko, Menge), gilt für heute
 * und den laufenden Abschnitt ab jetzt: Gefallener Regen ist keine Vorhersage mehr. An allen anderen Tagen sind es alle.
 */
export function fromNow(d, idx) {
  const rest = idx.filter((k) => k >= (d.hourIndex ?? 0));
  return rest.length ? rest : idx;
}

/** Läuft der Tag day (dayHours) gerade? */
export const isRunning = (d, day) => day.hours.some((x) => x.i === d.hourIndex);

const total = (a, idx) => idx.reduce((s, i) => s + (a?.[i] || 0), 0);
const sumPrecip = (h, idx) => total(h.precip, idx);
/** Schneeanteil der ganzen Menge der Stunden idx */
const shareIn = (h, idx) => snowShare(sumPrecip(h, idx), total(h.snow, idx));

/**
 * Genug Sonne für Schauer (SHOWER_SUN)? Vergleicht die angezeigten Sonnenstunden der Stunden idx am Tag di mit der Zeit
 * zwischen Auf- und Untergang; null: zu wenig Tageslicht, um es zu sagen.
 */
export function sunny(d, di, idx) {
  const h = d.hourly, rise = d.daily.sunrise?.[di], set = d.daily.sunset?.[di];
  const light = (t, k) => (rise && set ? Math.max(0, Math.min(t + HOUR_S, set) - Math.max(t, rise)) : h.isDay[k] === 1 ? HOUR_S : 0);
  const possible = idx.reduce((s, k) => s + light(h.time[k], k), 0);
  if (!h.sunshine || possible < SHOWER_SUN.minH * HOUR_S) return null;
  return total(h.sunshine, idx.map((k) => k + 1)) >= SHOWER_SUN.share * possible; // Sonnenschein steht am Ende der Stunde
}
/** Regen- oder Schneesymbol mit Sonne (Schauer) oder ohne (anhaltend); null: wie der Code es sagt */
const withSun = (code, sun) => (sun == null ? code : (sun ? TO_SHOWERS : TO_STEADY)[code] ?? code);

/**
 * Symbol für mehrere nasse Stunden idx: Regen, Schnee oder beides nach dem Schneeanteil ihrer ganzen Menge (js/wx.js: kindOf);
 * codes: ihre Codes, der wichtigste zuerst. Steht vorn gefrierender Regen, bleibt er – Glatteis geht vor. sun: siehe withSun.
 * „Nieselregen“ oder „Leichter Regen“ sagt die mittlere Menge ihrer nassen Stunden (js/wx.js: lightCode).
 */
function wetCode(d, idx, codes, sun) {
  const share = shareIn(d.hourly, idx), kind = kindOf(share), { mm, hours } = rainOf(d.hourly, idx);
  const code = withSun(isFreezing(codes[0]) ? codes[0] : kind === 'mix' ? DAY.mixed : codes.find((c) => codeKind(c) === kind) ?? kindCode(codes[0], share), sun);
  return hours && (LIGHT_CODES.has(code) || isFreezing(code)) ? lightCode(mm / hours, isFreezing(code)) : code;
}

/** Bringt die Stunde Regen oder Schnee? „Jetzt“ auch, wenn es gerade trocken ist, das Radar ihn aber noch in dieser Stunde
 *  erwartet */
export const isRainHour = (d, i) => isPrecipCode(d.hourly.code[i]) || (i === d.hourIndex && d.hourly.pop?.[i] >= RAIN_FROM);

// Repräsentativer Wettercode einer Stundengruppe: Gewitter vor Niederschlag (häufigster nasser Code) vor „Vereinzelt …“
// (nur jetzt, aus dem Radarabgleich: ein paar Tropfen) vor trockenem Mittel. Eine nasse Stunde genügt – sonst stünde ihr
// Regen über einem trockenen Abschnitt. sun: Sonne im Regensymbol (sunny).
function repCode(d, idx, sun = null) {
  const h = d.hourly;
  const codes = idx.map((i) => h.code[i]).filter((c) => c != null);
  if (!codes.length) return null;
  const storm = codes.filter(isThunder);
  if (storm.length) return Math.max(...storm);
  const wet = idx.filter((i) => WET_CODES.has(h.code[i]) || (!FEW_CODES.has(h.code[i]) && isRainHour(d, i)))
    .map((i) => (WET_CODES.has(h.code[i]) ? h.code[i] : codeForRate(h.precip[i], isSnowy(h.precip[i], h.snow?.[i]))));
  if (wet.length) {
    const cnt = new Map();
    wet.forEach((c) => cnt.set(c, (cnt.get(c) || 0) + 1));
    return wetCode(d, idx, [...cnt.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]).map(([c]) => c), sun);
  }
  const few = codes.filter((c) => FEW_CODES.has(c));
  return few.length ? Math.max(...few) : dryRep(d, idx);
}

// Trockenes Mittel: Nebel, wenn überwiegend, sonst die Stufe der mittleren Bewölkung (%) der Stunden ohne Nebel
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
 * Tagessymbol passend zu den Abschnitten ab DRY_DAY_FROM Uhr (die Nacht davor zählt nicht, ihr Regen steht im Abschnitt
 * „Nacht“), heute ab jetzt: Gewitter oder Niederschlag, wenn ein Abschnitt es zeigt (dann der Code des nassesten), sonst das
 * trockene Mittel. Regnet es heute nur noch im Rest der laufenden Nacht, zeigt der Tag diesen Regen, ohne Sonne: Sonst stünde
 * „Sonne und Wolken“ neben ihrem Risiko (js/rain.js: rainRisk). Kommt noch Regen und fällt am Tag viel über viele Stunden,
 * heute samt den vergangenen, heißt er „Dauerregen“ (LONG_RAIN); Sonne zeigt das Regensymbol nur mit genug Sonnenstunden
 * (sunny). Ohne Stundenwerte null (dann bleibt der Tageswert von Open-Meteo).
 */
export function dayCode(d, di) {
  const day = dayHours(d)[di];
  if (!day?.hours.length) return null;
  const left = fromNow(d, day.hours.map((x) => x.i)), open = day.hours.slice(-left.length);
  const byDay = (list) => list.filter((x) => x.h >= DRY_DAY_FROM), hours = byDay(open).length ? byDay(open) : open, idx = hours.map((x) => x.i);
  const codes = (list) => segmentHours(list).filter((seg) => seg.length).map((seg) => ({ code: repCode(d, seg), mm: sumPrecip(d.hourly, seg) }));
  const ofDay = codes(hours), night = hours.length < open.length && isRunning(d, day) && !ofDay.some((s) => isPrecipCode(s.code));
  const coded = night ? codes(open) : ofDay;
  const storm = coded.filter((s) => isThunder(s.code));
  if (storm.length) return Math.max(...storm.map((s) => s.code));
  const wet = coded.filter((s) => WET_CODES.has(s.code)).sort((a, b) => b.mm - a.mm || b.code - a.code);
  if (!wet.length) return coded.find((s) => FEW_CODES.has(s.code))?.code ?? dryRep(d, idx);
  const code = wetCode(d, night ? left : idx, wet.map((s) => s.code), !night && (sunny(d, di, left) ?? false)), whole = byDay(day.hours).map((x) => x.i), rain = rainOf(d.hourly, whole);
  if (isFreezing(code)) return code;
  // War es erst Regen und kommt jetzt Schnee (oder umgekehrt), ist es weder „Dauerregen“ noch „Anhaltender Schneefall“
  const long = rain.mm >= LONG_RAIN.mm && rain.hours >= LONG_RAIN.hours && kindOf(shareIn(d.hourly, whole)) === codeKind(code);
  return (long && DAY[codeKind(code)]?.[+(rain.mm >= LONG_RAIN.darkMm)]) || code;
}

/** „Gewitter möglich“ neben dem Symbol code der Stunden idx: Risiko und Luftschichtung geben es her, für das Symbol reicht
 *  es aber nicht (js/settle.js: storm) */
export const maybeStorm = (h, idx, code) => !isThunder(code) && idx.some((i) => h.storm?.[i] > 0);
/** Gewitterstufe zum Risiko (%): unter HIRES.stormShare keine */
export const stormAt = (level, pop) => (pop == null || pop >= HIRES.stormShare * 100 ? level : 0);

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


/** Kennzahlen für eine Liste von Stundenindizes; sun: Sonne im Regensymbol (sunny) */
export function aggregate(d, idx, sun = null) {
  const h = d.hourly;
  if (!idx.length) return null;
  const winds = idx.map((i) => h.wind[i]);
  return {
    code: repCode(d, idx, sun),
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

/** Niederschlag der Stunden idx: { mm, cm, hours } */
const rainOf = (h, idx) => ({ mm: round(sumPrecip(h, idx), PRECIP_DIGITS), cm: round(total(h.snow, idx), SNOW_DIGITS), hours: idx.filter((k) => h.precip[k] >= MIN_PRECIP).length });
/** Niederschlag eines Tages ab jetzt (fromNow): { mm, cm, hours }; daily: seine Tageswerte (dailyFromHours) */
export function rainLeft(d, daily, i) {
  const idx = dayHours(d)[i].hours.map((x) => x.i), left = fromNow(d, idx);
  if (left.length === idx.length) return { mm: daily.precip?.[i], cm: daily.snow?.[i], hours: daily.precipHours?.[i] };
  return rainOf(d.hourly, left);
}

/** Vier Tagesabschnitte für Tag di; past=true, wenn Abschnitt schon vorbei ist. Symbol, Risiko und Menge des laufenden Abschnitts
 *  gelten ab jetzt (fromNow), Temperatur und Wind für den ganzen */
export function daySegments(d, di) {
  const day = dayHours(d)[di];
  if (!day) return [];
  const nowTs = Date.now() / 1000, risk = d.daily.segPop?.[di];
  return segmentHours(day.hours).map((idx, j) => {
    const left = fromNow(d, idx), agg = aggregate(d, idx);
    if (agg) {
      const { code, pop, precip, snow } = aggregate(d, left, sunny(d, di, left));
      Object.assign(agg, { code, pop: risk ? risk[j] : pop, precip, snow }); // Risiko des Abschnitts: js/rain.js (rainRisk)
    }
    const lastT = idx.length ? d.hourly.time[idx[idx.length - 1]] + HOUR_S : 0;
    return { ...SEGMENTS[j], idx, agg, past: lastT <= nowTs };
  });
}

/** Tropfen eines Tages (0–3): genau dann, wenn das Tagessymbol Niederschlag zeigt, so viele wie zur Menge passen (heute ab jetzt) */
export function dayDrops(daily, i) {
  const mm = daily.left?.[i]?.mm ?? daily.precip[i] ?? 0;
  return isPrecipCode(daily.code[i]) ? 1 + (mm >= DROPS_MM.two) + (mm >= DROPS_MM.three) : 0;
}

// Werte, die „jetzt“ als Augenblickswert hat (current, letzte 15 min) und die Stundenspalte als Stundenwert.
// Beide sind Modellwerte aus verschiedenen Reihen und weichen oft um 0–2 °C bzw. einige km/h voneinander ab.
const NOW_FIELDS = ['temp', 'feels', 'rh', 'dew', 'cloud', 'wind', 'windDir', 'gust', 'pressure'];
// Tageswerte, die „jetzt“ einschließen müssen: Wert, Höchst-, Tiefstwert (Wind und Böen nur Höchstwert)
const NOW_DAY = [['temp', 'tmax', 'tmin'], ['feels', 'feelsMax', 'feelsMin'], ['wind', 'windMax'], ['gust', 'gustMax']];
/**
 * Stundenspalte „Jetzt“ mit den Augenblickswerten (current) – so zeigen Kopf, Stundenleiste, Stundendetail,
 * Diagramm und Kacheln für „Jetzt“ dieselbe Zahl. Höchst- und Tiefstwert (auch gefühlt) sowie stärkster Wind
 * und stärkste Böe des Tages schließen „jetzt“ ein. Die berechneten Hinweise lesen dieselben Daten
 * (js/view-data.js). Liefert ein neues Objekt (d bleibt unverändert) oder d selbst.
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
