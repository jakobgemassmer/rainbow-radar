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
import { isRainHour, dayHours, byDay, todayIndex, daySky, dryRep, skyHours, maybeStorm } from './days.js';
import { describe, dayStory, dryWord, events, isDrizzle, partOf, rainStory, rainWord, tellParts } from './day-story.js';
import { CLOUD_CODES, DAY, FEW_CODES, TO_STEADY, isFog, skyWord } from './weathercodes.js';
import { codeSort, isPrecipCode } from './wx.js';
import { RAIN_WORDS } from './config/display.js';
import { warningsIn, windWarning } from './warnings.js';
import { UV_LEVEL, DAY_LIGHT_H, DAY_TEXT as T } from './config/thresholds.js';

/** Zahl und Einheit nicht trennen */
const glue = (s) => s.replace(/(\d) (?=\D)/g, '$1\u00a0');
const hourOf = (d, i) => localParts(d.hourly.time[i], d.tz).h;

// ---------- Himmel ----------

/** Stufe 0–4 des Himmels (CLOUD_CODES), -1: Nebel, null: keine Angabe. code: daySky oder dryRep (js/days.js) */
const stepOf = (code) => (code == null ? null : CLOUD_CODES.indexOf(code));

/** Satzteil zum Himmel, mit denselben Wörtern wie das Symbol: { text, dry: Zusatz, wenn nichts fällt, wet: Himmel neben Regen, own: braucht kein „Heute“ davor } */
function skyPhrase(d, idx, night) {
  const use = night ? idx : skyHours(d, idx), sky = (hours) => stepOf(dryRep(d, hours)), k = stepOf(night ? dryRep(d, idx) : daySky(d, idx));
  const fog = use.filter((i) => isFog(d.hourly.code[i])), name = (n) => skyWord(CLOUD_CODES[n], !night);
  if (k == null) return { text: '', dry: 'trocken' };
  if (k < 0 || fog.length >= T.fogH) {
    if (k < 0) return { text: night ? 'neblig' : 'trüb durch Nebel', dry: 'aber trocken' };
    const after = use.filter((i) => i > fog.at(-1)), a = after.length ? sky(after) : null;
    if (night) return { text: `${partOf(d, fog[0]).at} Nebel`, own: true };
    if (fog[0] - use[0] > T.gapH) return { text: `${name(k)}, ${partOf(d, fog[0]).at} Nebel` };
    return { text: a == null || a < 0 ? 'neblig' : `erst Nebel, später ${name(a)}` };
  }
  if (!night && use.length >= T.trendH) {
    const half = Math.floor(use.length / 2), [a, b] = [use.slice(0, half), use.slice(half)].map(sky);
    if (a >= 0 && b >= 0 && Math.abs(a - b) >= T.trendSteps) return { text: `erst ${name(a)}, später ${name(b)}`, wet: name(k) };
  }
  return { text: name(k), dry: k <= 2 ? 'und trocken' : 'aber trocken' };
}

// ---------- Niederschlag ----------

const WORD_DROPS = 'ein paar Tropfen';
/** Wort für das, was fällt (js/day-story.js: describe): wie in der Tageszeile (rainWord), dazu wenig und viel */
function word(x) {
  const { sort, mm, cm, heavy } = x;
  if (heavy || sort === 'storm' || sort === 'ice' || sort === 'mix') return rainWord(x);
  if (sort === 'snow') return x.code in TO_STEADY ? rainWord(x) : cm < T.snowCm ? 'etwas Schnee' : cm >= T.muchSnowCm ? 'viel Schnee' : rainWord(x);
  return mm <= T.dropsMm ? WORD_DROPS : x.code in TO_STEADY || isDrizzle(x.code) || mm >= T.someMm ? rainWord(x) : 'etwas Regen';
}

/** Fällt es schon, heißt auch gefrierender Regen, was er ist: „Noch Glatteis, danach …“ verspräche, dass es dann weg ist */
const fallWord = (x) => (x.sort === 'ice' ? (isDrizzle(x.code) ? RAIN_WORDS.iceDrizzle : RAIN_WORDS.ice) : word(x));

