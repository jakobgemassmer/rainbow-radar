// Die Aussage eines Tages, einmal bestimmt: was fällt (Art und Stärke), wann es beginnt und endet, ob dazwischen etwas anderes fällt
// (Gewitter, gefrierender Regen, Schnee nach Regen), ob die Uhrzeit unsicher ist, wie groß das Risiko an einem trockenen Tag bleibt.
// Tageszeile (js/day-phrase.js), Fazit (js/day-text.js) und Tagesdetail (js/ui-forecast.js) formulieren sie nur. Welches Symbol der
// Tag trägt, entscheidet js/days.js; hier steht, was es in Worten heißt.
import { localParts } from './time.js';
import { SEGMENTS, dayHours, byDay, fromNow, isRainHour, isHeavyHour, rainCode, sunny, dayRain, maybeStorm } from './days.js';
import { DAY, DRIZZLE_CODES, FEW, FEW_CODES, TO_STEADY, isFreezing, isThunder } from './weathercodes.js';
import { codeSort, isBlackIce } from './wx.js';
import { RAIN_WORDS as W } from './config/display.js';
import { DAY_TEXT as T, SHOW_POP } from './config/thresholds.js';

const LONG = new Set([...DAY.rain, ...DAY.snow]);
const hourOf = (d, i) => localParts(d.hourly.time[i], d.tz).h;
const segOf = (h) => SEGMENTS.findIndex((s) => h < s.to);
/** Tageszeit (DAY_TEXT.parts) einer Stunde: { at, from } */
export const partOf = (d, i) => T.parts.find((p) => hourOf(d, i) < p.to);

// ---------- Was fällt ----------

/** Niederschläge aus den nassen Stunden wet: [{ a, b }] (b: erste trockene Stunde), kurze Lücken (T.gapH) zählen dazu */
export function events(wet) {
  const out = [];
  for (const i of wet) {
    const last = out.at(-1);
    if (last && i - last.b < T.gapH) last.b = i + 1;
    else out.push({ a: i, b: i + 1 });
  }
  return out;
}

/**
 * Was in den nassen Stunden wet fällt. code: aus derselben Regel wie das Tagessymbol (js/days.js: rainCode), außer er steht fest
 * (Symbol von jetzt); heavy: mindestens eine Stunde stark, black: Glatteis wie im Hinweis, icy: überhaupt etwas Gefrierendes
 */
export function describe(d, wet, { code = null, sun = false } = {}) {
  const h = d.hourly, sum = (k) => wet.reduce((s, i) => s + (h[k]?.[i] || 0), 0), c = code ?? rainCode(d, wet, sun);
  return { code: c, sort: codeSort(c), mm: sum('precip'), cm: sum('snow'), hours: wet.length, heavy: wet.some((i) => isHeavyHour(h, i)),
    icy: wet.some((i) => isFreezing(h.code[i])), black: wet.some((i) => isBlackIce(h.code[i], h.precip[i])), storm: wet.some((i) => isThunder(h.code[i])) };
}

/** Nieselregen, auch vereinzelt */
export const isDrizzle = (code) => DRIZZLE_CODES.has(code) || code === FEW.drizzle;
/** Was describe sagt, in Worten. Gefrierender Regen heißt wie der Hinweis „Glatteis“ oder „Glätte“, „Schauer“ heißt es genau dann, wenn das Symbol sie zeigt, „teils stark“ ab einer starken Stunde */
export function rainWord({ code, sort, heavy, black = !isDrizzle(code) }) {
  const showers = code in TO_STEADY, snow = sort === 'snow';
  if (sort === 'storm') return heavy ? W.heavyStorm : W.storm;
  if (sort === 'ice') return black ? W.blackIce : W.slippery;
  if (sort === 'mix') return `${W.mix}${heavy ? `, ${W.heavy}` : ''}`;
  if (heavy) return `${W.heavy}${showers ? `e ${snow ? W.snowShowers : W.showers}` : `er ${snow ? W.snowfall : W.rain}`}`;
  return showers ? (snow ? W.snowShowers : W.showers) : snow ? W.snow : isDrizzle(code) ? W.drizzle : W.rain;
}

