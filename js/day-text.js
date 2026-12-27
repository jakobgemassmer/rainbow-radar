// Tagesfazit im Wetterkopf: ein Urteil über den ganzen Tag aus denselben Stunden, die „Heute“ darunter zeigt (js/view-data.js):
// wie der Himmel überwiegend ist, wann am Tag etwas fällt, was sonst auffällt. Wann der Regen von jetzt aufhört, sagt
// „Regen in X Minuten“ (js/rain-soon.js) – hier stehen nur Tageszeiten, keine Uhrzeiten. Dass es gerade regnet, steht aber
// immer da („Noch ein paar Tropfen, danach …“): Sonst hieße es „trocken“ neben dem Regensymbol von jetzt.
// Kurz und ohne Regenmenge (die steht im Diagramm und in der Niederschlagskachel). Der erste Satz ist das Fazit, die übrigen
// folgen nach Wichtigkeit; die Ansicht zeigt so viele, wie in zwei Zeilen passen (js/hero.js: fitHero). Zu morgen steht
// erst etwas ab Sonnenuntergang, spätestens ab T.tomorrowFrom Uhr.
import * as U from './units.js';
import { localParts, HOUR_S } from './time.js';
import { max, min, mean, pick } from './stats.js';
import { isRainHour, dayHours, todayIndex, sunny } from './days.js';
import { CLOUD_CODES, DRIZZLE_CODES, FEW_CODES, isThunder, isFog, isFreezing, SNOW_CODES } from './weathercodes.js';
import { cloudCode, isHeavy, snowShare, kindOf, isPrecipCode } from './wx.js';
import { UV_LEVEL, LONG_RAIN, DAY_TEXT as T } from './config/thresholds.js';

/** Zahl und Einheit nicht trennen */
const glue = (s) => s.replace(/(\d) (?=\D)/g, '$1\u00a0');
const snowDepth = (cm) => (U.precipUnit() === 'in' ? `${U.fmtNum(U.cmToIn(cm), 1)} in` : `${U.fmtNum(Math.round(cm))} cm`);
const hourOf = (d, i) => localParts(d.hourly.time[i], d.tz).h;
const part = (h) => T.parts.find((p) => h < p.to);

// ---------- Himmel ----------

/** Wörter je Stufe der Bewölkung (CLOUD_CODES), am Tag und in der Nacht */
const DAY_SKY = ['sonnig', 'überwiegend sonnig', 'Sonne und Wolken', 'viele Wolken', 'überwiegend bedeckt'];
const NIGHT_SKY = ['klar', 'meist klar', 'teils bewölkt', 'bewölkt', 'bedeckt'];
/** Kurz, für „erst …, später …“ */
const SHORT_SKY = ['sonnig', 'sonnig', 'Sonne und Wolken', 'viele Wolken', 'bedeckt'];
/** Am Tag neben Regen (abends und nachts steht der Regen allein) */
const WET_SKY = ['sonnig', 'meist sonnig', 'Sonne und Wolken', 'viele Wolken', 'bedeckt'];
/** Für morgen: „Morgen auch heiter“, „Morgen eher bedeckt“ */
const NEXT_SKY = ['sonnig', 'heiter', 'wolkig', 'bewölkt', 'bedeckt'];

/** Stufe 0–4 der mittleren Bewölkung; Nebel- und Regenstunden zählen mit ihrer Bewölkung */
function sky(d, idx) {
  const c = mean(pick(d.hourly.cloud, idx));
  return c == null ? null : CLOUD_CODES.indexOf(cloudCode(c));
}

