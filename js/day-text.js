// Tagesfazit im Wetterkopf: ein bis zwei kurze Sätze aus denselben Stunden, die „Heute“ darunter zeigt (js/view-data.js).
// Zuerst das Wichtigste: Was fällt vom Himmel und bis wann, sonst Nebel, sonst der Himmel. Dahinter Zusätze nach Wichtigkeit;
// die Ansicht zeigt so viele davon, wie in zwei Zeilen passen (js/ui-today.js: fitHero).
import * as U from './units.js';
import { localParts, dayKey, HOUR_S } from './time.js';
import { max, mean, pick } from './stats.js';
import { isRainHour, dayHours, todayIndex, sunny } from './days.js';
import { WMO, MOSTLY_CLOUDY, DRIZZLE_CODES, isThunder, isFog, isFreezing, isCloudCode, SNOW_CODES } from './weathercodes.js';
import { cloudCode, isPrecipCode, isHeavy, snowShare, kindOf } from './wx.js';
import { UV_LEVEL, DAY_TEXT as T } from './config/thresholds.js';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Zahl und Einheit bzw. „Uhr“ nicht trennen */
const glue = (s) => s.replace(/(\d) (?=\D)/g, '$1\u00a0');

const snowDepth = (cm) => (U.precipUnit() === 'in' ? `${U.fmtNum(U.cmToIn(cm), 1)} in` : `${U.fmtNum(Math.round(cm))} cm`);
const rainSum = (mm) => (U.precipUnit() === 'in' ? U.precip(mm) : `${U.fmtNum(Math.round(mm))} mm`);

/** Tageszeit einer Uhrzeit am nächsten Tag */
const partOf = (h) => T.parts.find((p) => h < p.to).name;

/** „etwa 13 Uhr“, „heute Nacht“, „morgen früh“ … für den Zeitpunkt t (Beginn einer Stunde) */
function when(t, now, tz) {
  const h = localParts(t, tz).h, today = dayKey(t, tz) === dayKey(now, tz);
  if (today) return `etwa ${h} Uhr`;
  if (h === 0 && t - now < T.nightH * HOUR_S) return 'Mitternacht';
  if (h < T.nightTo && t - now < T.nightH * HOUR_S) return `etwa ${h} Uhr nachts`;
  return `morgen ${partOf(h)}`;
}

/** Niederschläge der nächsten Stunden: [{ a, b }] (b: erste trockene Stunde), kurze Lücken (T.gapH) zählen dazu */
function events(d, idx) {
  const out = [];
  for (const i of idx) {
    if (!isRainHour(d, i)) continue;
    const last = out.at(-1);
    if (last && i - last.b <= T.gapH) last.b = i + 1;
    else out.push({ a: i, b: i + 1 });
  }
  return out;
}

/** Was fällt: Wort samt Stärke, Menge */
function describe(d, { a, b }, code = null) {
  const h = d.hourly, idx = Array.from({ length: b - a }, (_, k) => a + k).filter((i) => isRainHour(d, i));
  const codes = idx.map((i) => h.code[i]);
  if (code != null && isPrecipCode(code)) codes.unshift(code);
  const sum = (k) => idx.reduce((s, i) => s + (h[k]?.[i] || 0), 0), mm = sum('precip'), cm = sum('snow');
  const kind = kindOf(snowShare(mm, cm)), snow = kind === 'snow' || (!mm && codes.some((c) => SNOW_CODES.has(c)));
  const heavy = idx.some((i) => isHeavy(h.precip[i] || 0, snow)), top = max(pick(h.precip, idx)) || 0;
  const storm = codes.some(isThunder);
  const word = storm ? 'Gewitter' : codes.some(isFreezing) ? 'gefrierender Regen' : kind === 'mix' ? 'Regen und Schnee'
    : snow ? (cm < T.snowCm ? 'leichter Schneefall' : 'Schnee')
      : codes.every((c) => DRIZZLE_CODES.has(c)) ? 'Nieselregen' : heavy && b - a <= 2 ? 'starker Regen' : top < T.lightMm ? 'leichter Regen' : 'Regen';
  return { word, mm, cm, snow, heavy, storm, ice: codes.some(isFreezing), gust: max(pick(h.gust, idx)) || 0 };
}

