// „Regen in X Minuten“ (Auswertung des Radars, js/rain-soon.js) und die Niederschlags-Regeln dazu (js/wx.js),
// ohne Browser. Aufruf: node tests/rain-soon.test.mjs
import { timeline, rainText, barHeight, modelAt, nowCode, radarHours, spanWords, STEP } from '../js/rain-soon.js';
import { RADAR_SPAN_MIN as SPAN } from '../js/config/thresholds.js';
import { wxText, wxIconKey, SLEET, DAY } from '../js/weathercodes.js';
import { dbzToRate } from '../js/radar-tiles.js';
import { dryCode, typeCode, precipType, precipKind, isSnowy, snowMajority, withRate, kindOf, codeKind, steady } from '../js/wx.js';
import { SNOW_SHARE, SNOW_CM_PER_MM, KIND_SHARE, DRIZZLE_MAX, WET_DBZ } from '../js/config/thresholds.js';
import { radarDue } from '../js/radar-source.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

// ---------- Radarliste: neu laden im 10-min-Takt ----------
{
  const n = 1_800_000_000; // Uhrzeit (s) des neuesten Bildes, z. B. 13:10
  const at = (sec) => (n + sec) * 1000;
  check('Radar: vor dem nächsten Bild kein Abruf', !radarDue(n, at(60), at(9 * 60)));
  check('Radar: 13:20:20 noch nicht (erst 30 s nach dem Bild)', !radarDue(n, at(9 * 60 + 30), at(10 * 60 + 20)));
  check('Radar: Bild fällig (13:20:30) -> sofort neu, auch wenn die Liste erst 1 min alt ist', radarDue(n, at(9 * 60 + 30), at(10 * 60 + 30)));
  check('Radar: fällig, aber gerade (vor 5 s) nachgesehen -> noch nicht', !radarDue(n, at(10 * 60 + 35), at(10 * 60 + 40)));
  check('Radar: fällig, vor 11 s nachgesehen -> erneut (alle 10 s)', radarDue(n, at(10 * 60 + 35), at(10 * 60 + 46)));
  check('Radar: Bild bleibt lange aus -> nur alle 5 min', !radarDue(n, at(25 * 60), at(28 * 60)) && radarDue(n, at(25 * 60), at(31 * 60)));
  check('Radar: ohne Bild alle 5 min', !radarDue(null, at(0), at(4 * 60)) && radarDue(null, at(0), at(6 * 60)));
}

// ---------- Regen in X Minuten ----------
const T0 = Date.UTC(2026, 5, 1, 10, 0) / 1000; // 12:00 in Berlin
const TZ = 'Europe/Berlin';
/** Hochrechnung mit nassen Minutenbereichen [von, bis) ab dem Radarbild; snow/rate je Bereich */
function nc(ranges = [], { rate = 1, snow = false } = {}) {
  const steps = [];
  for (let lead = 0; lead <= 120; lead += STEP) {
    const r = ranges.find(([a, b]) => lead >= a && lead < b);
    steps.push({ lead, cover: r ? 0.8 : 0, rate: r ? (r[2] ?? rate) : 0, peak: 0, snow: !!r && snow });
  }
  return { t0: T0, steps, near: 0 };
}
const say = (ranges, opt, now = T0 + 60, model = null) => rainText(timeline(nc(ranges, opt), now, model), TZ);

const tl = timeline(nc(), T0 + 7 * 60);
check('Zeitleiste: 19 Punkte ab dem 5-min-Raster vor jetzt', tl.length === SPAN / STEP + 1 && tl[0].t === T0 + 300 && tl.at(-1).t === T0 + 300 + SPAN * 60);
check('Zeitleiste: verlässlich bis +50 min ab Radarbild', tl.filter((x) => x.sure).length === 10);
check('Zeitleiste: altes Radarbild -> keine Aussage', timeline(nc(), T0 + 40 * 60) === null);
check('Trocken: keine Zeile', say([]) === null);
check('Regen kommt', say([[20, 45]]).title === 'Leichter Regen ab ca. 12:20' && say([[20, 45]]).sub === 'Etwa 25 Min., danach trocken', JSON.stringify(say([[20, 45]])));
check('Starker kurzer Schauer', say([[20, 30]], { rate: 8 }).title === 'Kurzer Schauer gegen 12:20' && say([[20, 30]], { rate: 8 }).sub === 'Stark, nach ca. 10 Min. vorbei', JSON.stringify(say([[20, 30]], { rate: 8 })));
check('Zeitspanne in Worten (RAIN_LONG_MIN)', spanWords(60) === '1 Stunde' && spanWords(90) === '1,5 Stunden' && spanWords(120) === '2 Stunden' && spanWords(45) === '45 Minuten',
  [60, 90, 120, 45].map(spanWords).join(' / '));