// ---------- Wann ----------

/** Stunde, bis zu der die Hälfte eines Niederschlags { a, b } gefallen ist: „mittags“, wenn nach zwölf mehr fällt als davor */
function middle(d, { a, b }) {
  const mm = d.hourly.precip.slice(a, b).map((v) => v || 0), half = mm.reduce((s, v) => s + v, 0) / 2;
  let sum = 0;
  return half > 0 ? a + mm.findIndex((v) => (sum += v) >= half) : Math.floor((a + b - 1) / 2);
}

/**
 * Tageszeit der nassen Stunden wet im Zeitraum idx: { when, full: Der ganze Zeitraum ist nass }. sun: Schauer, open: Uhrzeit unsicher
 * („eher ab mittags“). Ein kurzer Niederschlag heißt nach der Stunde, bis zu der die Hälfte gefallen ist, ein langer nach seinem Beginn, einer von Anfang an nach dem Ende.
 */
function timing(d, idx, wet, { sun = false, open = false } = {}) {
  const list = events(wet), first = list[0], last = list.at(-1), start = idx[0], end = idx.at(-1) + 1;
  const full = wet.length >= T.wetShare * idx.length && first.a - start < T.longH;
  const mid = (e) => partOf(d, middle(d, e)).at, seg = (i) => segOf(hourOf(d, i));
  const toEnd = first.b >= end, long = first.b - first.a > T.longH, from = partOf(d, first.a);
  const said = (when) => ({ when, full: full && !sun }), maybe = (when) => said(open ? `eher ${when}` : when);
  if (full && !sun && hourOf(d, start) < T.halfFrom && seg(last.b - 1) === SEGMENTS.length - 1) return said('ganztags');
  if ((full && sun) || list.length > 2) return said('immer wieder');
  if (list.length > 1) return maybe([...new Set([mid(first), mid(last)])].join(' und '));
  if (first.a === start && !open) return said(toEnd ? 'weiterhin' : T.until.find((u) => (hourOf(d, first.b) || 24) <= u.to).name);
  if (!toEnd && long && seg(first.a) === 1 && seg(first.b - 1) === 2) return maybe('tagsüber');
  return maybe((toEnd && first.b - first.a > T.gapH) || (long && from !== partOf(d, first.b - 1)) ? from.from : mid(first));
}

// ---------- Beides zusammen ----------

/** Erst Regen, dann Schnee (oder umgekehrt): die Stunden davor und ab da; null: gemischt oder öfter gewechselt */
function changeAt(d, wet) {
  const sort = (i) => codeSort(d.hourly.code[i]), of = (hours) => codeSort(rainCode(d, hours));
  for (let k = 1; k < wet.length; k++) {
    const [a, b] = [wet.slice(0, k), wet.slice(k)], kinds = [sort(wet[k - 1]), sort(wet[k])];
    if (kinds[0] !== kinds[1] && !kinds.includes('mix') && of(a) === kinds[0] && of(b) === kinds[1]) return [a, b];
  }
  return null;
}

/**
 * Niederschlag der nassen Stunden wet im Zeitraum idx: { all: alles zusammen, when, full, parts: [{ when, …describe }] }. Meist ist es
 * ein Teil. Zwei sind es, wenn nur ein Stück davon Gewitter oder gefrierender Regen ist („Ganztags Regen, nachmittags Gewitter“) oder
 * wenn Regen in Schnee übergeht („Regen, abends Schnee“): Sonst stünde die Dauer des Regens neben einer Stunde Gewitter.
 */