/** Zusätze zum Niederschlag: Menge, Glätte, Böen */
function extras(e, now, end, tz) {
  const out = [], gust = e.gust >= T.gustKmh ? `Böen um ${U.wind(Math.round(e.gust / T.gustStep) * T.gustStep)}` : '';
  if (e.storm) { if (e.heavy || gust) out.push(`Dazu ${[e.heavy ? 'Starkregen' : '', gust].filter(Boolean).join(' und ')}.`); return out; }
  const until = dayKey(end, tz) !== dayKey(now, tz) ? 'Bis morgen' : 'Insgesamt';
  if (e.snow && e.cm >= T.snowCm) out.push(`Rund ${snowDepth(e.cm)} Neuschnee.`);
  else if (!e.snow && e.mm >= T.sumMm) out.push(`${until} etwa ${rainSum(e.mm)}.`);
  if (e.ice || (e.snow && e.cm >= T.snowCm)) out.push('Straßen werden glatt.');
  if (gust) out.push(`${gust}.`);
  return out;
}

/** Himmel der Stunden idx als Stufe (WMO-Code der mittleren Bewölkung; Nebelstunden zählen nicht) */
function sky(d, idx) {
  const dry = idx.filter((i) => isCloudCode(d.hourly.code[i])), c = mean(pick(d.hourly.cloud, dry.length ? dry : idx));
  return c == null ? null : cloudCode(c);
}
const isSunny = (c) => c === WMO.clear || c === WMO.mostlyClear;
const isGrey = (c) => c === WMO.overcast || c === MOSTLY_CLOUDY;

/** „Morgen wieder sonnig bis 25°.“ */
function tomorrow(d, ti, skyNow) {
  const i = ti + 1, code = d.daily.code?.[i], hi = d.daily.tmax?.[i];
  if (code == null || hi == null) return '';
  const what = isThunder(code) ? 'Gewitter' : isPrecipCode(code) ? (SNOW_CODES.has(code) ? 'Schnee' : 'Regen')
    : isFog(code) ? 'Nebel' : isSunny(code) ? `${isSunny(skyNow) ? 'wieder ' : ''}sonnig` : isGrey(code) ? 'viele Wolken' : 'Sonne und Wolken';
  return `Morgen ${what} bis ${U.temp(hi)}.`;
}

/** Satz zum trockenen Himmel (ohne Regen in den nächsten T.aheadH Stunden) */
function drySky(d, ti, idx, now, tz) {
  const h = d.hourly, hour = localParts(now, tz).h, s = d.hourIndex, set = d.daily.sunset?.[ti];
  const today = idx.filter((i) => dayKey(h.time[i], tz) === dayKey(now, tz)), light = today.filter((i) => h.isDay[i] === 1);
  const out = [];
  if (isFog(h.code[s])) {
    const end = idx.find((i) => !isFog(h.code[i]) && !isFog(h.code[i + 1]));
    const after = end == null ? null : sky(d, idx.filter((i) => i >= end && i < end + T.skyH));
    out.push(end == null ? 'Den ganzen Tag Nebel, aber trocken.'
      : `Nebel bis ${when(h.time[end], now, tz)}, danach ${h.isDay[end] !== 1 ? 'trocken' : isSunny(after) ? 'scheint die Sonne' : isGrey(after) ? 'grau, aber trocken' : 'zeigt sich die Sonne'}.`);
    out.push(tomorrow(d, ti, null));
    return out;
  }
  // Abend und Nacht: die Nacht und morgen
  if (light.length < 2 || (set && now > set)) {
    // vor Sonnenaufgang gehört der ganze Tag noch dazu
    const early = hour < T.nightTo && light.length > 2;
    const night = idx.filter((i) => h.isDay[i] !== 1 && h.time[i] - now < T.nightH * HOUR_S), c = sky(d, night.length ? night : idx);
    const what = isSunny(c) ? 'Klare' : isGrey(c) ? 'Bewölkte' : 'Teils klare';
    out.push(`${what}, trockene Nacht.`);
    if (early) { const day = sky(d, light); out.push(isSunny(day) ? 'Der Tag wird sonnig.' : isGrey(day) ? 'Der Tag bleibt grau, aber trocken.' : 'Am Tag Sonne und Wolken.'); }
    else out.push(tomorrow(d, ti, sky(d, light.length ? light : idx)));
    return out;
  }
  const c = sky(d, light), late = hour >= T.lateH, span = hour < T.earlyH ? 'Den ganzen Tag' : late ? 'Bis zum Abend' : 'Weiter';
  const sun = sunny(d, ti, light);
  out.push(isSunny(c) ? `${span} ${late || hour < T.earlyH ? 'Sonne' : 'viel Sonne'}, es bleibt trocken.`
    : isGrey(c) ? `${span} ${sun ? 'viele Wolken, kaum Sonne' : 'grau'}, aber trocken.` : hour < T.nightTo ? 'Heute Sonne und Wolken, es bleibt trocken.' : 'Sonne und Wolken im Wechsel, es bleibt trocken.');
  const uv = max(pick(h.uv, light));
  if (uv >= UV_LEVEL.veryHigh) out.push('Mittags ist die UV-Strahlung sehr hoch.');
  const gust = max(pick(h.gust, light));
  if (gust >= T.gustKmh) out.push(`Böen um ${U.wind(Math.round(gust / T.gustStep) * T.gustStep)}.`);
  out.push(tomorrow(d, ti, c));
  return out;
}

