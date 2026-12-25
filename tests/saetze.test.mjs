// Sätze für „Heute“ und die Vorschau ohne Browser: die Regenantwort (js/rain-answer.js) und der Satz je Tag (js/day-phrase.js).
// Aufruf: node tests/saetze.test.mjs
import { rainAnswer } from '../js/rain-answer.js';
import { dayPhrase } from '../js/day-phrase.js';
import { timeline, STEP } from '../js/rain-soon.js';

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
check('Regen kommt: Satz des Radars', say(day(null), radar(20, 45)) === 'rain|Leichter Regen ab ca. 12:20|Etwa 25 Min., danach trocken', say(day(null), radar(20, 45)));
check('Kein Radar am Ort: die Vorhersage sagt, wie lange es trocken bleibt', say(day(4), null, 'none') === 'none|Hier misst kein Regenradar|Laut Vorhersage bis 16 Uhr trocken', say(day(4), null, 'none'));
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
  ['Schnee und Regen', [DRY, 73, 61, DRY], 61, 'Tagsüber Schneeregen'], ['stark', [DRY, DRY, 65, DRY], 65, 'Nachmittags starker Regen'],
  ['Niesel', [DRY, 51, DRY, DRY], 51, 'Vormittags Nieselregen'], ['Uhrzeit offen', [DRY, DRY, DRY, DRY], 61, 'Regen, Uhrzeit offen'],
  ['trocken, wolkig', [DRY, DRY, DRY, DRY], DRY, 'Sonne und Wolken'], ['bedeckt', [3, 3, 3, 3], 3, 'Bedeckt'],
  ['Vergangenes zählt nicht', [null, null, DRY, 61], 61, 'Abends Regen'],
]) { const got = dayPhrase(segs(...s), code); check(`Tag: ${name}`, got === want, got); }

console.log(fail ? `\n${fail} Fehler` : '\nAlles bestanden');
process.exit(fail ? 1 : 0);
