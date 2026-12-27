// Sätze für „Heute“ und die Vorschau ohne Browser: die Regenantwort (js/rain-answer.js) und der Satz je Tag (js/day-phrase.js).
// Aufruf: node tests/saetze.test.mjs
import { rainAnswer } from '../js/rain-answer.js';
import { dayPhrase } from '../js/day-phrase.js';
import { DAY } from '../js/weathercodes.js';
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
  precip: Array.from({ length: 48 }, (_, i) => (wet != null && i >= wet ? 1 : 0)), snow: Array(48).fill(0), pop: Array(48).fill(0) } });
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
check('Wird berechnet', say(day(null), null, 'busy').startsWith('busy|Regen wird berechnet'));

// ---------- Satz je Tag ----------
const segs = (n, v, m, a) => [n, v, m, a].map((code) => ({ agg: code == null ? null : { code }, past: code == null }));
const DRY = 2;
for (const [name, s, code, want] of [
  ['ganzer Tag', [61, 61, 61, 61], 61, 'Ganztags Regen'], ['bis zum Abend', [DRY, 61, 61, DRY], 61, 'Tagsüber Regen'],
  ['ab Mittag', [DRY, DRY, 61, 61], 61, 'Ab mittags Regen'], ['mit Pause', [DRY, 61, DRY, 61], 61, 'Regen, mittags Pause'],
  ['nur ein Abschnitt', [DRY, DRY, 61, DRY], 61, 'Nachmittags Regen'], ['Abend', [DRY, DRY, DRY, 95], 95, 'Abends Gewitter'],
  ['nur nachts', [61, DRY, DRY, DRY], DRY, 'Nur nachts Regen'], ['Schnee', [DRY, 73, DRY, DRY], 73, 'Vormittags Schnee'],
  ['Schnee und Regen: Der Satz folgt dem Symbol', [DRY, 73, 61, DRY], 61, 'Tagsüber Regen'], ['… Symbol mit beidem', [DRY, 73, 61, DRY], DAY.mixed, 'Tagsüber Schneeregen'],
  ['ein Abschnitt Schneeregen am Regentag', [DRY, 61, 61, DAY.mixed], 61, 'Ganztags Regen'], ['stark', [DRY, DRY, 65, DRY], 65, 'Nachmittags starker Regen'],
  ['Niesel', [DRY, 51, DRY, DRY], 51, 'Vormittags Nieselregen'], ['Uhrzeit offen', [DRY, DRY, DRY, DRY], 61, 'Regen, Uhrzeit offen'],
  ['trocken, wolkig', [DRY, DRY, DRY, DRY], DRY, 'Sonne und Wolken'], ['bedeckt', [3, 3, 3, 3], 3, 'Bedeckt'],
  ['Vergangenes zählt nicht', [null, null, DRY, 61], 61, 'Abends Regen'],
]) { const got = dayPhrase(segs(...s), code); check(`Tag: ${name}`, got === want, got); }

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