check('Regen hört auf', say([[0, 25]]).title === 'Leichter Regen hört gegen 12:25 auf' && say([[0, 25]]).sub === 'Danach über 1 Stunde trocken');
check('Regen hört später auf', say([[0, 35]]).sub === 'Danach trocken bis mind. 13:30', JSON.stringify(say([[0, 35]])));
// Magdeburg: nur der letzte Punkt trocken -> nicht „hört gegen 13:30 auf, danach trocken bis mind. 13:30“
check('Kurze Lücke am Ende der Hochrechnung ist kein Ende', say([[0, 89]]).title === 'Leichter Regen hält an' && say([[0, 89]]).sub === 'Mindestens bis 13:25'
  && say([[20, 79]]).sub === 'Hält mindestens bis 13:15 an' && say([[0, 70]]).title === 'Leichter Regen hört gegen 13:10 auf',
  [[[0, 89]], [[20, 79]], [[0, 70]]].map((r) => JSON.stringify(say(r))).join(' '));
check('Regen hört auf, kommt wieder', say([[0, 20], [40, 70]]).sub === 'Ab ca. 12:40 wieder Regen' && say([[0, 20], [70, 121]]).sub === 'Ab ca. 13:10 evtl. wieder Regen', JSON.stringify(say([[0, 20], [40, 70]])));
check('Regen hält an', say([[0, 121]], { rate: 8 }).title === 'Starker Regen hält an' && say([[0, 121]], { rate: 8 }).code === 65 && say([[0, 121]]).sub === 'Mindestens bis 13:30');
check('Satz nennt die Stärke wie das Symbol (leicht / – / stark)', say([[0, 121]], { rate: 1 }).title === 'Leichter Regen hält an' && say([[0, 121]], { rate: 6 }).title === 'Regen hält an'
  && say([[0, 121]], { rate: 0.6, snow: true }).title === 'Leichter Schneefall hält an' && say([[0, 121]], { rate: 3, snow: true }).title === 'Schneefall hält an'
  && say([[0, 121]], { rate: 5, snow: true }).title === 'Starker Schneefall hält an' && say([[20, 45, 1], [45, 60, 9]]).title === 'Starker Regen ab ca. 12:20');
// Dresden: jetzt leichter Regen, ab +55 min (unsicher) stark -> nicht „Starker Regen hält an“
check('Hält an, später stärker: steht darunter', say([[0, 55, 1.5], [55, 121, 9]]).title === 'Leichter Regen hält an'
  && say([[0, 55, 1.5], [55, 121, 9]]).sub === 'Ab ca. 12:55 evtl. stärker' && say([[0, 55, 1.5], [55, 121, 9]]).code === 61
  && say([[0, 30, 1.5], [30, 121, 9]]).sub === 'Ab ca. 12:30 stärker' && say([[0, 121, 9]]).sub === 'Mindestens bis 13:30', JSON.stringify(say([[0, 55, 1.5], [55, 121, 9]])));
