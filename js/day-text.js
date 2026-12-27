// Tagesfazit im Wetterkopf: ein Urteil über den ganzen Tag aus denselben Stunden, die „Heute“ darunter zeigt (js/view-data.js):
// wie der Himmel überwiegend ist, wann am Tag etwas fällt, was sonst auffällt. Wann der Regen von jetzt aufhört, sagt
// „Regen in X Minuten“ (js/rain-soon.js) – hier stehen nur Tageszeiten, keine Uhrzeiten. Dass es gerade regnet, steht aber
// immer da („Noch ein paar Tropfen, danach …“): Sonst hieße es „trocken“ neben dem Regensymbol von jetzt.
// Kurz und ohne Regenmenge (die steht im Diagramm und in der Niederschlagskachel). Der erste Satz ist das Fazit, die übrigen
// folgen nach Wichtigkeit; die Ansicht zeigt so viele, wie in zwei Zeilen passen (js/hero.js: fitHero). Zu morgen steht
// erst etwas ab Sonnenuntergang, spätestens ab T.tomorrowFrom Uhr.
import * as U from './units.js';
import { localParts, HOUR_S } from './time.js';
import { max, min, pick } from './stats.js';
import { isRainHour, dayHours, byDay, todayIndex, rainCode, daySky, dryRep, skyHours } from './days.js';
import { CLOUD_CODES, DAY, DRIZZLE_CODES, FEW, FEW_CODES, TO_STEADY, isFog, isFreezing } from './weathercodes.js';
import { isHeavy, codeSort, isPrecipCode } from './wx.js';
import { RAIN_WORDS, SKY_WORDS } from './config/display.js';
import { UV_LEVEL, DAY_LIGHT_H, DAY_TEXT as T } from './config/thresholds.js';

/** Zahl und Einheit nicht trennen */
const glue = (s) => s.replace(/(\d) (?=\D)/g, '$1\u00a0');
const snowDepth = (cm) => (U.precipUnit() === 'in' ? `${U.fmtNum(U.cmToIn(cm), 1)} in` : `${U.fmtNum(Math.round(cm))} cm`);
const hourOf = (d, i) => localParts(d.hourly.time[i], d.tz).h;
const part = (h) => T.parts.find((p) => h < p.to);

// ---------- Himmel ----------

/** Stufe 0–4 des Himmels (Zeile in SKY_WORDS), -1: Nebel, null: keine Angabe. code: daySky oder dryRep (js/days.js) */
const stepOf = (code) => (code == null ? null : CLOUD_CODES.indexOf(code));

