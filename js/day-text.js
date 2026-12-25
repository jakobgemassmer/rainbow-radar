// Tagesfazit im Wetterkopf: ein Urteil über den ganzen Tag aus denselben Stunden, die „Heute“ darunter zeigt (js/view-data.js):
// wie der Himmel überwiegend ist, wann am Tag etwas fällt, was sonst auffällt. Was gerade fällt und wann es aufhört, sagt
// „Regen in X Minuten“ (js/rain-soon.js) – hier stehen nur Tageszeiten, keine Uhrzeiten.
// Der erste Satz ist das Fazit, die übrigen folgen nach Wichtigkeit; die Ansicht zeigt so viele, wie in zwei Zeilen passen
// (js/ui-today.js: fitHero).
import * as U from './units.js';
import { localParts, HOUR_S } from './time.js';
import { max, min, mean, pick } from './stats.js';
import { isRainHour, dayHours, todayIndex, sunny } from './days.js';
import { CLOUD_CODES, DRIZZLE_CODES, isThunder, isFog, isFreezing, isCloudCode, SNOW_CODES } from './weathercodes.js';
import { cloudCode, isPrecipCode, isHeavy, snowShare, kindOf } from './wx.js';
import { UV_LEVEL, LONG_RAIN, DAY_TEXT as T } from './config/thresholds.js';

/** Zahl und Einheit nicht trennen */
const glue = (s) => s.replace(/(\d) (?=\D)/g, '$1\u00a0');
const snowDepth = (cm) => (U.precipUnit() === 'in' ? `${U.fmtNum(U.cmToIn(cm), 1)} in` : `${U.fmtNum(Math.round(cm))} cm`);
const rainSum = (mm) => (U.precipUnit() === 'in' ? U.precip(mm) : `${U.fmtNum(Math.round(mm))} mm`);
const hourOf = (d, i) => localParts(d.hourly.time[i], d.tz).h;
const part = (h) => T.parts.find((p) => h < p.to);

// ---------- Himmel ----------

/** Wörter je Stufe der Bewölkung (CLOUD_CODES), am Tag und in der Nacht */
const DAY_SKY = ['sonnig', 'überwiegend sonnig', 'mal Sonne, mal Wolken', 'viele Wolken, wenig Sonne', 'überwiegend bedeckt'];
const NIGHT_SKY = ['klar', 'überwiegend klar', 'teils bewölkt', 'stark bewölkt', 'bedeckt'];
/** Kurz, für „erst …, später …“ und neben Regen */
const SHORT_SKY = ['sonnig', 'sonnig', 'Sonne und Wolken', 'viele Wolken', 'bedeckt'];

/** Stufe 0–4 der mittleren Bewölkung; Nebel- und Regenstunden zählen mit ihrer Bewölkung */
function sky(d, idx) {
  const c = mean(pick(d.hourly.cloud, idx));
  return c == null ? null : CLOUD_CODES.indexOf(cloudCode(c));
}

/** Satzteil zum Himmel: { text, wet: kürzer neben Regen, dry: Zusatz, wenn nichts fällt } */
function skyPhrase(d, idx, night) {
  const h = d.hourly, light = night ? idx : idx.filter((i) => h.isDay[i] === 1), use = light.length ? light : idx, k = sky(d, use);
  const fog = use.filter((i) => isFog(h.code[i]));
  if (k == null) return { text: '', dry: 'trocken' };
  if (fog.length >= T.fogH) {
    if (fog.length > use.length / 2) return { text: night ? 'neblig' : 'trüb durch Nebel', dry: 'aber trocken' };
    const after = use.filter((i) => i > fog.at(-1)), a = after.length ? sky(d, after) : null;
    if (night || fog[0] - use[0] > T.gapH) return { text: `${(night ? NIGHT_SKY : DAY_SKY)[k]}, ${part(hourOf(d, fog[0])).at} Nebel` };
    return { text: a == null ? 'neblig' : `erst Nebel, später ${SHORT_SKY[a]}` };
  }
  if (!night && use.length >= T.trendH) {
    const half = Math.floor(use.length / 2), a = sky(d, use.slice(0, half)), b = sky(d, use.slice(half));
    if (Math.abs(a - b) >= T.trendSteps && SHORT_SKY[a] !== SHORT_SKY[b]) return { text: `erst ${SHORT_SKY[a]}, später ${SHORT_SKY[b]}` };
  }
  return { text: (night ? NIGHT_SKY : DAY_SKY)[k], wet: !night && (k === 2 || k === 3) ? SHORT_SKY[k] : undefined, dry: k <= 1 ? 'und trocken' : k === 2 ? 'es bleibt trocken' : 'aber trocken' };
}