// Später anders: steht darunter (Stufe „stark“ wie im Symbol)
check('Hält an, später schwächer: steht darunter', say([[0, 30, 9], [30, 121, 1.5]]).title === 'Starker Regen hält an' && say([[0, 30, 9], [30, 121, 1.5]]).sub === 'Ab ca. 12:30 schwächer',
  JSON.stringify(say([[0, 30, 9], [30, 121, 1.5]])));
{
  const turn = (snowFrom, first) => rainText(timeline({ ...nc([[0, 121]]), steps: nc([[0, 121]]).steps.map((x) => ({ ...x, snow: (x.lead >= snowFrom) !== first })) }, T0 + 60), TZ);
  check('Hält an, Wechsel Regen/Schnee: steht darunter', turn(40, false).title === 'Leichter Regen hält an' && turn(40, false).sub === 'Ab ca. 12:40 Schnee'
    && turn(40, true).title === 'Schneefall hält an' && turn(40, true).sub === 'Ab ca. 12:40 Regen', `${JSON.stringify(turn(40, false))} ${JSON.stringify(turn(40, true))}`);
}
// Regel: Titel = jetzt bzw. die kommende Phase, Untertitel = was folgt; Regen/Schnee je Abschnitt, nicht über alles
{
  const mixed = (ranges) => { const n = nc(ranges.map(([a, b, r]) => [a, b, r])); // [von, bis, Rate, Schnee]
    n.steps = n.steps.map((x) => ({ ...x, snow: ranges.some(([a, b, , sn]) => sn && x.lead >= a && x.lead < b) })); return rainText(timeline(n, T0 + 60), TZ); };
  const shower = mixed([[20, 30, 8, false], [60, 121, 1, true]]), back = mixed([[0, 20, 1, false], [40, 50, 1, true]]);
  const strongSnow = mixed([[0, 20, 1, false], [40, 50, 5, true]]), sameAgain = mixed([[0, 20, 1, true], [40, 50, 1, true]]);
  check('Satz: jede Zeile nach ihrem Abschnitt (Regenschauer vor Schnee; nach Regen kommt Schnee, nicht „wieder“)',
    shower.title === 'Kurzer Schauer gegen 12:20' && shower.code === 65 && back.title === 'Leichter Regen hört gegen 12:20 auf' && back.sub === 'Ab ca. 12:40 Schnee'
    && strongSnow.sub === 'Ab ca. 12:40 starker Schneefall' && sameAgain.sub === 'Ab ca. 12:40 wieder Schnee'
    // jetzt Regen, gleich danach Schnee (Mehrheit): Titel sagt Regen, also kein „wieder Schnee“
    && mixed([[0, 5, 1, false], [5, 20, 1, true], [40, 50, 1, true]]).sub === 'Ab ca. 12:40 Schnee',
    [shower, back, strongSnow, sameAgain, mixed([[0, 5, 1, false], [5, 20, 1, true], [40, 50, 1, true]])].map((t) => JSON.stringify(t)).join(' '));
}
check('Pause, danach stark: „wieder starker Regen“', say([[0, 25, 1], [50, 121, 9]]).sub === 'Ab ca. 12:50 wieder starker Regen'
  && say([[0, 25, 1], [50, 121, 1]]).sub === 'Ab ca. 12:50 wieder Regen' && say([[0, 25, 1], [50, 121, 9]], { snow: true }).sub === 'Ab ca. 12:50 wieder starker Schneefall',
  JSON.stringify(say([[0, 25, 1], [50, 121, 9]], { snow: true })));
check('Später: nur „möglich“', say([[70, 121]]).title === 'Leichter Regen möglich ab ca. 13:10' && say([[70, 121]]).sub === 'Zeitpunkt noch unsicher');
check('Unsicher: einzelner nasser Punkt am Ende ist Rauschen', say([[90, 95]]) === null && say([[85, 95]]).code === 61);
check('Schnee', say([[10, 121]], { snow: true }).title === 'Schneefall ab ca. 12:10' && say([[10, 121]], { snow: true }).code === 73);
check('Kurze Lücken (bis 15 min) sind kein Ende', say([[0, 20], [25, 121]]).title === 'Leichter Regen hält an' && say([[0, 40], [55, 121]]).title === 'Leichter Regen hält an');
// Symbol zum Satz: Stärke wie Hero und Stundenleiste (Eisleben: leichter Schnee jetzt -> zwei Flocken, nicht drei)
check('Symbol zum Satz: Schnee nach Stärke', say([[0, 121]], { rate: 0.6, snow: true }).code === 71 && say([[0, 121]], { rate: 2, snow: true }).code === 73
  && say([[0, 121]], { rate: 5, snow: true }).code === 75 && say([[0, 55, 0.6], [55, 121, 5]], { snow: true }).code === 71);
