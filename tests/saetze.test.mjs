// Sätze für „Heute“ und die Vorschau ohne Browser: die Regenantwort (js/rain-answer.js) und der Satz je Tag (js/day-phrase.js).
// Aufruf: node tests/saetze.test.mjs
import { rainAnswer } from '../js/rain-answer.js';
import { dayPhrase } from '../js/day-phrase.js';
import { dayStory, dryWord } from '../js/day-story.js';
import { dayCode, rainLeft } from '../js/days.js';
import { FEW, SNOW_CODES } from '../js/weathercodes.js';
import { timeline, STEP } from '../js/rain-soon.js';
import { reach, wayMarks, fitMarks } from '../js/way.js';
import { levelHeight } from '../js/charts.js';
import { RAIN_RATE, SNOW_RATE } from '../js/config/thresholds.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

// ---------- Regenantwort ----------
const T0 = Date.UTC(2026, 5, 1, 10, 0) / 1000; // 12:00 in Berlin
/** Radar mit Regen in den Minuten [von, bis) */
const radar = (from = 0, to = 0) => {
  const steps = [];
  for (let lead = 0; lead <= 120; lead += STEP) steps.push({ lead, cover: lead >= from && lead < to ? 0.8 : 0, rate: lead >= from && lead < to ? 1 : 0, peak: 0, snow: false });
  return timeline({ t0: T0, steps, near: 0 }, T0 + 60, null);
};
/** Tagesdaten mit Regen ab Stunde wet (null: trocken); code: Wetter jetzt */
const day = (wet, code = 2) => ({ tz: 'Europe/Berlin', current: { code }, hourIndex: 0, hourly: {
  time: Array.from({ length: 48 }, (_, i) => T0 + i * 3600), code: Array.from({ length: 48 }, (_, i) => (wet != null && i >= wet ? 61 : 2)),
  precip: Array.from({ length: 48 }, (_, i) => (wet != null && i >= wet ? 1 : 0)), snow: Array(48).fill(0), pop: Array(48).fill(0) }, daily: { time: [T0 - 12 * 3600, T0 + 12 * 3600], popMax: [0, 0] } });
const say = (d, p, st = 'ok') => { const a = rainAnswer(d, p, st); return `${a.state}|${a.title}|${a.sub}`; };