// ---------- Niederschlag ----------

/** Niederschläge der Stunden idx: [{ a, b }] (b: erste trockene Stunde), kurze Lücken (T.gapH) zählen dazu */
function events(d, idx) {
  const out = [];
  for (const i of idx) {
    if (!isRainHour(d, i)) continue;
    const last = out.at(-1);
    if (last && i - last.b < T.gapH) last.b = i + 1;
    else out.push({ a: i, b: i + 1 });
  }
  return out;
}

/** Was in den Stunden idx fällt: Art, Menge, Wörter; sun: Schauer mit Sonne dazwischen */
function describe(d, idx, sun) {
  const h = d.hourly, wet = idx.filter((i) => isRainHour(d, i)), codes = wet.map((i) => h.code[i]);
  const sum = (k) => wet.reduce((s, i) => s + (h[k]?.[i] || 0), 0), mm = sum('precip'), cm = sum('snow');
  const kind = mm > 0 ? kindOf(snowShare(mm, cm)) : codes.some((c) => SNOW_CODES.has(c)) ? 'snow' : 'rain';
  const heavy = wet.some((i) => isHeavy(h.precip[i] || 0, kind === 'snow')), storm = codes.some(isThunder), ice = codes.some(isFreezing);
  const word = storm ? (heavy ? 'kräftige Gewitter' : 'Gewitter') : ice ? 'gefrierender Regen'
    : kind === 'mix' ? 'Schneeregen'
      : kind === 'snow' ? (sun ? 'Schneeschauer' : cm < T.snowCm ? 'etwas Schnee' : cm >= T.muchSnowCm ? 'viel Schnee' : 'Schnee')
        : mm <= T.dropsMm ? 'ein paar Tropfen' : sun ? 'Schauer' : codes.every((c) => DRIZZLE_CODES.has(c)) ? 'Nieselregen' : heavy ? 'kräftiger Regen' : mm < T.someMm ? 'etwas Regen' : 'Regen';
  return { word, kind, mm, cm, heavy, storm, ice, hours: wet.length, drizzle: codes.length > 0 && codes.every((c) => DRIZZLE_CODES.has(c)) };
}

/** Der ganze Zeitraum ist nass: Das sagt schon alles, der Himmel dahinter fällt weg */
function wetDay(x, night) {
  if (x.storm) return night ? 'mit Gewittern' : 'immer wieder Gewitter';
  if (x.ice) return night ? 'mit gefrierendem Regen' : 'gefrierender Regen';
  if (x.kind === 'mix') return 'nasskalt mit Regen und Schnee';
  if (x.kind === 'snow') return `${night ? '' : 'winterlich '}mit ${x.cm >= T.muchSnowCm ? 'viel ' : x.cm < T.snowCm ? 'etwas ' : ''}Schnee`;
  if (x.drizzle) return night ? 'mit Nieselregen' : 'trüb und nieselig';
  if (!night && x.mm >= LONG_RAIN.mm && x.hours >= LONG_RAIN.hours) return 'Dauerregen';
  return x.mm < T.sumMm ? `${night ? '' : 'trüb '}mit leichtem Regen` : night ? 'regnerisch' : 'grau und regnerisch';
}

/**
 * Fazit eines Zeitraums: { text, rain: was fällt oder null }.
 * soon: Regen, der bis zu dieser Stunde aufhört, bleibt weg (steht bei „Regen in X Minuten“)
 */