check('Symbol zum Satz: kommt erst -> stärkste Stelle', say([[20, 45, 1], [45, 60, 3]]).code === 63 && say([[20, 30]], { rate: 8 }).code === 65 && say([[70, 121]], { rate: 0.5, snow: true }).code === 71);
// Untertitel passen in eine Zeile (höchstens 32 Zeichen, auch mit Schnee-Wörtern)
{
  const all = [[[[20, 45]]], [[[20, 30]], { rate: 8, snow: true }], [[[0, 25]]], [[[0, 35]], { snow: true }], [[[0, 20], [70, 121]], { snow: true }],
    [[[0, 121]], { rate: 6, snow: true }], [[[0, 55, 0.5], [55, 121, 6]], { snow: true }], [[[70, 121]], { snow: true }], [[[20, 121]], { snow: true }], [[[10, 90]], { snow: true }]].map((a) => say(...a));
  const long = all.filter((t) => t.sub.length > 32);
  check('Untertitel kurz (eine Zeile)', !long.length, long.map((t) => t.sub).join(' | '));
}
// Abgleich mit dem Modell (Stundenleiste: 12 Uhr, 13 Uhr, …)
{
  const hourly = (cloud, precip) => ({ time: [T0 - 3600, T0, T0 + 3600, T0 + 7200, T0 + 10800], cloud, precip });
  const m = modelAt(hourly([0, 5, 10, 80, 80], [0, 0, 0, 0.4, 0]));
  check('Modell: Bewölkung zwischen zwei Stunden (größerer Wert), Niederschlag der Stundenspalte',
    m(T0 + 1800).cloud === 10 && m(T0 + 3700).cloud === 80 && m(T0 + 3700).wet === false && m(T0 + 7300).wet === true && m(T0 - 7200) === null);
  const p = timeline(nc([[0, 121]], { snow: true }), T0 + 60, modelAt({ time: [T0, T0 + 3600, T0 + 7200, T0 + 10800], cloud: [5, 5, 80, 80], precip: [0, 0.5, 0.5, 0.5] }));
  check('Echos bei klarem Himmel: trocken, ab Bewölkung zählt das Radar', !p[0].wet && !p[11].wet && p[13].wet, p.map((x) => +x.wet).join(''));
  check('Ohne Modellwerte zählt das Radar', timeline(nc([[0, 121]]), T0 + 60, modelAt({ time: [], cloud: [] }))[0].wet);
  // Nürnberg: Schnee jetzt, kurze Lücke, Modell meldet für die nächsten Stunden weiter Schnee
  const snowy = modelAt(hourly([100, 100, 100, 100, 100], [1.5, 1.5, 1.5, 1.2, 0.8]));
  const n = say([[0, 40], [50, 65]], { snow: true }, T0 + 60, snowy);
  check('Lücke und Modell sagt weiter Schnee: „lässt nach“, nicht „hört auf“', n.title === 'Schneefall lässt gegen 13:05 nach' && n.sub === 'Später zeitweise wieder Schnee', JSON.stringify(n));
  const dryLater = modelAt(hourly([100, 100, 100, 100, 100], [1.5, 1.5, 0, 0, 0]));
  check('Modell danach trocken: „hört auf“', say([[0, 40]], {}, T0 + 60, dryLater).title === 'Leichter Regen hört gegen 12:40 auf');
  check('Unsicherer Bereich nur, wenn auch das Modell Niederschlag hat', say([[70, 121]], {}, T0 + 60, dryLater) === null && say([[70, 121]], {}, T0 + 60, snowy).title === 'Leichter Regen möglich ab ca. 13:10');
}
// „Jetzt“ passend zum Radar
{
  const wet = timeline(nc([[0, 121]], { rate: 3 }), T0 + 60), dry = timeline(nc([]), T0 + 60), snow = timeline(nc([[0, 121]], { rate: 0.5, snow: true }), T0 + 60);
  check('Jetzt: Modell Regen, Radar überall trocken -> Bewölkung', nowCode({ code: 61, cloud: 50 }, dry) === 2 && nowCode({ code: 80, cloud: 95 }, dry, 0.01) === 3);
  check('Jetzt: Modell Niesel, Radar trocken -> vereinzelt Niesel', nowCode({ code: 51, cloud: 87 }, dry) === 151);
  check('Jetzt: Modell Regen/Schnee, Schauer in der Nähe -> vereinzelt', nowCode({ code: 61, cloud: 90 }, dry, 0.2) === 161 && nowCode({ code: 73, cloud: 90 }, dry, 0.2) === 171);
  const patchy = timeline({ ...nc([[0, 121]], { rate: 1 }), steps: nc([[0, 121]], { rate: 1 }).steps.map((x) => ({ ...x, cover: x.cover && 0.45 })) }, T0 + 60);
  check('Jetzt: Modell trocken, Radar lückenhaft -> vereinzelt Regen', nowCode({ code: 3, cloud: 90 }, patchy) === 161);
  check('Jetzt: Modell klar, Radar Regen/Schnee -> nach Stärke', nowCode({ code: 0, cloud: 0 }, wet) === 63 && nowCode({ code: 3, cloud: 90 }, snow) === 71);
  check('Jetzt: einig oder ohne Radar -> Modell', nowCode({ code: 63, cloud: 90 }, wet) === 63 && nowCode({ code: 51, cloud: 90 }, null) === 51 && nowCode({ code: 95, cloud: 90 }, dry) === 95);
  const heavyNow = timeline(nc([[0, 121]], { rate: 9 }), T0 + 60), lightNow = timeline(nc([[0, 55, 1.5], [55, 121, 9]]), T0 + 60);
  check('Jetzt: beide Regen -> Stärke laut Radar, Art laut Modell', nowCode({ code: 61, cloud: 100 }, heavyNow) === 65 && nowCode({ code: 65, cloud: 100 }, wet) === 63
    && nowCode({ code: 82, cloud: 100 }, heavyNow) === 65 && nowCode({ code: 51, cloud: 100 }, wet) === 63 && nowCode({ code: 51, cloud: 100 }, lightNow) === 61);
  const drizzle = timeline(nc([[0, 121]], { rate: DRIZZLE_MAX }), T0 + 60);
  check(`„Nieselregen“ bis ${DRIZZLE_MAX} mm je Stunde, auch gefrierend`, nowCode({ code: 51, cloud: 100 }, drizzle) === 51 && [51, 53, 55, 61].every((c) => withRate(c, DRIZZLE_MAX, false) === 51 && withRate(c, DRIZZLE_MAX + 0.1, false) === 61) && withRate(80, 0.1, false) === 80
    && [56, 57, 66, 67].every((c) => withRate(c, DRIZZLE_MAX, false) === 56 && withRate(c, DRIZZLE_MAX + 0.1, false) === 66) && withRate(61, (0.1 + 0.2 + 0.3) / 3, false) === 51 && dbzToRate(WET_DBZ) > DRIZZLE_MAX && wxText(66) === 'Gefrierender Regen');
  check('Schneeregen laut Modell bleibt, wenn das Radar Niederschlag misst', nowCode({ code: SLEET, cloud: 100 }, wet) === SLEET && nowCode({ code: SLEET, cloud: 100 }, dry, 0.2) === 161);
  // Fall Kreuzberg: Modell „Leichte Regenschauer“, Radar leichter Regen -> Hero, „Jetzt“ und Satz sagen „Leichter Regen“
  const light = timeline(nc([[0, 121]], { rate: 1 }), T0 + 60);
  check('Jetzt: Schauer heißen „jetzt“ wie Dauerregen/-schnee gleicher Stärke, auch ohne Radar',
    nowCode({ code: 80, cloud: 100 }, light) === 61 && nowCode({ code: 80, cloud: 100 }, light) === rainText(light, TZ).code
    && nowCode({ code: 81, cloud: 100 }, wet) === 63 && nowCode({ code: 81, cloud: 90 }, null) === 63 && nowCode({ code: 82, cloud: 90 }, null) === 65
    && nowCode({ code: 85, cloud: 90 }, null) === 71 && nowCode({ code: 86, cloud: 90 }, null) === 75 && nowCode({ code: 85, cloud: 100 }, snow) === 71);
  // Fällt schon etwas: Satz mit Wort und Symbol des Heros (nowCode) – auch Niesel, gefrierend, vereinzelt, Regen/Schnee
  const agree = (cur, tl, near) => { const c = nowCode(cur, tl, near), t = rainText(tl, TZ, c); return t.code === c && t.title.startsWith(wxText(c)); };
  const half = timeline({ ...nc([[0, 121]], { rate: 0.3 }), steps: nc([[0, 121]], { rate: 0.3 }).steps.map((x) => ({ ...x, cover: x.cover && 0.45 })) }, T0 + 60);
  const turns = timeline({ ...nc([[0, 121]]), steps: nc([[0, 121]]).steps.map((x) => ({ ...x, snow: x.lead >= 10 })) }, T0 + 60);
  check('Jetzt: Satz und Hero einig, wenn es schon fällt',
    agree({ code: 51, cloud: 100 }, timeline(nc([[0, 121]], { rate: 0.3 }), T0 + 60)) && agree({ code: 66, cloud: 100 }, light)
    && agree({ code: 3, cloud: 100 }, half) && agree({ code: 61, cloud: 100 }, turns) && agree({ code: 80, cloud: 100 }, light)
    && rainText(turns, TZ, nowCode({ code: 61, cloud: 100 }, turns)).title.startsWith('Leichter Regen'));
  check('Jetzt: Gewitter im Hero -> Satz nennt den Regen', rainText(light, TZ, 95).title === 'Leichter Regen hält an' && rainText(light, TZ, 95).code === 61);
  check('Jetzt: Symbol und Satz einig (leicht jetzt, stark später)', nowCode({ code: 63, cloud: 100 }, lightNow) === 61 && rainText(lightNow, TZ).title === 'Leichter Regen hält an');
}
// „Jetzt“ und nächste Stunde: Menge, Regenrisiko, Symbol mit dem Radar abgleichen
{
  // Radarbild 12:00 (T0), jetzt 12:05. Stundenspalten ab 11:40 (ofs), damit wie um 12:25 mit Radarbild
  // 12:20 die ersten 10 min der nächsten Stunde noch verlässlich (bis +50 min) abgedeckt sind
  const H = (precip, code, pop, ofs = 20) => ({ time: [0, 1, 2].map((k) => T0 - ofs * 60 + k * 3600), precip, code, pop, snow: [0, 0, 0], cloud: [80, 80, 80] });
  const now = T0 + 300;
  const run = (ranges, h, opt) => { const m = modelAt(h); return radarHours(h, 0, timeline(nc(ranges, opt), now, m), now); };
  // Modell Regen, Radar trocken: Jetzt stark, nächste Stunde leicht reduziert
  const a = run([], H([1.5, 2, 1], [63, 63, 61], [70, 70, 60]));
  check('Stunden: ohne Radar unverändert', radarHours(H([1, 1, 1], [61, 61, 61], [50, 50, 50]), 0, null, now).precip.join() === '1,1,1');
  check('Stunden: Modell Regen, Radar trocken -> Jetzt fast trocken', a.precip[0] === 0.3 && a.pop[0] === 15, `${a.precip[0]} mm, ${a.pop[0]} %`);
  check('Stunden: nächste Stunde nur leicht angepasst', a.precip[1] > 0.5 && a.precip[1] < 2 && a.pop[1] > 15 && a.pop[1] < 70, `${a.precip[1]} mm, ${a.pop[1]} %`);
  check('Stunden: nächste Stunde Radar verlässlich trocken -> vereinzelt Regen', a.code[1] === 161, String(a.code[1]));
  check('Stunden: übernächste Stunde bleibt Modell', a.precip[2] === 1 && a.code[2] === 61 && a.pop[2] === 60);
  // Modell trocken, Radar: Schauer jetzt bis +70 min (4 mm/h)
  const b = run([[0, 70]], H([0, 0, 0], [2, 2, 2], [10, 10, 10]), { rate: 4 });
  check('Stunden: Radar Schauer, Modell trocken -> Jetzt Menge und Risiko hoch', b.precip[0] >= 2 && b.pop[0] >= 80, `${b.precip[0]} mm, ${b.pop[0]} %`);
  check('Stunden: nächste Stunde Regen nach abgeglichener Menge', b.precip[1] > 0 && b.code[1] === 61, `${b.precip[1]} mm, Code ${b.code[1]}`);
  // Schnee: nur das Radar hat Niederschlag -> Schneehöhe aus der Menge
  const c = run([[0, 121]], H([0, 0, 0], [3, 3, 3], [10, 10, 10]), { rate: 1, snow: true });
  check('Stunden: Radar Schnee -> Schneehöhe ≈ 0,7 cm je mm, Symbol Schnee', c.snow[0] > 0 && Math.abs(c.snow[0] - c.precip[0] * 0.7) < 0.01 && c.code[1] === 71, `${c.precip[0]} mm, ${c.snow[0]} cm, Code ${c.code[1]}`);
  // Gewitter bleibt; zu wenig verlässliche Punkte -> Symbol nur nach Menge
  // Regen/Schnee laut Radar (Fall Kreuzberg: Modell „Leichter Regen“, Radar Schnee)
  const sn = timeline(nc([[0, 121]], { rate: 1, snow: true }), T0 + 60), rn = timeline(nc([[0, 121]], { rate: 1 }), T0 + 60);
  check('Jetzt: Modell Regen, Radar Schnee -> Schnee in Radarstärke', nowCode({ code: 61, cloud: 100 }, sn) === 73 && nowCode({ code: 65, cloud: 100 }, sn) === 73 && nowCode({ code: 80, cloud: 100 }, sn) === 73);
  check('Jetzt: Modell Schnee, Radar Regen -> Regen', nowCode({ code: 73, cloud: 100 }, rn) === 61 && nowCode({ code: 85, cloud: 100 }, rn) === 61);
  check('Jetzt: gefrierender Regen bleibt', nowCode({ code: 66, cloud: 100 }, sn) === 66);
  const k = run([[0, 121]], { ...H([0.8, 0.6, 0.4], [61, 61, 61], [60, 60, 60]), snow: [0.4, 0.3, 0.1] }, { rate: 1, snow: true });
  check('Stunden: Modell Regen, Radar Schnee -> nächste Stunde Schnee, Balken überwiegend Schnee', k.code[1] === 71 && k.snow[0] / 0.7 >= k.precip[0] * 0.5 && k.snow[1] / 0.7 >= k.precip[1] * 0.5, `Code ${k.code[1]}, ${k.precip[0]} mm/${k.snow[0]} cm, ${k.precip[1]} mm/${k.snow[1]} cm`);
  check('Nebel weicht gemessenem Regen, sonst bleibt er', nowCode({ code: 45, cloud: 100 }, rn) === 61 && nowCode({ code: 45, cloud: 100 }, timeline(nc([]), T0 + 60)) === 45 && nowCode({ code: 45, cloud: 100 }, null) === 45);
  check('Stunden: Gewitter-Symbol bleibt', run([], H([3, 3, 3], [95, 95, 95], [80, 80, 80])).code[1] === 95);
  const hl = H([0, 2, 0], [2, 63, 2], [10, 70, 10], 10); // nächste Stunde ab +50 min: kaum verlässlich
  const late = radarHours(hl, 0, timeline(nc([]), now, modelAt(hl)), now);
  check('Stunden: kaum verlässliches Radar in der nächsten Stunde -> es bleibt Regen, Stärke nach der Menge', late.code[1] === 61 && late.precip[1] > 1, `${late.precip[1]} mm, Code ${late.code[1]}`);
}
check('Balken: trocken 0, nass mindestens 0,15, höchstens 1',
  barHeight({ wet: false, rate: 5, cover: 1 }) === 0 && barHeight({ wet: true, rate: 0.1, cover: 0.35 }) >= 0.15 && barHeight({ wet: true, rate: 80, cover: 1 }) === 1);