/**
 * Tagesfazit: [Hauptsatz, Zusatz, …] nach Wichtigkeit.
 * @param d   Daten von „Heute“ (ctx.today.data)
 * @param now Zeit (s)
 */
export function dayText(d, now = Date.now() / 1000) {
  const h = d.hourly, tz = d.tz, s = d.hourIndex, ti = todayIndex(d, now);
  const idx = Array.from({ length: Math.max(0, Math.min(h.time.length, s + T.aheadH) - s) }, (_, k) => s + k);
  if (!idx.length) return [];
  const list = events(d, idx), first = list[0], wetNow = isPrecipCode(d.current.code);
  const out = [];
  if (wetNow || (first && first.a === s && h.precip[s] > 0)) {
    const e = first && first.a <= s + 1 ? { ...first, a: s } : { a: s, b: s + 1 }, x = describe(d, e, d.current.code);
    const lastHour = idx.at(-1) + 1, end = h.time[Math.min(e.b, h.time.length - 1)], hour = localParts(now, tz).h;
    const open = e.b >= lastHour, today = dayKey(end, tz) === dayKey(now, tz);
    out.push(open ? `${cap(x.word)} ${hour < T.lateH ? 'den ganzen Tag' : 'bis morgen und länger'}.`
      : `${cap(x.word)} bis ${when(end, now, tz)}${list[1] ? ', später wieder' : ', danach trocken'}.`);
    out.push(...extras(x, now, end, tz));
    if (today || !out[1]) out.push(list[1] ? '' : tomorrow(d, ti, null));
  } else if (first) {
    const x = describe(d, first), start = h.time[first.a], end = h.time[Math.min(first.b, h.time.length - 1)], open = first.b > idx.at(-1);
    const today = dayKey(start, tz) === dayKey(now, tz), from = when(start, now, tz);
    const until = open ? '' : ` bis ${when(end, now, tz)}`;
    const short = first.b - first.a <= 1;
    out.push(today || start - now < T.nightH * HOUR_S
      ? `Noch trocken, ${short ? 'gegen' : 'ab'} ${from.startsWith('morgen') ? from : from.replace('etwa ', short ? '' : 'etwa ')} ${x.word}${short ? '' : until}.`
      : `Heute trocken, ${from} ${x.word}.`);
    out.push(...extras(x, now, end, tz));
  } else {
    out.push(...drySky(d, ti, idx, now, tz));
  }
  return out.filter(Boolean).map(glue);
}

/** Höchst- und Tiefstwert von heute (Wetterkopf) */
export function dayRange(d, now = Date.now() / 1000) {
  const i = todayIndex(d, now);
  return dayHours(d)[i] ? { hi: d.daily.tmax?.[i], lo: d.daily.tmin?.[i] } : { hi: null, lo: null };
}