function verdict(d, di, idx, { night = false, soon = -1 } = {}) {
  const all = events(d, idx), s = skyPhrase(d, idx, night);
  const matters = (x) => x.storm || x.ice || x.mm >= T.soonMm;
  const list = all.filter((e) => e.b > soon || matters(describe(d, idx.filter((i) => i >= e.a && i < e.b))));
  if (!list.length) {
    const dry = all.length ? 'meist trocken' : s.dry;
    return { rain: null, text: [s.text, dry].filter(Boolean).join(dry?.startsWith('und') ? ' ' : ', ') };
  }
  const wet = idx.filter((i) => list.some((e) => i >= e.a && i < e.b)), light = idx.filter((i) => d.hourly.isDay[i] === 1);
  // Schauer nur, wenn der Regen überwiegend bei Tag fällt und die Sonne an dem Tag genug scheint
  const sun = !night && wet.filter((i) => light.includes(i)).length * 2 >= wet.length && sunny(d, di, light) === true;
  const x = describe(d, wet, sun), first = list[0], end = idx.at(-1) + 1;
  if (x.hours >= T.wetShare * idx.length && first.a - idx[0] < T.longH && !sun) return { rain: x, text: wetDay(x, night) };
  // Tageszeit eines Ereignisses nach seiner Mitte; zieht es sich hin, zählt der Beginn („ab dem Nachmittag“)
  const mid = (e) => part(hourOf(d, Math.floor((e.a + e.b - 1) / 2))), open = first.b >= end, long = first.b - first.a > T.longH;
  let when;
  if (list.length > 2) when = 'immer wieder';
  else if (list.length === 2 && mid(first) !== mid(list[1])) when = `${mid(first).at} und ${mid(list[1]).at}`;
  else if (first.a === idx[0] && !open) when = T.until.find((u) => (hourOf(d, first.b) || 24) <= u.to).name;
  else when = (open && first.b - first.a > T.gapH) || (long && mid({ a: first.a, b: first.a + 1 }) !== mid({ a: first.b - 1, b: first.b })) ? part(hourOf(d, first.a)).from : mid(first).at;
  return { rain: x, text: [s.wet ?? s.text, `${when} ${x.word}`].filter(Boolean).join(', ') };
}

// ---------- Zusätze ----------

/** Was am Zeitraum sonst auffällt, das Wichtigste zuerst */
function extras(d, idx, x, { night = false, hi = null } = {}) {
  const h = d.hourly, out = [], gust = max(pick(h.gust, idx)) || 0, lo = min(pick(h.temp, idx));
  const deep = x?.kind === 'snow' && x.cm >= T.snowCm;
  if (x?.ice || deep) out.push(deep ? `Rund ${snowDepth(x.cm)} Neuschnee, Straßen werden glatt.` : 'Straßen werden glatt.');
  if (x && !x.storm && idx.some((i) => h.storm?.[i] > 0)) out.push('Gewitter sind möglich.');
  if (gust >= T.gustKmh) out.push(`${gust >= T.stormKmh ? 'Stürmisch' : 'Windig'}, Böen um ${U.wind(Math.round(gust / T.gustStep) * T.gustStep)}.`);
  if (x && x.kind === 'rain' && !x.storm && x.mm >= T.sumMm) out.push(`Insgesamt etwa ${rainSum(x.mm)}.`);
  if (night) {
    if (lo != null && lo < T.frostC) out.push(`Frost bis ${U.temp(lo)}.`);
    else if (lo != null && lo >= T.warmNightC) out.push(`Es bleibt warm, kaum unter ${U.temp(lo)}.`);
    return out;
  }
  if (hi != null && hi >= T.hotC) out.push(`Heiß mit bis zu ${U.temp(hi)}.`);
  if (hi != null && hi < T.frostC) out.push('Dauerfrost.');
  if (max(pick(h.uv, idx)) >= UV_LEVEL.veryHigh) out.push(hourOf(d, idx[0]) < T.halfFrom ? 'Mittags sehr hohe UV-Strahlung.' : 'Noch sehr hohe UV-Strahlung.');
  return out;
}

