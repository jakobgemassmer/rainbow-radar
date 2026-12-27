// Sonnenkachel: welcher Tag, Sonnenanteil je Viertelstunde/Stunde, Messwerte der DWD-Station (ohne Browser).
// Aufruf: node tests/sun.test.mjs
import { createRequire } from 'node:module';
import { sunDay, sunSteps, sunRuns, spread } from '../js/sun.js';
import { normalizeForecast } from '../js/api.js';
import { parseSunObs, fetchSunObs, withPast } from '../js/sunobs.js';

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

// ---------- Wenig Sonne über viele Stunden verteilt ----------
{
  const rise = 9 * 3600 - 720, set = 16 * 3600 + 1620, time = Array.from({ length: 24 }, (_, k) => k * 3600);
  const light = (t) => Math.max(0, Math.min(t, set) - Math.max(t - 3600, rise)) / 3600; // heller Teil der Stunde vor t
  const day = (secs) => ({ hourly: { time, sunshine: time.map((t) => secs(t / 3600) * light(t)) }, m15: null });
  const sunny = (rs) => rs.filter((x) => x.lv !== 'cloud').reduce((n, x) => n + x.b - x.a, 0), whole = (rs) => rs[0].a === rise && rs.at(-1).b === set && rs.every((x, k) => !k || (x.a === rs[k - 1].b && x.lv !== rs[k - 1].lv));
  const thin = sunRuns(day(() => 520), rise, set), one = sunRuns(day((h) => (h === 12 ? 700 : 0)), rise, set), none = sunRuns(day(() => 0), rise, set), clear = sunRuns(day(() => 3600), rise, set);
  check('Sonnenbogen: gut 1 h über den ganzen Tag verteilt sind zu sehen (teils sonnig, doppelt so lang, um Mittag)', whole(thin) && Math.abs(sunny(thin) - 2 * 520 * (set - rise) / 3600) < 60 && thin.length === 3, JSON.stringify(thin));
  check('Sonnenbogen: wenige Minuten in einer Stunde ergeben ein kurzes Stück in dieser Stunde, ohne Sonne bleibt er grau, volle Sonne unverändert', whole(one) && Math.abs(sunny(one) - 1400) < 2 && one[1].a >= 11 * 3600 && one[1].b <= 12 * 3600
    && none.length === 1 && none[0].lv === 'cloud' && clear.length === 1 && clear[0].lv === 'sun', JSON.stringify([one, none, clear]));
}

// ---------- Messwerte (DWD-Station) ----------
{
  const h0 = Math.ceil(r / 3600) * 3600; // erste volle Stunde nach Aufgang
  const at = (n) => new Date((h0 + n * 3600) * 1000).toISOString();
  const obs = parseSunObs({ weather: [
    { timestamp: at(0), sunshine: 60, cloud_cover: 100, precipitation: 0, source_id: 1 },
    { timestamp: at(1), sunshine: 0, cloud_cover: 100, precipitation: 0.4, source_id: 1 },
    { timestamp: at(2), sunshine: 60, cloud_cover: 0, precipitation: 3, source_id: 2 },
    { timestamp: at(3), sunshine: 60, source_id: 3 },
    { timestamp: at(4), sunshine: 30, source_id: 4, fallback_source_ids: { sunshine: 1 } },
    { timestamp: at(5), sunshine: 45, precipitation: 2, source_id: 5 }],
    sources: [{ id: 1, observation_type: 'current', station_name: 'TEST', distance: 2000 }, { id: 2, observation_type: 'forecast', distance: 2000 },
      { id: 3, observation_type: 'current', distance: 30000 }, { id: 4, observation_type: 'forecast', distance: 2000 }, { id: 5, observation_type: 'current', distance: 20000 }] });
  check('Messwerte: nur Station in der Nähe, keine Vorhersagewerte', obs.hours.map((x) => (x.t - h0) / 3600).join() === '0,1,4,5', JSON.stringify(obs.hours));
  check('Regen nur von einer Station bis 15 km, Sonne bis 25 km', obs.hours[1].mm === 0.4 && obs.hours[3].mm === null && obs.hours[3].sec === 2700);
  // Jetzt = Untergang dieses Tages: die gemessenen Stunden sind vorbei
  const idx = (n) => f.hourly.time.indexOf(h0 + n * 3600), before = JSON.stringify(f);
  const m = withPast({ ...f, hourIndex: f.hourly.time.findLastIndex((t) => t <= st) }, obs), runs = sunRuns(m, r, st);
  const lvAt = (t) => runs.find((x) => x.a <= t && t < x.b)?.lv;
  check('Messwerte ersetzen vergangene Stunden im Bogen', lvAt(h0 - 1) === 'sun' && lvAt(h0 + 10) === 'cloud' && runs.every((x, k) => !k || x.a === runs[k - 1].b), [lvAt(h0 - 1), lvAt(h0 + 10)].join());
  const want = f.daily.sunshine[i] + [[0, 3600], [1, 0], [4, 1800], [5, 2700]].reduce((a, [n, sec]) => a + sec - f.hourly.sunshine[idx(n)], 0);
  check('Sonnenstunden des Tages = gemessen + Vorhersage, andere Tage bleiben', m.daily.sunshine[i] === Math.max(0, want) && m.daily.sunshine[i + 1] === f.daily.sunshine[i + 1], `${m.daily.sunshine[i]} s`);
  check('Regen der Stunde davor, Risiko 100 %; gemessen trocken 0 %', m.hourly.precip[idx(0)] === 0.4 && m.hourly.pop[idx(0)] === 100 && m.hourly.precip[idx(-1)] === 0 && m.hourly.pop[idx(-1)] === 0);
  check('Bewölkung: höchstens so viel, wie zur vollen Sonnenstunde fehlt (Schleierwolken)', m.hourly.cloud[idx(0)] === 100 && withPast({ ...f, hourIndex: idx(3) }, { hours: [{ t: h0, sec: 0, cloud: 100, mm: null }, { t: h0 + 3600, sec: 2700, cloud: null, mm: null }] }).hourly.cloud[idx(0)] === 25);
  const none = withPast({ ...f, hourIndex: idx(0) }, obs);
  check('Nur vergangene Stunden, Original unverändert', none.hourly.precip[idx(0)] === f.hourly.precip[idx(0)] && none.hourly.sunshine[idx(0)] === 3600 && JSON.stringify(f) === before);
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