// ---------- Wetter-Code passend zur Menge ----------
check('Regen-Code ohne Menge: Stufe der Bewölkung', dryCode(61, 0, 100) === 3 && dryCode(80, 0, 60) === 102 && dryCode(51, 0.05, null) === 3);
check('Regen-Code mit Menge bleibt', dryCode(61, 0.1, 100) === 61 && dryCode(61, null, 100) === 61 && dryCode(3, 0, 100) === 3 && dryCode(95, 0, 100) === 95);

check('Typ nach Schneeanteil: überwiegend Schnee -> Schnee-Code gleicher Stärke', typeCode(61, 0.8, 0.5) === 71 && typeCode(63, 3, 2) === 73 && typeCode(81, 2, 1.4) === 85 && typeCode(51, 0.2, 0.14) === 71);
check('Typ nach Schneeanteil: überwiegend Regen -> Regen-Code', typeCode(71, 1, 0.14) === 61 && typeCode(86, 5, 0) === 81 && typeCode(61, 1, 0.1) === 61);
check('Typ nach Schneeanteil: dazwischen Schneeregen, genau an den Grenzen Regen bzw. Schnee', typeCode(61, 1, 0.3) === SLEET && typeCode(86, 1, 0.5) === SLEET
  && kindOf(KIND_SHARE.rain) === 'rain' && kindOf(KIND_SHARE.snow) === 'snow' && kindOf(0.5) === 'mix' && typeCode(SLEET, 1, 0) === 61 && typeCode(SLEET, 0.9, 0.63) === 71);