/** Der ganze Zeitraum ist nass: Das sagt schon alles, der Himmel dahinter fällt weg. long: „Dauerregen“ wie im Symbol */
function wetDay(x, night, long) {
  const strong = x.heavy ? `, ${RAIN_WORDS.heavy}` : '';
  if (x.sort === 'storm') return night ? 'mit Gewittern' : `immer wieder ${rainWord(x)}`;
  if (x.sort === 'ice') return `${night ? 'mit ' : ''}${rainWord(x)}`;
  if (x.sort === 'mix') return `nasskalt mit Regen und Schnee${strong}`;
  if (x.sort === 'snow') return `${night ? '' : 'winterlich '}mit ${x.cm >= T.muchSnowCm ? 'viel ' : x.cm < T.snowCm ? 'etwas ' : ''}Schnee${strong}`;
  if (long) return `Dauerregen${strong}`;
  if (x.heavy) return `regnerisch${strong}`;
  if (isDrizzle(x.code)) return night ? `mit ${RAIN_WORDS.drizzle}` : 'trüb und nieselig';
  return x.mm < T.sumMm ? `${night ? '' : 'trüb '}mit leichtem Regen` : night ? 'regnerisch' : 'grau und regnerisch';
}

/**
 * Fazit eines Zeitraums: { text, rain: was fällt oder null, own: ganzer Satz ohne „Heute“ oder „Abends“, sky: nur der Himmel,
 * list: genannte Niederschläge, full: der ganze Zeitraum ist nass, maybe: „Gewitter möglich“ }.
 * day: Aussage des Tages (js/day-story.js: dayStory), null: Das Fazit gilt der Nacht. soon: Regen von jetzt, der bis zu dieser Stunde
 * aufhört, bleibt weg (steht in still: „Noch …, danach …“)
 */
function verdict(d, idx, { day = null, soon = -1 } = {}) {
  const night = !day, h = d.hourly, s = skyPhrase(d, idx, night), wetAll = idx.filter((i) => isRainHour(d, i));
  const matters = (x) => x.storm || x.icy || x.mm >= T.soonMm;
  const list = events(wetAll).filter((e) => e.b > soon || matters(describe(d, wetAll.filter((i) => i >= e.a && i < e.b))));
  const maybe = day ? day.maybe : maybeStorm(h, idx, null);
  if (!list.length) {
    // Dasselbe Risiko wie in der Tageszeile: Neben 45 % steht nicht „trocken“, neben „Gewitter möglich“ auch nicht
    const risk = day ? day.risk : max(pick(h.pop, idx)), dry = maybe ? '' : dryWord(risk, day?.kind) ?? s.dry;
    return { rain: null, list, own: s.own, sky: s.text, maybe, text: [s.text, dry].filter(Boolean).join(dry?.startsWith('und') ? ' ' : ', ') };
  }
  const wet = wetAll.filter((i) => list.some((e) => i >= e.a && i < e.b)), x = rainStory(d, idx, wet, day ? { sun: day.sun, open: day.open } : {}), [first, ...then] = x.parts;
  if (x.full) {
    const whole = then.length && x.all.sort === 'mix' ? `nasskalt, erst ${word(first)}` : wetDay(first, night, DAY.rain.includes(day?.code));
    return { rain: x.all, list, maybe, full: true, text: [whole, ...(then.length ? [tellParts(then, word)] : [])].join(', ') };
  }
  return { rain: x.all, list, maybe, own: night, text: [night ? '' : s.wet || s.text, tellParts(x.parts, word)].filter(Boolean).join(', ') };
}

/** Der Niederschlag idx läuft schon und wechselt noch: „Regen, gleich Gewitter“ – sonst stünde „Noch Gewitter“ neben „Leichter Regen“.
 *  null: Er bleibt, was er ist, oder beginnt mit dem Gewitter. Beide Hälften nennen, was die Stunden selbst zeigen */
function turning(d, idx) {
  const { code } = d.hourly, now = codeSort(code[idx[0]]), at = idx.findIndex((i) => isPrecipCode(code[i]) && codeSort(code[i]) !== now);
  if (now === 'storm' || at < 0) return null;
  const [a, b] = [idx.slice(0, at), idx.slice(at)].map((part, k) => (k ? word : fallWord)(describe(d, part, { code: k ? null : code[idx[0]] })).replace('etwas ', ''));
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
  const wet = h.time.map((_, i) => i).filter((i) => i >= s && i <= end && isRainHour(d, i)), e = events(wet)[0];
  if (!e || (now ? e.a !== s : e.a >= from) || v.list.some((x) => x.a < e.b)) return null;
  const idx = wet.filter((i) => i < e.b), x = describe(d, idx, { code: now ? h.code[s] : null }), said = x.sort === 'mix' && now ? RAIN_WORDS.sleet : (now ? fallWord : word)(x);
  // „ein paar Tropfen“ passt zu „Vereinzelt …“, nicht zu „Leichter Regen“
  const what = (now && turning(d, idx)) || (said === WORD_DROPS && !FEW_CODES.has(h.code[e.a]) ? (isDrizzle(x.code) ? RAIN_WORDS.drizzle : 'etwas Regen') : said);
  const then = v.rain ? v.text : v.sky;
  return { rain: x, text: `${now ? 'Noch' : 'Nachts noch'} ${what}${then ? `, ${v.own ? '' : 'danach '}${then}` : ''}` };
}