/** Ausblick am Tag: „Morgen deutlich kälter, höchstens 3°.“, sonst „Morgen Regen bis 9°.“ */
function outlook(d, ti) {
  const code = d.daily.code?.[ti + 1], hi = d.daily.tmax?.[ti + 1], diff = hi - d.daily.tmax?.[ti];
  if (code == null || hi == null) return '';
  if (diff <= -T.changeC) return `Morgen deutlich kälter, höchstens ${U.temp(hi)}.`;
  if (diff >= T.changeC) return `Morgen deutlich wärmer, bis ${U.temp(hi)}.`;
  const what = isThunder(code) ? 'Gewitter' : isPrecipCode(code) ? (SNOW_CODES.has(code) ? 'Schnee' : 'Regen')
    : isFog(code) ? 'Nebel' : isCloudCode(code) ? `${code === d.daily.code[ti] ? 'wieder ' : ''}${SHORT_SKY[CLOUD_CODES.indexOf(code)]}` : '';
  return what ? `Morgen ${what} bis ${U.temp(hi)}.` : '';
}

/**
 * Tagesfazit: [Fazit, Zusatz, …] nach Wichtigkeit. Tagsüber gilt es bis Mitternacht, vor Sonnenaufgang dem ganzen Tag, nach
 * Einbruch der Dunkelheit der Nacht und dem nächsten Tag.
 * @param d   Daten von „Heute“ (ctx.today.data)
 * @param now Zeit (s)
 */
export function dayText(d, now = Date.now() / 1000) {
  const h = d.hourly, s = d.hourIndex, ti = todayIndex(d, now), days = dayHours(d), hour = localParts(now, d.tz).h;
  const dayOf = (di) => (days[di]?.hours || []).filter((x) => x.h >= T.dayFrom).map((x) => x.i);
  const today = dayOf(ti).filter((i) => i >= s), light = today.filter((i) => h.isDay[i] === 1);
  const soon = s + T.soonH;
  const out = [];
  if (today.length && (hour < T.halfFrom || light.length >= T.lightH)) {
    const lead = hour < T.halfFrom ? 'Heute' : hour < T.lateFrom ? 'Nachmittag und Abend' : 'Bis zum Abend';
    const v = verdict(d, ti, today, { soon });
    out.push(`${lead} ${v.text}.`, ...extras(d, today, v.rain, { hi: d.daily.tmax?.[ti] }), outlook(d, ti));
  } else {
    const next = dayOf(ti + 1), night = h.time.map((_, i) => i).filter((i) => i >= s && (next.length ? i < next[0] : h.time[i] < now + T.trendH * HOUR_S));
    if (!night.length) return [];
    const v = verdict(d, ti, night, { night: true, soon }), add = extras(d, night, v.rain, { night: true });
    out.push(`${hour >= T.nightFrom ? 'Nacht' : 'Abend und Nacht'} ${v.text}.`);
    const urgent = (t) => /glatt|Stürmisch/.test(t), hi = d.daily.tmax?.[ti + 1];
    out.push(...add.filter(urgent));
    if (next.length) {
      const m = verdict(d, ti + 1, next);
      out.push(`Morgen ${hi == null ? '' : `${U.temp(hi)}, `}${m.text}.`, ...extras(d, next, m.rain).filter(urgent).map((t) => t.replace('Stürmisch', 'Dabei stürmisch')));
    }
    out.push(...add.filter((t) => !urgent(t)));
  }
  return out.filter(Boolean).map(glue);
}

/** Höchst- und Tiefstwert von heute (Wetterkopf) */
export function dayRange(d, now = Date.now() / 1000) {
  const i = todayIndex(d, now);
  return dayHours(d)[i] ? { hi: d.daily.tmax?.[i], lo: d.daily.tmin?.[i] } : { hi: null, lo: null };
}