check('Typ: Stärke nach der Menge der Stunde, wie in „Heute“', typeCode(61, 0.1, 0) === 51 && typeCode(51, 0.4, 0) === 61 && typeCode(61, 3, 0) === 63 && typeCode(80, 0.1, 0) === 80);
check('Symbol, Text und Zeichen vor dem Risiko nennen dieselbe Art', [[61, 'rain'], [71, 'snow'], [SLEET, 'mix'], [DAY.mixed, 'mix'], [DAY.rain[0], 'rain'], [DAY.snow[1], 'snow']].every(([c, k]) => codeKind(c) === k && precipKind(0, 0, c, 9) === k)
  && wxText(SLEET) === 'Schneeregen' && wxText(DAY.mixed) === 'Regen und Schnee' && [SLEET, DAY.mixed].every((c) => wxIconKey(c, true) === 'sleet') && [56, 57, 66, 67].every((c) => wxIconKey(c, true) === 'freezing-rain'));
check('Dauerregen: dunkle Wolke nur in der oberen Stufe', wxIconKey(DAY.rain[0]) === 'rain' && wxIconKey(DAY.rain[1]) === 'heavy-rain' && wxIconKey(DAY.snow[0]) === 'snow' && wxIconKey(DAY.snow[1]) === 'heavy-snow' && DAY.rain.every((c) => wxText(c) === 'Dauerregen') && DAY.snow.every((c) => wxText(c) === 'Anhaltender Schneefall'));
check('Schauer ohne Sonne: gleiche Stärke, ohne Sonne im Symbol', steady(80, 1) === 61 && steady(82, 9) === 65 && steady(86, 5) === 75 && steady(63, 3) === 63);
check('Typ nach Schneeanteil: ohne Menge/Angabe, Gewitter, gefrierend unverändert', typeCode(61, 0, 0.5) === 61 && typeCode(71, 1, null) === 71 && typeCode(95, 2, 2) === 95 && typeCode(66, 1, 1) === 66 && typeCode(3, 1, 1) === 3);
check('Typ: vereinzelt Regen <-> Schnee', precipType(161, true) === 171 && precipType(171, false) === 161 && precipType(151, true) === 171);