check('Trocken: bis wann, und für welchen Umkreis', say(day(null), radar()) === 'dry|Trocken bis mindestens 13:30|Kein Regen im Umkreis von 2 km', say(day(null), radar()));
{
  // Echo bei wolkenlosem Himmel zählt nicht als Regen, der Satz sagt es aber; steht in der Stundenleiste Regen, nennt er beide Quellen
  const clear = (rate) => timeline({ t0: T0, near: 0, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: k > 3 && k < 9 ? 0.8 : 0, rate, peak: 0, snow: false })) }, T0 + 60, () => ({ cloud: 0, wet: false }));
  const got = [say(day(null), clear(1)), say(day(null), clear(5)), say(day(1), radar())];
  check('Trocken trotz Echo: der Satz nennt es', got[0].endsWith('|Radar zeigt nur schwaches Echo') && got[1].endsWith('|Radar zeigt ein Echo, wohl kein Regen'), got.slice(0, 2).join(' / '));
  check('Radar trocken, Stundenleiste nass: beide Quellen beim Namen', got[2] === 'dry|Laut Radar trocken bis 13:30|Vorhersage ab 13 Uhr: Leichter Regen', got[2]);
  check('Ohne Vorhersage antwortet das Radar allein, in der Zeitzone des Orts', rainAnswer(null, radar(20, 45), 'ok', 'Europe/Berlin').title === 'Leichter Regen ab ca. 12:20' && rainAnswer(null, null, 'error').sub === 'Bitte später noch einmal versuchen');
}
check('Regen kommt: Satz des Radars', say(day(null), radar(20, 45)) === 'rain|Leichter Regen ab ca. 12:20|Etwa 25 Min., danach trocken', say(day(null), radar(20, 45)));
check('Kein Radar am Ort: die Vorhersage sagt, wie lange es trocken bleibt', say(day(4), null, 'none') === 'none|Kein Regenradar verfügbar|Laut Vorhersage bis 16 Uhr trocken', say(day(4), null, 'none'));
check('… mit „morgen“, wenn es erst am nächsten Tag regnet', say(day(20), null, 'none').endsWith('bis morgen 08 Uhr trocken'), say(day(20), null, 'none'));
check('Radar nicht erreichbar, es regnet laut Vorhersage', /^none\|Radar gerade nicht erreichbar\|Laut Vorhersage jetzt: .*Regen/.test(say(day(0, 61), null, 'error')), say(day(0, 61), null, 'error'));
check('Ohne Regen in Sicht: Zahl der Stunden', /^none\|.*\|Laut Vorhersage \d+ Stunden trocken$/.test(say(day(null), null, 'error')), say(day(null), null, 'error'));
{
  // Kein Regensymbol, aber ein Risiko: dieselben Grenzen und Wörter wie im Fazit; pops: { Stunde ab jetzt: Risiko }, today: Risiko des Tages
  const risk = (pops, today = 0, more = () => {}) => { const d = day(null); for (const [k, v] of Object.entries(pops)) d.hourly.pop[k] = v; d.daily.popMax[0] = today; more(d); return say(d, null, 'error').split('|')[2].replace('Laut Vorhersage ', ''); };
  const is = (name, got, want) => check(`Ohne Radar, Risiko: ${name}`, got === want, got);
  is('unter 20 % trocken', risk({ 5: 19 }, 19), '24 Stunden trocken');
  is('ab 20 % meist trocken', risk({ 5: 20 }), '24 Stunden meist trocken');
  is('ab 40 % Schauer möglich, mit der ersten Stunde', risk({ 5: 30, 9: 40, 10: 60 }), 'ab 21 Uhr Schauer möglich');
  is('… morgen', risk({ 20: 45 }), 'ab morgen 08 Uhr Schauer möglich');
  is('… schon jetzt', risk({ 0: 45 }), 'Schauer möglich');
  is('… bei Frost Schneeschauer', risk({ 9: 45 }, 0, (d) => { d.hourly.temp = Array(48).fill(-5); d.hourly.snow[9] = 0.05; d.hourly.precip[9] = 0.05; }), 'ab 21 Uhr Schneeschauer möglich');
  is('nur der ganze Tag über 20 %', risk({ 5: 10 }, 25), '24 Stunden meist trocken');
  is('nach 24 Stunden zählt nicht', risk({ 30: 90 }), '24 Stunden trocken');
}
check('Wird berechnet', say(day(null), null, 'busy').startsWith('busy|Regen wird berechnet'));