export function rainStory(d, idx, wet, { sun = false, open = false } = {}) {
  const say = (hours) => describe(d, hours, { sun }), all = say(wet), at = timing(d, idx, wet, { sun: all.code in TO_STEADY, open });
  const { code } = d.hourly, is = all.sort === 'storm' ? isThunder : all.sort === 'ice' ? isFreezing : null;
  const one = { all, ...at, parts: [{ ...all, when: at.when }] };
  if (is) {
    const side = wet.filter((i) => is(code[i])), rest = wet.filter((i) => !is(code[i]) && !FEW_CODES.has(code[i])), when = side.length && timing(d, idx, side).when;
    if (!side.length) return one;
    // Daneben nur ein paar Tropfen: Die Tageszeit gilt dem Gewitter
    if (!rest.length) { const own = timing(d, idx, side, { open }); return { ...one, ...own, parts: [{ ...all, when: own.when }] }; }
    const main = say(rest), whole = timing(d, idx, wet, { sun: main.code in TO_STEADY, open });
    if (when === whole.when.replace('eher ', '')) return { ...one, ...whole, parts: [{ ...all, when: whole.when }] };
    // An einem Gewittertag kann der übrige Regen seinerseits nur stundenweise gefrieren
    const before = main.sort === 'ice' ? rainStory(d, idx, rest, { sun, open }).parts : [main], own = main.sort === 'ice' && before.length === 1;
    return { all, ...whole, parts: [{ ...before[0], when: own ? before[0].when : whole.when }, ...before.slice(1), { ...say(side), code: all.code, when }] };
  }
  const change = all.sort === 'mix' && changeAt(d, wet);
  if (!change) return one;
  // ohne „Schauer“: Das gemeinsame Symbol zeigt keine
  const [a, b] = change, before = a[0] - idx[0] < T.longH ? '' : timing(d, idx, a, { open }).when;
  return { all, ...at, parts: [{ ...describe(d, a), when: before }, { ...describe(d, b), when: timing(d, idx, b).when }] };
}

/** Teile einer Aussage als Text: „ab mittags Regen, abends Gewitter“; word: Wörter dafür (rainWord) */
export const tellParts = (parts, word = rainWord) => parts.map((p) => [p.when, word(p)].filter(Boolean).join(' ')).join(', ');

/**
 * Aussage zu Tag i, heute ab jetzt: { code: Symbol, risk (%), kind: Art des Risikos, open: Uhrzeit unsicher, maybe: „Gewitter möglich“,
 * sun: Schauer statt Regen, idx: Stunden, für die sie gilt, rain: rainStory oder null, night: Es fällt nur in der Nacht vor dem Tag,
 * strong: Was das Symbol zeigt, ist teils stark }
 */
export function dayStory(d, i) {
  const code = d.daily.code[i], { hours } = dayHours(d)[i], left = fromNow(d, hours.map((x) => x.i)), { risk, kind } = dayRain(d, i);
  const day = byDay(hours).map((x) => x.i).filter((k) => left.includes(k)), wetOf = (idx) => idx.filter((k) => isRainHour(d, k));
  const night = !wetOf(day).length && wetOf(left).length > 0, idx = night || !day.length ? left : day, wet = wetOf(idx);
  // „Dauerregen“ zeigt auch mit Sonne keine Schauer
  const sun = !LONG.has(code) && !!sunny(d, i, left), open = !!d.daily.timeOpen?.[i], rain = wet.length ? rainStory(d, idx, wet, { sun: sun && !night, open }) : null;
  return { code, risk, kind, open, maybe: maybeStorm(d.hourly, left, code), sun, idx, rain, night, strong: !!rain && !night && (rain.all.sort === 'mix' ? rain.all : rain.parts.at(-1)).heavy };
}

/** Wie trocken ein Zeitraum ohne Regensymbol ist, nach dem Risiko (%): null: trocken; Art 'snow' | 'mix' | 'rain' */
export const dryWord = (risk, kind) => (risk >= T.showerPop ? `${kind === 'snow' ? W.snowShowers : W.showers} möglich` : risk >= SHOW_POP ? 'meist trocken' : null);