/** Satzteil zum Himmel: { text, dry: Zusatz, wenn nichts fällt, wet: Himmel neben Regen, own: braucht kein „Heute“ davor } */
function skyPhrase(d, idx, night) {
  const h = d.hourly, light = night ? idx : idx.filter((i) => h.isDay[i] === 1), use = light.length ? light : idx, k = sky(d, use);
  const fog = use.filter((i) => isFog(h.code[i]));
  if (k == null) return { text: '', dry: 'trocken' };
  if (fog.length >= T.fogH) {
    if (fog.length > use.length / 2) return { text: night ? 'neblig' : 'trüb durch Nebel', dry: 'aber trocken' };
    const after = use.filter((i) => i > fog.at(-1)), a = after.length ? sky(d, after) : null;
    if (night) return { text: `${part(hourOf(d, fog[0])).at} Nebel`, own: true };
    if (fog[0] - use[0] > T.gapH) return { text: `${WET_SKY[k]}, ${part(hourOf(d, fog[0])).at} Nebel` };
    return { text: a == null ? 'neblig' : `erst Nebel, später ${SHORT_SKY[a]}` };
  }
  if (!night && use.length >= T.trendH) {
    const half = Math.floor(use.length / 2), a = sky(d, use.slice(0, half)), b = sky(d, use.slice(half));
    if (Math.abs(a - b) >= T.trendSteps && SHORT_SKY[a] !== SHORT_SKY[b]) return { text: `erst ${SHORT_SKY[a]}, später ${SHORT_SKY[b]}` };
  }
  return { text: (night ? NIGHT_SKY : DAY_SKY)[k], wet: WET_SKY[k], dry: k <= 1 ? 'und trocken' : k === 2 ? 'trocken' : 'aber trocken' };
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

const WORD_DROPS = 'ein paar Tropfen';
/** Was in den Stunden idx fällt: Art, Menge, Wörter; sun: Schauer mit Sonne dazwischen */
function describe(d, idx, sun) {
  const h = d.hourly, wet = idx.filter((i) => isRainHour(d, i)), codes = wet.map((i) => h.code[i]);
  const sum = (k) => wet.reduce((s, i) => s + (h[k]?.[i] || 0), 0), mm = sum('precip'), cm = sum('snow');
  const kind = mm > 0 ? kindOf(snowShare(mm, cm)) : codes.some((c) => SNOW_CODES.has(c)) ? 'snow' : 'rain';
  const heavy = wet.some((i) => isHeavy(h.precip[i] || 0, kind === 'snow')), storm = codes.some(isThunder), ice = codes.some(isFreezing);
  const word = storm ? (heavy ? 'kräftige Gewitter' : 'Gewitter') : ice ? 'gefrierender Regen'
    : kind === 'mix' ? 'Schneeregen'
      : kind === 'snow' ? (sun ? 'Schneeschauer' : cm < T.snowCm ? 'etwas Schnee' : cm >= T.muchSnowCm ? 'viel Schnee' : 'Schnee')
        : mm <= T.dropsMm ? WORD_DROPS : sun ? 'Schauer' : codes.every((c) => DRIZZLE_CODES.has(c)) ? 'Nieselregen' : heavy ? 'kräftiger Regen' : mm < T.someMm ? 'etwas Regen' : 'Regen';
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
 * Fazit eines Zeitraums: { text, rain: was fällt oder null, own: ganzer Satz ohne „Heute“ oder „Abends“, sky: nur der Himmel,
 * list: genannte Niederschläge, full: der ganze Zeitraum ist nass }.
 * soon: Regen, der bis zu dieser Stunde aufhört, bleibt weg (steht bei „Regen in X Minuten“ und in still)
 */
function verdict(d, di, idx, { night = false, soon = -1 } = {}) {
  const all = events(d, idx), s = skyPhrase(d, idx, night);
  const matters = (x) => x.storm || x.ice || x.mm >= T.soonMm;
  const list = all.filter((e) => e.b > soon || matters(describe(d, idx.filter((i) => i >= e.a && i < e.b))));
  if (!list.length) {
    const dry = all.length ? 'meist trocken' : s.dry;
    return { rain: null, list, own: s.own, sky: s.text, text: [s.text, dry].filter(Boolean).join(dry?.startsWith('und') ? ' ' : ', ') };
  }
  const wet = idx.filter((i) => list.some((e) => i >= e.a && i < e.b)), light = idx.filter((i) => d.hourly.isDay[i] === 1);
  // Schauer nur, wenn der Regen überwiegend bei Tag fällt und die Sonne an dem Tag genug scheint
  const sun = !night && wet.filter((i) => light.includes(i)).length * 2 >= wet.length && sunny(d, di, light) === true;
  const x = describe(d, wet, sun), first = list[0], end = idx.at(-1) + 1;
  if (x.hours >= T.wetShare * idx.length && first.a - idx[0] < T.longH && !sun) return { rain: x, list, full: true, text: wetDay(x, night) };
  // Tageszeit eines Ereignisses nach seiner Mitte; zieht es sich hin, zählt der Beginn („ab dem Nachmittag“)
  const mid = (e) => part(hourOf(d, Math.floor((e.a + e.b - 1) / 2))), open = first.b >= end, long = first.b - first.a > T.longH;
  let when;
  if (list.length > 2) when = 'immer wieder';
  else if (list.length === 2 && mid(first) !== mid(list[1])) when = `${mid(first).at} und ${mid(list[1]).at}`;
  else if (first.a === idx[0] && !open) when = T.until.find((u) => (hourOf(d, first.b) || 24) <= u.to).name;
  else when = (open && first.b - first.a > T.gapH) || (long && mid({ a: first.a, b: first.a + 1 }) !== mid({ a: first.b - 1, b: first.b })) ? part(hourOf(d, first.a)).from : mid(first).at;
  return { rain: x, list, own: night, text: [night ? '' : s.wet || s.text, `${when} ${x.word}`].filter(Boolean).join(', ') };
}

/**
 * Es regnet oder schneit gerade oder noch in der Nacht vor dem Tag, das Fazit v nennt das aber nicht: { rain: was noch fällt,
 * text: ganzer Satz }, sonst null. from, end: erste und letzte Stunde des Zeitraums, für den v gilt
 */
function still(d, v, from, end, night) {
  const h = d.hourly, s = d.hourIndex, now = isPrecipCode(h.code[s]);
  if (night && v.full) return null;
  const e = events(d, h.time.map((_, i) => i).filter((i) => i >= s && i <= end))[0];
  if (!e || (now ? e.a !== s : e.a >= from) || v.list.some((x) => x.a < e.b)) return null;
  const idx = h.time.map((_, i) => i).filter((i) => i >= e.a && i < e.b), x = describe(d, idx, false);
  // „ein paar Tropfen“ passt zu „Vereinzelt …“, nicht zu „Leichter Regen“
  const word = x.word === WORD_DROPS && !FEW_CODES.has(h.code[e.a]) ? (x.drizzle ? 'Nieselregen' : 'etwas Regen') : x.word;
  const then = v.rain ? v.text : v.sky;
  return { rain: x, text: `${now ? 'Noch' : 'Nachts noch'} ${word}${then ? `, ${v.own ? '' : 'danach '}${then}` : ''}` };
}

// ---------- Zusätze ----------

/** Was am Zeitraum sonst auffällt, das Wichtigste zuerst */
function extras(d, idx, x, { night = false, hi = null } = {}) {
  const h = d.hourly, out = [], gust = max(pick(h.gust, idx)) || 0, lo = min(pick(h.temp, idx));
  const deep = x?.kind === 'snow' && x.cm >= T.snowCm;
  if (x?.ice || deep) out.push(deep ? `Rund ${snowDepth(x.cm)} Neuschnee, Glätte.` : 'Glätte möglich.');
  if (x && !x.storm && idx.some((i) => h.storm?.[i] > 0)) out.push('Gewitter möglich.');
  if (gust >= T.gustKmh) out.push(`${gust >= T.stormKmh ? 'Stürmisch' : 'Windig'}, Böen um ${U.wind(Math.round(gust / T.gustStep) * T.gustStep)}.`);
  if (night) {
    if (lo != null && lo < T.frostC) out.push(`Frost bis ${U.temp(lo)}.`);
    else if (lo != null && lo >= T.warmNightC) out.push(`Warm, kaum unter ${U.temp(lo)}.`);
    return out;
  }
  if (hi != null && hi >= T.hotC) out.push(`Heiß, bis ${U.temp(hi)}.`);
  if (hi != null && hi < T.frostC) out.push('Dauerfrost.');
  if (max(pick(h.uv, idx)) >= UV_LEVEL.veryHigh) out.push(hourOf(d, idx[0]) < T.halfFrom ? 'Mittags sehr hoher UV-Index.' : 'UV-Index noch sehr hoch.');
  return out;
}

// ---------- Morgen ----------

/** Ein Tag (ab T.dayFrom Uhr) in wenigen Wörtern: { text, sky: nur der Himmel, trocken }, null ohne Stunden */
function dayWord(d, di) {
  const idx = (dayHours(d)[di]?.hours || []).filter((x) => x.h >= T.dayFrom).map((x) => x.i);
  if (!idx.length) return null;
  const light = idx.filter((i) => d.hourly.isDay[i] === 1), x = describe(d, idx, sunny(d, di, light) === true);
  if (x.hours && (x.storm || x.ice || x.kind !== 'rain' || x.mm > T.dropsMm)) {
    const rain = x.kind === 'rain' && !x.storm && !x.ice && !x.drizzle;
    return { text: rain && x.mm >= T.muchMm ? 'viel Regen' : x.word };
  }
  if (light.filter((i) => isFog(d.hourly.code[i])).length > light.length / 2) return { text: 'neblig', sky: true };
  const k = sky(d, light.length ? light : idx);
  return k == null ? null : { text: NEXT_SKY[k], sky: true };
}

/** „Morgen auch bedeckt, bis 12°.“, „Morgen eher heiter, bis 7°.“, „Morgen viel Regen, bis 9°.“ */
function tomorrow(d, ti) {
  const m = dayWord(d, ti + 1), hi = d.daily.tmax?.[ti + 1];
  if (!m) return '';
  const how = dayWord(d, ti)?.text === m.text ? 'auch ' : m.sky ? 'eher ' : '';
  return `Morgen ${how}${m.text}${hi == null ? '' : `, bis ${U.temp(hi)}`}.`;
}
/** Ab Sonnenuntergang, spätestens ab T.tomorrowFrom Uhr Ortszeit (nach Mitternacht ist „heute“ schon der neue Tag) */
const showTomorrow = (d, ti, now, hour) => hour >= T.tomorrowFrom || (d.daily.sunset?.[ti] != null && now >= d.daily.sunset[ti]);

/**
 * Tagesfazit: [Fazit, Zusatz, …] nach Wichtigkeit. Tagsüber gilt es bis Mitternacht, vor Sonnenaufgang dem ganzen Tag, nach
 * Einbruch der Dunkelheit der Nacht.
 * @param d   Daten von „Heute“ (ctx.today.data)
 * @param now Zeit (s)
 */
export function dayText(d, now = Date.now() / 1000) {
  const h = d.hourly, s = d.hourIndex, ti = todayIndex(d, now), days = dayHours(d), hour = localParts(now, d.tz).h;
  const dayOf = (di) => (days[di]?.hours || []).filter((x) => x.h >= T.dayFrom).map((x) => x.i);
  const today = dayOf(ti).filter((i) => i >= s), light = today.filter((i) => h.isDay[i] === 1);
  const day = today.length > 0 && (hour < T.halfFrom || light.length >= T.lightH), next = dayOf(ti + 1);
  const idx = day ? today : h.time.map((_, i) => i).filter((i) => i >= s && (next.length ? i < next[0] : h.time[i] < now + T.trendH * HOUR_S));
  if (!idx.length) return [];
  const v = verdict(d, ti, idx, { night: !day, soon: s + T.soonH }), now0 = still(d, v, idx[0], idx.at(-1), !day);
  const lead = day ? (hour < T.halfFrom ? 'Heute' : 'Heute noch') : hour >= T.nightFrom ? 'Nachts' : 'Abends';
  const more = extras(d, idx, now0?.rain.ice ? now0.rain : v.rain, { night: !day, hi: d.daily.tmax?.[ti] }), urgent = (t) => /Glätte|Stürmisch/.test(t);
  const first = now0 ? now0.text : v.own ? v.text[0].toUpperCase() + v.text.slice(1) : `${lead} ${v.text}`;
  return [`${first}.`, ...more.filter(urgent), showTomorrow(d, ti, now, hour) && tomorrow(d, ti), ...more.filter((t) => !urgent(t))].filter(Boolean).map(glue);
}

/** Höchst- und Tiefstwert von heute (Wetterkopf) */
export function dayRange(d, now = Date.now() / 1000) {
  const i = todayIndex(d, now);
  return dayHours(d)[i] ? { hi: d.daily.tmax?.[i], lo: d.daily.tmin?.[i] } : { hi: null, lo: null };
}