// ---------- Satz je Tag ----------
// Ein Tag aus Stunden: { von-bis: [Code, mm, cm] }, alles andere trocken und wolkig. Zeile, Fazit und Hinweis lesen dieselbe Aussage
{
  const day = (spans, { open = false, sun = 0, pop = 5, hourIndex = -24, storm = [] } = {}) => {
    const from = Date.UTC(2026, 5, 2, -2) / 1000, time = Array.from({ length: 24 }, (_, i) => from + i * 3600);
    const at = time.map((_, h) => Object.entries(spans).find(([k]) => { const [a, b] = k.split('-').map(Number); return h >= a && h < b; })?.[1] ?? [2, 0, 0]);
    const d = { tz: 'Europe/Berlin', hourIndex, hourly: { time, code: at.map(([c]) => c), precip: at.map(([, mm = 1]) => mm), snow: at.map(([, mm = 1, cm]) => cm ?? (SNOW_CODES.has(at[0]) ? mm : 0)), pop: at.map(([, mm = 1]) => (mm ? 80 : pop)),
      cloud: at.map(() => 45), temp: at.map(() => 8), isDay: time.map((_, h) => +(h >= 5 && h < 21)), sunshine: at.map(() => sun * 3600), storm: time.map((_, h) => +storm.includes(h)) },
      daily: { time: [from], sunrise: [from + 5 * 3600], sunset: [from + 21 * 3600], popMax: [at.some(([, mm]) => mm !== 0) ? 80 : pop], timeOpen: [open], segPop: [null], tmean: [8], left: [null], precip: [0], snow: [0] } };
    d.daily.left[0] = rainLeft(d, { precip: [0], snow: [0] }, 0);
    d.daily.code = [dayCode(d, 0)];
    return d;
  };
  const R = [61, 1], L = [61, 0.6], S = [73, 1, 0.7], G = [95, 1], E = [66, 1], N = [51, 0.1], X = [65, 9];
  for (const [name, spans, want, o] of [
    ['ganzer Tag', { '0-24': R }, 'Ganztags Regen'], ['bis zum Nachmittag', { '6-17': R }, 'Bis nachmittags Regen'], ['den Tag über', { '8-17': R }, 'Tagsüber Regen'],
    ['ab Mittag', { '12-24': R }, 'Ab mittags Regen'], ['Beginn am Nachmittag', { '17-24': R }, 'Ab nachmittags Regen'], ['Beginn am Vormittag', { '11-24': R }, 'Ab vormittags Regen'],
    ['zweimal', { '7-9': R, '19-21': R }, 'Morgens und abends Regen'], ['kurz', { '15-17': R }, 'Nachmittags Regen'], ['Abend', { '19-20': G }, 'Abends Gewitter'], ['nur nachts', { '1-4': R }, 'Nur nachts Regen'],
    ['eine Stunde Gewitter am Regentag', { '0-15': R, '15-16': G, '16-24': R }, 'Ganztags Regen, nachmittags Gewitter'], ['Gewitter mit Regen davor und danach', { '14-15': R, '15-16': G, '16-17': R }, 'Nachmittags Gewitter'],
    ['eine Stunde gefrierender Regen', { '0-7': R, '7-8': E, '8-24': R }, 'Ganztags Regen, morgens Glatteis'], ['Gewitter und gefrierender Regen', { '0-7': R, '7-8': E, '8-15': R, '15-16': G, '16-24': R }, 'Ganztags Regen, morgens Glatteis, nachmittags Gewitter'],
    ['wenig gefrierender Niesel', { '7-9': [56, 0.1] }, 'Morgens Glätte'],
    ['ganz gefrierend', { '6-24': E }, 'Ganztags Glatteis'],
    ['Regen, dann Schnee', { '0-18': R, '18-24': S }, 'Regen, ab dem Abend Schnee'], ['mittags Regen, abends Schnee', { '13-15': R, '19-21': S }, 'Mittags Regen, abends Schnee'], ['durcheinander', { '6-9': R, '9-14': S, '14-18': R, '18-24': S }, 'Ganztags Regen und Schnee'],
    ['eine starke Stunde', { '13-15': R, '15-16': X, '16-17': R }, 'Nachmittags teils starker Regen'], ['Niesel', { '9-11': N }, 'Vormittags Nieselregen'],
    ['Schauer', { '12-24': L }, 'Ab mittags Schauer', { sun: 1 }], ['Schauer den ganzen Tag', { '6-20': L }, 'Immer wieder Schauer', { sun: 1 }], ['Schneeschauer', { '15-17': S }, 'Nachmittags Schneeschauer', { sun: 1 }],
    ['Uhrzeit unsicher', { '13-24': G }, 'Eher ab mittags Gewitter', { open: true }], ['… mitten am Tag', { '12-14': R }, 'Eher mittags Regen', { open: true }], ['… den ganzen Tag', { '6-24': R }, 'Ganztags Regen', { open: true }],
    ['über zwölf Uhr, das meiste danach', { '10-12': [61, 0.3], '12-14': [63, 3] }, 'Mittags Regen'], ['… das meiste davor', { '10-12': [63, 3], '12-14': [61, 0.3] }, 'Vormittags Regen'],
    ['ein paar Tropfen vor dem Gewitter', { '8-9': [FEW.rain, 0.1], '16-18': G }, 'Nachmittags Gewitter'], ['jetzt laut Radar stark, Rest der Stunde wenig', { '15-16': [75, 0.8, 0.6], '16-18': S }, 'Bis nachmittags teils starker Schneefall', { hourIndex: 15 }],
    ['trocken', {}, 'Wolkig'], ['trocken trotz Risiko', {}, 'Wolkig', { pop: 45 }], ['Vergangenes zählt nicht', { '6-24': R }, 'Weiterhin Regen', { hourIndex: 19 }],
  ]) { const got = dayPhrase(day(spans, o), 0); check(`Tag: ${name}`, got === want, got); }
  const icon = (spans, o) => day(spans, o).daily.code[0];
  check('Symbol: eine starke Stunde macht aus leichtem Regen „Regen“, eine Stunde Glatteis genügt', icon({ '13-15': R, '15-16': X, '16-19': R }) === 63 && icon({ '13-15': S, '15-16': [75, 5, 3.5], '16-19': S }) === 73 && icon({ '7-8': E, '8-24': R }) === 66
    && icon({ '12-14': S, '14-15': [86, 5, 3.5] }, { sun: 1 }) === 86, [icon({ '13-15': R, '15-16': X, '16-19': R }), icon({ '7-8': E, '8-24': R })].join());
  const st = (spans, o) => dayStory(day(spans, o), 0);
  check('Tagesdetail: „teils stark“ gilt dem, was das Symbol zeigt', st({ '13-15': R, '15-16': X }).strong && !st({ '13-15': R }).strong && !st({ '6-18': R, '18-19': X, '20-21': G }).strong);
  check('Trocken, aber mit Risiko: ab 20 % „meist trocken“, ab 40 % „Schauer möglich“', [19, 20, 39, 40].map((p) => dryWord(p, 'rain')).join() === ',meist trocken,meist trocken,Schauer möglich' && dryWord(50, 'snow') === 'Schneeschauer möglich');
}