/** Satzteil zum Himmel: { text, dry: Zusatz, wenn nichts fällt, wet: Himmel neben Regen, own: braucht kein „Heute“ davor } */
function skyPhrase(d, idx, night) {
  const use = night ? idx : skyHours(d, idx), sky = (hours) => stepOf(dryRep(d, hours)), k = stepOf(night ? dryRep(d, idx) : daySky(d, idx));
  const fog = use.filter((i) => isFog(d.hourly.code[i])), W = SKY_WORDS[k];
  if (k == null) return { text: '', dry: 'trocken' };
  if (!W || fog.length >= T.fogH) {
    if (!W) return { text: night ? 'neblig' : 'trüb durch Nebel', dry: 'aber trocken' };
    const after = use.filter((i) => i > fog.at(-1)), a = after.length ? sky(after) : null;
    if (night) return { text: `${part(hourOf(d, fog[0])).at} Nebel`, own: true };
    if (fog[0] - use[0] > T.gapH) return { text: `${W.wet}, ${part(hourOf(d, fog[0])).at} Nebel` };
    return { text: a == null ? 'neblig' : `erst Nebel, später ${SKY_WORDS[a].short}` };
  }
  if (!night && use.length >= T.trendH) {
    const half = Math.floor(use.length / 2), [a, b] = [use.slice(0, half), use.slice(half)].map(sky), [x, y] = [a, b].map((n) => SKY_WORDS[n]?.short);
    if (x && y && Math.abs(a - b) >= T.trendSteps && x !== y) return { text: `erst ${x}, später ${y}` };
  }
  return { text: night ? W.night : W.day, wet: W.wet, dry: k <= 1 ? 'und trocken' : k === 2 ? 'trocken' : 'aber trocken' };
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
/**
 * Was in den Stunden idx fällt: Art, Menge, Wörter. Die Art kommt aus derselben Regel wie das Tagessymbol (js/days.js: rainCode).
 * day: Symbol des Tages, wenn das Fazit von ihm spricht: „Schauer“ und „Dauerregen“ heißt es genau dann, wenn es sie zeigt.
 * now: Symbol von jetzt für Regen, der schon fällt: Das Fazit nennt ihn wie der Kopf darüber
 */
function describe(d, idx, { day = null, now = null } = {}) {
  const h = d.hourly, wet = idx.filter((i) => isRainHour(d, i)), sum = (k) => wet.reduce((s, i) => s + (h[k]?.[i] || 0), 0), mm = sum('precip'), cm = sum('snow');
  const code = now ?? rainCode(d, wet), sort = codeSort(code), kind = sort === 'snow' || sort === 'mix' ? sort : 'rain', storm = sort === 'storm', icy = sort === 'ice', sun = day in TO_STEADY;
  const heavy = wet.some((i) => isHeavy(h.precip[i] || 0, kind === 'snow')), drizzle = !icy && (DRIZZLE_CODES.has(code) || code === FEW.drizzle);
  const amount = kind === 'snow' ? (sun ? 'Schneeschauer' : cm < T.snowCm ? 'etwas Schnee' : cm >= T.muchSnowCm ? 'viel Schnee' : RAIN_WORDS.snow)
    : mm <= T.dropsMm ? WORD_DROPS : sun ? 'Schauer' : drizzle ? RAIN_WORDS.drizzle : heavy ? 'kräftiger Regen' : mm < T.someMm ? 'etwas Regen' : RAIN_WORDS.rain;
  const word = storm && heavy ? 'kräftige Gewitter' : storm || icy || sort === 'mix' ? RAIN_WORDS[sort] : amount;
  return { word, kind, mm, cm, storm, icy, drizzle, sun, ice: wet.some((i) => isFreezing(h.code[i])), long: DAY.rain.includes(day), hours: wet.length };
}

/** Der ganze Zeitraum ist nass: Das sagt schon alles, der Himmel dahinter fällt weg */
function wetDay(x, night) {
  if (x.storm) return night ? 'mit Gewittern' : 'immer wieder Gewitter';
  if (x.icy) return night ? 'mit gefrierendem Regen' : RAIN_WORDS.ice;
  if (x.kind === 'mix') return 'nasskalt mit Regen und Schnee';
  if (x.kind === 'snow') return `${night ? '' : 'winterlich '}mit ${x.cm >= T.muchSnowCm ? 'viel ' : x.cm < T.snowCm ? 'etwas ' : ''}Schnee`;
  if (x.long) return 'Dauerregen';
  if (x.drizzle) return night ? 'mit Nieselregen' : 'trüb und nieselig';
  return x.mm < T.sumMm ? `${night ? '' : 'trüb '}mit leichtem Regen` : night ? 'regnerisch' : 'grau und regnerisch';
}

/**
 * Fazit eines Zeitraums: { text, rain: was fällt oder null, own: ganzer Satz ohne „Heute“ oder „Abends“, sky: nur der Himmel,
 * list: genannte Niederschläge, full: der ganze Zeitraum ist nass }.
 * code: Symbol des Tages, null: Das Fazit gilt der Nacht. soon: Regen von jetzt, der bis zu dieser Stunde aufhört, bleibt weg (steht in still: „Noch …, danach …“)
 */
function verdict(d, idx, { code = null, soon = -1 } = {}) {
  const night = code == null, all = events(d, idx), s = skyPhrase(d, idx, night);
  const matters = (x) => x.storm || x.ice || x.mm >= T.soonMm;
  const list = all.filter((e) => e.b > soon || matters(describe(d, idx.filter((i) => i >= e.a && i < e.b))));
  if (!list.length) return { rain: null, list, own: s.own, sky: s.text, text: [s.text, s.dry].filter(Boolean).join(s.dry?.startsWith('und') ? ' ' : ', ') };
  const wet = idx.filter((i) => list.some((e) => i >= e.a && i < e.b));
  const x = describe(d, wet, { day: code }), first = list[0], end = idx.at(-1) + 1;
  if (x.hours >= T.wetShare * idx.length && first.a - idx[0] < T.longH && !x.sun) return { rain: x, list, full: true, text: wetDay(x, night) };
  // Tageszeit eines Ereignisses nach seiner Mitte; zieht es sich hin, zählt der Beginn („ab dem Nachmittag“)
  const mid = (e) => part(hourOf(d, Math.floor((e.a + e.b - 1) / 2))), open = first.b >= end, long = first.b - first.a > T.longH;
  let when;
  if (list.length > 2) when = 'immer wieder';
  else if (list.length === 2 && mid(first) !== mid(list[1])) when = `${mid(first).at} und ${mid(list[1]).at}`;
  else if (first.a === idx[0] && !open) when = T.until.find((u) => (hourOf(d, first.b) || 24) <= u.to).name;
  else when = (open && first.b - first.a > T.gapH) || (long && mid({ a: first.a, b: first.a + 1 }) !== mid({ a: first.b - 1, b: first.b })) ? part(hourOf(d, first.a)).from : mid(first).at;
  return { rain: x, list, own: night, text: [night ? '' : s.wet || s.text, `${when} ${x.word}`].filter(Boolean).join(', ') };
}

/** Der Niederschlag idx läuft schon und wechselt noch: „Regen, gleich Gewitter“ – sonst stünde „Noch Gewitter“ neben „Leichter Regen“.
 *  null: Er bleibt, was er ist, oder beginnt mit dem Gewitter. Beide Hälften nennen, was die Stunden selbst zeigen */
function turning(d, idx) {
  const { code } = d.hourly, now = codeSort(code[idx[0]]), at = idx.findIndex((i) => isPrecipCode(code[i]) && codeSort(code[i]) !== now);
  if (now === 'storm' || at < 0) return null;
  const [a, b] = [idx.slice(0, at), idx.slice(at)].map((part, k) => describe(d, part, { now: k ? null : code[idx[0]] }).word.replace('etwas ', ''));
  const first = a === WORD_DROPS && !FEW_CODES.has(code[idx[0]]) ? 'Regen' : a;
  return first === b ? null : `${first}, ${at === 1 ? 'gleich' : 'später'} ${b}`;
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
  const idx = h.time.map((_, i) => i).filter((i) => i >= e.a && i < e.b), x = describe(d, idx, { now: now ? h.code[s] : null });
  // „ein paar Tropfen“ passt zu „Vereinzelt …“, nicht zu „Leichter Regen“
  const word = (now && turning(d, idx)) || (x.word === WORD_DROPS && !FEW_CODES.has(h.code[e.a]) ? (x.drizzle ? RAIN_WORDS.drizzle : 'etwas Regen') : x.word);
  const then = v.rain ? v.text : v.sky;
  return { rain: x, text: `${now ? 'Noch' : 'Nachts noch'} ${word}${then ? `, ${v.own ? '' : 'danach '}${then}` : ''}` };
}

// ---------- Zusätze ----------

/** Was am Zeitraum idx sonst auffällt, das Wichtigste zuerst. rain: was von jetzt an fällt (describe), Böen zählen ebenso ab jetzt:
 *  Der Hinweis „Sturmböen“ darüber wartet auch nicht auf den Morgen. ti: der Tag, für den das Fazit gilt; null: die Nacht */
function extras(d, idx, rain, ti) {
  const h = d.hourly, out = [], gust = max(h.gust.slice(d.hourIndex, idx.at(-1) + 1).filter((v) => v != null)) || 0, lo = min(pick(h.temp, idx)), night = ti == null, hi = night ? null : d.daily.tmax?.[ti];
  // am Tag dieselbe Schneehöhe wie in der Kachel „Niederschlag“ des Tagesdetails
  const cm = night ? rain.reduce((s, x) => s + x.cm, 0) : d.daily.left[ti].cm, deep = cm >= T.snowCm;
  if (deep || rain.some((x) => x.ice)) out.push(deep ? `Rund ${snowDepth(cm)} Neuschnee, Glätte.` : 'Glätte möglich.');
  if (rain.length && !rain.some((x) => x.storm) && idx.some((i) => h.storm?.[i] > 0)) out.push('Gewitter möglich.');
  if (gust >= T.gustKmh) out.push(`${gust >= T.stormKmh ? 'Stürmisch' : 'Windig'}, Böen um ${U.wind(Math.round(gust / T.gustStep) * T.gustStep)}.`);
  if (night) {
    if (lo != null && lo < T.frostC) out.push(`Frost bis ${U.temp(lo)}.`);
    else if (lo != null && lo >= T.warmNightC) out.push(`Warm, kaum unter ${U.temp(lo)}.`);
    return out;
  }
  if (hi != null && hi >= T.hotC) out.push(`Heiß, bis ${U.temp(hi)}.`);
  if (hi != null && hi < T.frostC) out.push('Dauerfrost.');
  if (U.uvIndex(max(pick(h.uv, idx))) >= UV_LEVEL.veryHigh) out.push(hourOf(d, idx[0]) < T.halfFrom ? 'Mittags sehr hoher UV-Index.' : 'UV-Index noch sehr hoch.');
  return out;
}

// ---------- Morgen ----------

/** Ein ganzer Tag (js/days.js: byDay) in wenigen Wörtern: { text, sky: nur der Himmel, trocken }, null ohne Stunden */
function dayWord(d, di) {
  const idx = byDay(dayHours(d)[di]?.hours || []).map((x) => x.i);
  if (!idx.length) return null;
  const x = describe(d, idx, { day: d.daily.code[di] });
  if (x.hours) {
    const rain = x.kind === 'rain' && !x.storm && !x.ice && !x.drizzle;
    return { text: rain && x.mm >= T.muchMm ? 'viel Regen' : x.word };
  }
  const k = stepOf(daySky(d, idx));
  return k == null ? null : { text: SKY_WORDS[k]?.next ?? 'neblig', sky: true };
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
  const dayOf = (di) => byDay(days[di]?.hours || []).map((x) => x.i);
  const today = dayOf(ti).filter((i) => i >= s), light = today.filter((i) => h.isDay[i] === 1);
  const day = today.length > 0 && (hour < T.halfFrom || light.length >= DAY_LIGHT_H), next = dayOf(ti + 1);
  const idx = day ? today : h.time.map((_, i) => i).filter((i) => i >= s && (next.length ? i < next[0] : h.time[i] < now + T.trendH * HOUR_S));
  if (!idx.length) return [];
  // Nur Regen, der schon fällt, übernimmt still; kommt er erst, nennt ihn das Fazit wie die Tageszeile der Vorschau
  const run = events(d, h.time.map((_, i) => i).filter((i) => i >= s && i <= idx.at(-1)))[0], wetNow = isPrecipCode(h.code[s]) && run?.a === s;
  const v = verdict(d, idx, { code: day ? d.daily.code[ti] : null, soon: wetNow ? Math.min(s + T.soonH, run.b) : -1 }), now0 = still(d, v, idx[0], idx.at(-1), !day);
  const lead = day ? (hour < T.halfFrom ? 'Heute' : 'Heute noch') : hour >= T.nightFrom ? 'Nachts' : 'Abends';
  const more = extras(d, idx, [now0?.rain, v.rain].filter(Boolean), day ? ti : null), urgent = (t) => /Glätte|Stürmisch/.test(t);
  const first = now0 ? now0.text : v.own ? v.text[0].toUpperCase() + v.text.slice(1) : `${lead} ${v.text}`;
  return [`${first}.`, ...more.filter(urgent), showTomorrow(d, ti, now, hour) && tomorrow(d, ti), ...more.filter((t) => !urgent(t))].filter(Boolean).map(glue);
}

/** Höchst- und Tiefstwert von heute (Wetterkopf) */
export function dayRange(d, now = Date.now() / 1000) {
  const i = todayIndex(d, now);
  return dayHours(d)[i] ? { hi: d.daily.tmax?.[i], lo: d.daily.tmin?.[i] } : { hi: null, lo: null };
}
