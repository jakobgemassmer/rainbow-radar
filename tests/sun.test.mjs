// Sonnenkachel: welcher Tag, Sonnenanteil je Viertelstunde/Stunde, Messwerte der DWD-Station (ohne Browser).
// Aufruf: node tests/sun.test.mjs
import { createRequire } from 'node:module';
import { sunDay, sunSteps, sunRuns, sunTotal, daySunshine, obsSteps, spread } from '../js/sun.js';
import { normalizeForecast } from '../js/api.js';
import { parseSunObs, fetchSunObs } from '../js/sunobs.js';

const mock = createRequire(import.meta.url)('./mock.cjs');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

// ---------- Tag ----------
{
  const d = { daily: { time: [0, 86400], sunset: [60000, 146400] } };
  const sw = [sunDay(d, 0, 61800).label, sunDay(d, 0, 61801).label, sunDay(d, 1, 200000).label];
  check('„Heute“ bis 30 Min. nach Untergang, dann „Morgen“', sw.join() === 'Heute,Morgen,Heute', sw.join());
}

// ---------- Sonnenanteil (Testdaten wie im Browser-Test) ----------
const f = normalizeForecast(mock.forecast(52.52, 13.41));
const i = 1, r = f.daily.sunrise[i], st = f.daily.sunset[i];
{
  const parts = sunSteps(f.hourly, 3600, r, st);
  const q = sunSteps(f.m15, 900, r, st);
  const runs = sunRuns(f, r, st), runsH = sunRuns({ ...f, m15: null }, r, st);
  const cover = (rs) => rs[0].a === r && rs.at(-1).b === st && rs.every((x, k) => !k || (x.a === rs[k - 1].b && x.lv !== rs[k - 1].lv));
  const sum = Math.round(parts.reduce((a, p) => a + p.s * (p.b - p.a), 0));
  check('Stundenwerte ergeben die Sonnenstunden des Tages', Math.abs(sum - f.daily.sunshine[i]) <= 60, `${sum} vs ${f.daily.sunshine[i]}`);
  check('Viertelstunden für morgen verfügbar', q.length >= 38 && q[2].b - q[2].a === 900, String(q.length));
  check('Viertelstunden feiner als Stunden, sonst Rückfall auf Stunden', runs.length > runsH.length && runsH.length >= 2 && cover(runs) && cover(runsH),
    `${runs.length} / ${runsH.length}`);
  check('Lücke in den Werten: keine Abschnitte', sunSteps({ time: f.hourly.time, sunshine: f.hourly.sunshine.map((v, k) => (k === f.hourly.time.findIndex((t) => t > r + 7200) ? null : v)) }, 3600, r, st).length === 0);
}

// ---------- Messwerte (DWD-Station) ----------
{
  const h0 = Math.ceil(r / 3600) * 3600; // erste volle Stunde nach Aufgang
  const obs = parseSunObs({ weather: [
    { timestamp: new Date(h0 * 1000).toISOString(), sunshine: 60, source_id: 1 },
    { timestamp: new Date((h0 + 3600) * 1000).toISOString(), sunshine: 0, source_id: 1 },
    { timestamp: new Date((h0 + 7200) * 1000).toISOString(), sunshine: 60, source_id: 2 },
    { timestamp: new Date((h0 + 10800) * 1000).toISOString(), sunshine: 60, source_id: 3 },
    { timestamp: new Date((h0 + 14400) * 1000).toISOString(), sunshine: 30, source_id: 4, fallback_source_ids: { sunshine: 1 } }],
    sources: [{ id: 1, observation_type: 'current', station_name: 'TEST', distance: 2000 }, { id: 2, observation_type: 'forecast', distance: 2000 },
      { id: 3, observation_type: 'current', distance: 30000 }, { id: 4, observation_type: 'forecast', distance: 2000 }] });
  const meas = obsSteps(obs, r, st);
  const runs = sunRuns(f, r, st, obs);
  const lvAt = (t) => runs.find((x) => x.a <= t && t < x.b)?.lv;
  const total = sunTotal(f, i, meas);
  const want = f.daily.sunshine[i] - [h0, h0 + 3600, h0 + 14400].reduce((a, t) => a + f.hourly.sunshine[f.hourly.time.indexOf(t)], 0) + meas.reduce((a, m) => a + m.sec, 0);
  check('Messwerte: nur Station in der Nähe, keine Vorhersagewerte', obs.hours.length === 3 && obs.station === 'TEST', JSON.stringify(obs.hours));
  check('Messwerte ersetzen vergangene Stunden im Bogen', lvAt(h0 - 1) === 'sun' && lvAt(h0 + 10) === 'cloud' && runs.every((x, k) => !k || x.a === runs[k - 1].b),
    [lvAt(h0 - 1), lvAt(h0 + 10)].join());
  check('Messwerte: Sonnenstunden = gemessen + Vorhersage', Math.abs(total - want) < 1, `${total} vs ${want}`);
  check('Sonnenstunden: Heute und Vorschau gleich (daySunshine = gemessen + Vorhersage)', daySunshine(f, i, obs) === total);
  check('Sonnenstunden: Messung von heute ändert andere Tage nicht', i + 1 >= f.daily.time.length || daySunshine(f, i + 1, obs) === f.daily.sunshine[i + 1]);
  check('Messwerte nur in Deutschland', (await fetchSunObs(35.68, 139.69, Math.floor(Date.now() / 1000) - 7200)) === null);
  // Verteilung einer gemessenen Stunde auf Viertelstunden nach dem Modell
  const q4 = [0, 1, 2, 3].map((k) => ({ a: k * 900, b: (k + 1) * 900 }));
  const sp = (ss, sec) => spread(q4.map((q, k) => ({ ...q, s: ss[k] })), sec).map((x) => Math.round(x.s * 900));
  const spr = [sp([1, 0, 0.5, 0], 1200), sp([1, 0, 0.5, 0], 2000), sp([0, 0, 0, 0], 1800), sp([1, 1, 1, 1], 0)];
  check('Messwerte: Stundensumme nach Modell auf Viertelstunden verteilt',
    JSON.stringify(spr) === JSON.stringify([[800, 0, 400, 0], [900, 100, 900, 100], [450, 450, 450, 450], [0, 0, 0, 0]]), JSON.stringify(spr));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zur Sonne bestanden');
process.exit(fail ? 1 : 0);