// ---------- Zeitraum von „Heute“ (Zeitleiste im Kopf und Diagramm) ----------
{
  const from = Date.UTC(2026, 5, 1, -2) / 1000, hours = (hourIndex) => ({ tz: 'Europe/Berlin', hourIndex, hourly: { time: Array.from({ length: 72 }, (_, i) => from + i * 3600) } });
  const words = (h) => wayMarks(hours(h)).map((m) => `${m.x}:${m.text}`).join(' ');
  check('Zeitraum: Tagesbeginn bis 24 Stunden voraus', reach(hours(9)).join() === '-9,24' && reach(hours(0)).map(Math.abs).join() === '0,24', reach(hours(9)).join());
  check('Zeitraum: Jetzt, Anfang, Ende, Mitternacht zuerst, dann die runden Stunden', words(9) === '0:Jetzt -9:00 Uhr 24:09 Uhr 15:Morgen -3:06 Uhr 3:12 Uhr 9:18 Uhr 21:06 Uhr', words(9));
  const fits = fitMarks([[0, 30], [100, 130], [35, 60], [50, 80]].map(([left, right]) => ({ left, right })), 10).join();
  check('Zeitraum: Was einer wichtigeren Beschriftung zu nah kommt, fällt weg', fits === 'true,true,false,true', fits);
}

// ---------- Balkenhöhe nach Stufen ----------
{
  const third = (x, n) => Math.abs(x * 3 - n) < 1e-9;
  check('Balken: Die Stufen beginnen bei den Grenzen der Wetterwörter', third(levelHeight(RAIN_RATE.moderate), 1) && third(levelHeight(RAIN_RATE.heavy), 2) && third(levelHeight(SNOW_RATE.moderate, 1), 1) && third(levelHeight(SNOW_RATE.heavy, 1), 2));
  const all = Array.from({ length: 300 }, (_, i) => levelHeight(i / 10));
  check('Balken: mehr Regen ist nie niedriger, höchstens volle Höhe', all.every((h, i) => !i || h >= all[i - 1]) && all[0] === 0 && all.at(-1) === 1);
}

console.log(fail ? `\n${fail} Fehler` : '\nAlles bestanden');
process.exit(fail ? 1 : 0);