// ---------- Zusätze ----------

/** Was am Zeitraum idx sonst auffällt, das Wichtigste zuerst. rain: was von jetzt an fällt (describe), Böen zählen ebenso ab jetzt:
 *  Der Hinweis „Sturmböen“ darüber wartet auch nicht auf den Morgen. ti: der Tag, für den das Fazit gilt; null: die Nacht.
 *  storm: Sturmwarnung des DWD in dieser Zeit (js/warnings.js: windWarning); ist sie stärker als die Vorhersage, gilt ihr Wert wie im Hinweis darüber.
 *  said: der erste Satz; Glatteis oder Glätte, die er schon nennt, stehen hier nicht noch einmal.
 *  Frost und Hitze zählen gerundet, wie die Zahl daneben: „Dauerfrost“ nicht neben 0°. Ergebnis: [{ text, urgent }] */
function extras(d, idx, rain, ti, maybe, said, storm) {
  const h = d.hourly, out = [], gust = max(h.gust.slice(d.hourIndex, idx.at(-1) + 1).filter((v) => v != null)) || 0, lo = min(pick(h.temp, idx)), night = ti == null, hi = night ? null : d.daily.tmax?.[ti];
  // am Tag dieselbe Schneehöhe wie in der Kachel „Niederschlag“ des Tagesdetails
  const cm = night ? rain.reduce((s, x) => s + x.cm, 0) : d.daily.left[ti].cm, deep = cm >= T.snowCm;
  const say = (text, urgent = false) => out.push({ text, urgent }), slip = rain.some((x) => x.black) ? RAIN_WORDS.blackIce : RAIN_WORDS.slippery, again = said.includes(slip);
  if (deep) say(`Rund ${U.snowDepth(cm, 0)} Neuschnee${again ? '' : `, ${slip}`}.`, true);
  else if (!again && rain.some((x) => x.icy)) say(slip === RAIN_WORDS.blackIce ? `${slip}.` : `${slip} möglich.`, true);
  if (maybe && !rain.some((x) => x.storm)) say('Gewitter möglich.', true);
  if (storm?.kmh > gust) say(`Böen bis ${U.wind(storm.kmh)}.`, true);
  else if (gust >= T.gustKmh) say(`Böen um ${U.wind(Math.round(gust / T.gustStep) * T.gustStep)}.`, gust >= T.stormKmh);
  if (night) {
    if (lo != null && U.tempBelow(lo, T.frostC)) say(`Frost bis ${U.temp(lo)}.`);
    else if (lo != null && !U.tempBelow(lo, T.warmNightC)) say(`Warm, kaum unter ${U.temp(lo)}.`);
    return out;
  }
  if (hi != null && !U.tempBelow(hi, T.hotC)) say(`Heiß, bis ${U.temp(hi)}.`);
  if (hi != null && U.tempBelow(hi, T.frostC)) say('Dauerfrost.');
  if (U.uvIndex(max(pick(h.uv, idx))) >= UV_LEVEL.veryHigh) say(hourOf(d, idx[0]) < T.halfFrom ? 'Mittags sehr hoher UV-Index.' : 'UV-Index noch sehr hoch.');
  return out;
}

// ---------- Morgen ----------

/** Ein ganzer Tag (js/days.js: byDay) in wenigen Wörtern: { text, sky: nur der Himmel, trocken, may: was trotzdem möglich ist }, null ohne Stunden */
function dayWord(d, di) {
  const idx = byDay(dayHours(d)[di]?.hours || []).map((x) => x.i);
  if (!idx.length) return null;
  const day = dayStory(d, di), wet = idx.filter((i) => isRainHour(d, i)), x = wet.length && rainStory(d, idx, wet, { sun: day.sun });
  // Dasselbe Risiko wie in der Tageszeile, dasselbe „Gewitter möglich“ wie im Tagesdetail
  const may = day.maybe ? 'Gewitter möglich' : !x && day.risk >= T.showerPop ? dryWord(day.risk, day.kind) : null;
  if (x) {
    const first = x.parts[0], then = x.parts.length > 1 && x.parts.at(-1), much = !then && first.sort === 'rain' && !first.heavy && !isDrizzle(first.code) && first.mm >= T.muchMm && !(first.code in TO_STEADY);
    return { may, text: much ? 'viel Regen' : then ? [first, then].map((p) => word(p).replace(/^(etwas|viel) /, '')).join(' und ') : word(first) };
  }
  const sky = daySky(d, idx);
  return sky == null ? null : { text: stepOf(sky) < 0 ? 'neblig' : skyWord(sky), sky: true, may };
}