check('Risiko-Symbol: Art nach Schneeanteil', precipKind(0.6, 0.42) === 'snow' && precipKind(1, 0.35) === 'mix' && precipKind(1.2, 0) === 'rain' && precipKind(1, 0.1) === 'rain');
{
  // eine Regel „überwiegend Schnee“: genau an der Schwelle zählt Schnee (überall ≥, auch im Tagesdiagramm)
  const atShare = SNOW_SHARE * SNOW_CM_PER_MM; // cm Schnee je 1 mm Niederschlag genau an der Schwelle
  check('Schnee-Regel: ab SNOW_SHARE Schnee, darunter Regen', isSnowy(1, atShare) && !isSnowy(1, atShare * 0.9) && !isSnowy(0, 1));
  check('Schnee-Regel: Mehrheit der Punkte', snowMajority(1, 2) === (SNOW_SHARE <= 0.5) && snowMajority(2, 2) && !snowMajority(0, 2));
}
check('Risiko-Symbol: ohne Menge nach Symbol bzw. Temperatur', precipKind(0, 0, 71, 2) === 'snow' && precipKind(0, 0, 3, -1) === 'snow' && precipKind(0, 0, 3, 4) === 'rain' && precipKind(0, 0, 61, null) === 'rain');

// Infoknopf der Radarkarte: Wörter und Mengen wie in der Regenzeile (Grenzen aus der Konfiguration)
{
  const { radarInfoHtml, legendBar } = await import('../js/radar-info.js');
  const bars = [legendBar(false), legendBar(true)].map((b) => b.match(/background:rgba\(([\d,.]+)\)/g) || []);
  check('Legende: je vier gleich breite Stufen (mit Niesel/Griesel), ohne Gewitter-Gelb', bars.every((b) => b.length === 4) && !bars[0].some((c) => /rgba\(255,2\d\d,/.test(c)), JSON.stringify(bars));
  const h = radarInfoHtml(), txt = h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  check('Infoknopf: Regen in mm/h mit den Grenzen der Regenzeile', /Niesel \(max\. einzelne Tropfen\) unter 0,2/.test(txt) && /Leichter Regen 0,2–2,5/.test(txt)
    && /Regen 2,5–7,6/.test(txt) && /Starker Regen 7,6–36/.test(txt) && /Gewitterkern, sehr starker Regen ab 36/.test(txt), txt.slice(0, 300));
  check('Infoknopf: Schnee in cm je Stunde', /Griesel \(max\. einzelne Flocken\) unter 0,1/.test(txt) && /Leichter Schneefall 0,1–0,7/.test(txt)
    && /Schneefall 0,7–2,8/.test(txt) && /Starker Schneefall ab 2,8/.test(txt), txt.slice(300, 600));
  check('Infoknopf: Farbproben je Zeile (9)', (h.match(/class="ri-sw"/g) || []).length === 9);
  check('Infoknopf: nur Regen und Schnee, kein Zeit-Abschnitt', !/Zeit|Hochrechnung|Wettermodell/.test(txt), txt);
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zu „Regen in X Minuten“ bestanden');
process.exit(fail ? 1 : 0);