/** „Morgen auch bedeckt, bis 12°.“, „Morgen eher heiter, bis 7°.“, „Morgen viel Regen, bis 9°.“ */
function tomorrow(d, ti) {
  const m = dayWord(d, ti + 1), hi = d.daily.tmax?.[ti + 1];
  if (!m) return '';
  const how = dayWord(d, ti)?.text === m.text ? 'auch ' : m.sky ? 'eher ' : '';
  return `Morgen ${how}${m.text}${m.may ? `, ${m.may}` : ''}${hi == null ? '' : `, bis ${U.temp(hi)}`}.`;
}
/** Ab Sonnenuntergang, spätestens ab T.tomorrowFrom Uhr Ortszeit (nach Mitternacht ist „heute“ schon der neue Tag) */
const showTomorrow = (d, ti, now, hour) => hour >= T.tomorrowFrom || (d.daily.sunset?.[ti] != null && now >= d.daily.sunset[ti]);

/**
 * Tagesfazit: [Fazit, Zusatz, …] nach Wichtigkeit. Tagsüber gilt es bis Mitternacht, vor Sonnenaufgang dem ganzen Tag, nach
 * Einbruch der Dunkelheit der Nacht.
 * @param d   Daten von „Heute“ (ctx.today.data)
 * @param now Zeit (s)
 * @param warnings Warnungen am Ort (ctx.warnings)
 */
export function dayText(d, now = Date.now() / 1000, warnings = []) {
  const h = d.hourly, s = d.hourIndex, ti = todayIndex(d, now), days = dayHours(d), hour = localParts(now, d.tz).h;
  const dayOf = (di) => byDay(days[di]?.hours || []).map((x) => x.i);
  const today = dayOf(ti).filter((i) => i >= s), light = today.filter((i) => h.isDay[i] === 1);
  const day = today.length > 0 && (hour < T.halfFrom || light.length >= DAY_LIGHT_H), next = dayOf(ti + 1);
  const idx = day ? today : h.time.map((_, i) => i).filter((i) => i >= s && (next.length ? i < next[0] : h.time[i] < now + T.trendH * HOUR_S));
  if (!idx.length) return [];
  // Nur Regen, der schon fällt, übernimmt still; kommt er erst, nennt ihn das Fazit wie die Tageszeile der Vorschau
  const run = events(h.time.map((_, i) => i).filter((i) => i >= s && i <= idx.at(-1) && isRainHour(d, i)))[0], wetNow = isPrecipCode(h.code[s]) && run?.a === s;
  const v = verdict(d, idx, { day: day ? dayStory(d, ti) : null, soon: wetNow ? Math.min(s + T.soonH, run.b) : -1 }), now0 = still(d, v, idx[0], idx.at(-1), !day);
  const lead = day ? (hour < T.halfFrom ? 'Heute' : 'Heute noch') : hour >= T.nightFrom ? 'Nachts' : 'Abends';
  const first = now0 ? now0.text : v.own ? v.text[0].toUpperCase() + v.text.slice(1) : `${lead} ${v.text}`;
  const storm = windWarning(warningsIn(warnings, [now, h.time[idx.at(-1)] + HOUR_S]));
  const more = extras(d, idx, [now0?.rain, v.rain].filter(Boolean), day ? ti : null, v.maybe, first, storm), of = (urgent) => more.filter((x) => x.urgent === urgent).map((x) => x.text);
  return [`${first}.`, ...of(true), showTomorrow(d, ti, now, hour) && tomorrow(d, ti), ...of(false)].filter(Boolean).map(glue);
}

/** Höchst- und Tiefstwert von heute (Wetterkopf) */
export function dayRange(d, now = Date.now() / 1000) {
  const i = todayIndex(d, now);
  return dayHours(d)[i] ? { hi: d.daily.tmax?.[i], lo: d.daily.tmin?.[i] } : { hi: null, lo: null };
}
