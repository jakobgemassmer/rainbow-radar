// Wenn etwas ausfällt: Ersatz-Vorhersage des DWD (js/dwd-forecast.js) und gespeicherte Zusatzdaten (js/place-cache.js) – ohne Netz.
// Aufruf: node tests/ausfall.test.mjs
import { createRequire } from 'node:module';
import { fromBrightSky, sunTimes, feelsLike, loadForecast } from '../js/dwd-forecast.js';
import { normalizeForecast } from '../js/api.js';
import { placeCache } from '../js/place-cache.js';
import { peekMosmix, fetchMosmix } from '../js/mosmix.js';
import { inForce } from '../js/warnings.js';
import { viewData } from '../js/view-data.js';
import { cachePut, placeKey, storage } from '../js/state.js';
import { FALLBACK } from '../js/config/thresholds.js';
import { KEEP_H } from '../js/config/timing.js';
import { APP_VERSION } from '../js/config/sources.js';

const mock = createRequire(import.meta.url)('./mock.cjs');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const H = 3600, now = Math.floor(Date.now() / 1000), berlin = { lat: 52.52, lon: 13.41, tz: 'Europe/Berlin' };
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } }; };

// ---------- Umwandlung ----------
{
  const j = mock.brightForecast(now);
  const f = fromBrightSky(j, berlin.lat, berlin.lon, berlin.tz, now), d = normalizeForecast(f.raw, now * 1000);
  const at = (t) => d.hourly.time.indexOf(t), snowT = j.marks.snow, rainT = j.marks.rain;
  check('Ersatz-Vorhersage: ganze Tage ab heute, nächste Vorhersagestation', d.daily.time.length === 11 && d.daily.time[0] <= now && now - d.daily.time[0] < 25 * H && f.station === 'BERLIN-ALEX.' && f.km === 0.7, `${d.daily.time.length} Tage, ${f.station}`);
  // Menge um 14 Uhr = 13–14 Uhr: steht in der App in der Stunde ab 13 Uhr
  check('Ersatz-Vorhersage: Regen und Schnee in der richtigen Stunde, mit passendem Symbol', d.hourly.precip[at(rainT - H)] === 2 && d.hourly.code[at(rainT - H)] === 61
    && d.hourly.precip[at(rainT)] === 0 && d.hourly.code[at(snowT - H)] === 71 && Math.abs(d.hourly.snow[at(snowT - H)] - 0.28) < 1e-9, JSON.stringify([d.hourly.code[at(rainT - H)], d.hourly.code[at(snowT - H)]]));
  check('Ersatz-Vorhersage: „jetzt“ vollständig, UV ehrlich leer', ['temp', 'feels', 'rh', 'dew', 'wind', 'gust', 'cloud', 'pressure', 'code'].every((k) => Number.isFinite(d.current[k])) && d.current.uv == null, JSON.stringify(d.current));
  check('Ersatz-Vorhersage: heute mit Risiko, obwohl gemessene Stunden keines melden', d.daily.popMax[0] === 5, `${d.daily.popMax[0]} %`);
  const v = viewData(d, null, null, null, now);
  check('Ersatz-Vorhersage: durchläuft dieselbe Aufbereitung wie sonst', v.shown.daily.time.length === 11 && v.shown.daily.code.every(Number.isFinite) && v.shown.daily.tmax.every((x, i) => x >= v.shown.daily.tmin[i]) && Array.isArray(v.calc));
  check('Ersatz-Vorhersage: keine Vorhersagestation, zu kurz oder unerwartete Form: null', [{ ...j, sources: j.sources.filter((s) => s.observation_type !== 'forecast') }, { ...j, weather: j.weather.slice(0, 30) }, { ...j, weather: 'x' }, {}, null]
    .every((x) => fromBrightSky(x, berlin.lat, berlin.lon, berlin.tz, now) === null));
}

// ---------- Sonne und gefühlte Temperatur ----------
{
  const day = (iso) => Date.parse(iso) / 1000, min = (a, b) => Math.abs(a - day(b)) / 60;
  const [r, s] = sunTimes(52.52, 13.41, day('2026-06-21T00:00+02:00'), day('2026-06-22T00:00+02:00'));
  const [r2, s2] = sunTimes(52.52, 13.41, day('2026-12-21T00:00+01:00'), day('2026-12-22T00:00+01:00'));
  check('Sonnenzeiten Berlin: Sommer 4:43 / 21:33, Winter 8:15 / 15:54 (auf 3 Minuten)', min(r, '2026-06-21T04:43+02:00') <= 3 && min(s, '2026-06-21T21:33+02:00') <= 3
    && min(r2, '2026-12-21T08:15+01:00') <= 3 && min(s2, '2026-12-21T15:54+01:00') <= 3, [r, s, r2, s2].map((t) => new Date(t * 1000).toISOString().slice(11, 16)).join(' '));
  check('Polartag: kein Auf- und Untergang', sunTimes(78, 15, day('2026-06-21T00:00Z'), day('2026-06-22T00:00Z')).every((x) => x === null));
  check('Gefühlt: Wind kühlt, Schwüle wärmt, Lücken bleiben leer', feelsLike(5, 80, 30) < 0 && feelsLike(30, 70, 5) > 32 && feelsLike(5, null, 3) === null, `${feelsLike(5, 80, 30).toFixed(1)} / ${feelsLike(30, 70, 5).toFixed(1)}`);
}

// ---------- Wann sie einspringt ----------
{
  const realFetch = globalThis.fetch, asked = [];
  globalThis.localStorage = mem();
  let om = 503, bs = 200, release;
  globalThis.fetch = async (u) => {
    const bright = String(u).includes('brightsky'); asked.push(bright ? 'dwd' : 'om');
    if (!bright && om === 'hängt') await new Promise((done) => { release = done; });
    if (bright) return new Response(bs === 200 ? JSON.stringify(mock.brightForecast(now)) : '{}', { status: bs });
    return new Response(om === 200 || om === 'hängt' ? JSON.stringify(mock.forecast(berlin.lat, berlin.lon, 'normal', now)) : '{}', { status: om === 'hängt' ? 200 : om });
  };
  const run = async (place = berlin) => { asked.length = 0; try { return await loadForecast(place, { force: true }); } catch (e) { return { failed: e.kind }; } };
  const stored = (h) => cachePut('fc:' + placeKey(berlin), { raw: mock.forecast(berlin.lat, berlin.lon, 'normal', now - h * H), fetchedAt: Date.now() - h * H * 1000 });
  let r = await run();
  check('Open-Meteo weg, nichts gespeichert: Ersatz-Vorhersage, als vereinfacht und nicht aktuell markiert', r.simple?.station === 'BERLIN-ALEX.' && r.stale && r.error.kind === 'http' && asked.join() === 'om,dwd', asked.join());
  check('Die Ersatz-Vorhersage wird nicht als normale Vorhersage gespeichert', storage.read('c:fc:' + placeKey(berlin), null) === null);
  r = await run({ lat: 40.4, lon: -3.7, tz: 'Europe/Madrid' });
  check('Außerhalb Deutschlands: Fehler wie bisher, kein Abruf beim DWD', r.failed === 'http' && asked.join() === 'om');
  bs = 503; r = await run();
  check('Beide weg: der Fehler von Open-Meteo', r.failed === 'http' && asked.join() === 'om,dwd');
  stored(FALLBACK.afterH + 1); r = await run();
  check('Beide weg, Altes gespeichert: das Gespeicherte', !r.simple && r.fromCache && r.stale);
  bs = 200; r = await run();
  check('Gespeichertes zu alt: Ersatz-Vorhersage', !!r.simple);
  stored(FALLBACK.afterH - 1); r = await run();
  check('Gespeichertes jung genug: bleibt, kein Abruf beim DWD', !r.simple && r.fromCache && asked.join() === 'om');
  om = 200; r = await run();
  check('Open-Meteo wieder da: normale Vorhersage', !r.simple && !r.stale && asked.join() === 'om');

  // Open-Meteo antwortet nicht: nach FALLBACK.waitS (hier sofort) die Ersatz-Vorhersage, die späte Antwort löst sie ab
  const realTimeout = globalThis.setTimeout, rest = (ms) => new Promise((done) => realTimeout(done, ms));
  globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms === FALLBACK.waitS * 1000 ? 5 : ms, ...a);
  om = 'hängt'; asked.length = 0;
  let late = null;
  r = await loadForecast({ ...berlin, lat: 52.6 }, { force: true, onLate: (x) => { late = x; } });
  check('Open-Meteo hängt: Ersatz-Vorhersage, ohne auf das Zeitlimit zu warten', !!r.simple && r.error.kind === 'timeout' && asked.join() === 'om,dwd' && late === null, asked.join());
  release(); await rest(50);
  check('Späte Antwort von Open-Meteo löst sie ab', !!late && !late.simple && !late.stale);
  stored(FALLBACK.afterH - 1);
  const young = run(); await rest(50);
  check('Junges gespeichert: keine Ersatz-Vorhersage, auch wenn Open-Meteo hängt', asked.join() === 'om', asked.join());
  release(); await young;
  bs = 503; asked.length = 0;
  const both = loadForecast({ ...berlin, lat: 52.7 }, { force: true });
  await rest(50); release();
  r = await both;
  check('Open-Meteo langsam, Bright Sky weg: es wird weiter gewartet', !r.simple && !r.stale && asked.join() === 'om,dwd', asked.join());
  bs = 200;
  // wieder mit der echten Wartezeit: Mit den 5 ms von oben kam auf einem trägen Rechner die Ersatz-Vorhersage vor dem Abbruch
  globalThis.setTimeout = realTimeout;
  const stop = new AbortController(), gone = loadForecast({ ...berlin, lat: 52.8 }, { force: true, signal: stop.signal }).then(() => 'da', (e) => e.kind);
  await rest(1); stop.abort(); release();
  check('Ort gewechselt: abgebrochen', await gone === 'aborted');
  globalThis.fetch = realFetch; delete globalThis.localStorage;
}

// ---------- Zusatzdaten überleben den Neustart ----------
{
  const realNow = Date.now, t0 = realNow();
  globalThis.localStorage = mem();
  let calls = 0, down = false;
  const make = () => placeCache('station', async (x) => { calls++; if (down) throw new Error('weg'); return { temp: x }; }, 10);
  await make().get('a', {}, 7);
  const again = make(); // neuer Start: leerer Arbeitsspeicher
  check('Neustart: gespeicherter Wert sofort da, innerhalb der Frist ohne Abruf', again.peek('a')?.temp === 7 && (await again.get('a', {}, 8)).temp === 7 && calls === 1);
  check('Derselbe Wert bleibt dasselbe Objekt (sonst rechnete die App bei jedem Zeichnen neu)', again.peek('a') === again.peek('a'));
  Date.now = () => t0 + 20 * 60e3; down = true;
  check('Quelle weg: der letzte Wert gilt weiter', (await make().get('a', {}, 8)).temp === 7 && calls === 2);
  Date.now = () => t0 + (KEEP_H.station * 60 + 1) * 60e3;
  const late = make();
  check('Nach der Höchstdauer nicht mehr, dann der Fehler', late.peek('a') === null && await late.get('a', {}, 8).then(() => false, () => true));
  Date.now = realNow;
  storage.write('x:station', { v: APP_VERSION + '-alt', list: [['a', Date.now(), { temp: 1 }]] });
  check('Andere App-Version oder beschädigter Speicher: verworfen', make().peek('a') === null && (storage.write('x:station', { v: APP_VERSION, list: 'x' }), make().peek('a') === null));
  check('Abgelaufene amtliche Warnungen fallen heraus, unbefristete bleiben', inForce([{ end: now - 1 }, { end: now + 60 }, { end: null }], now).length === 2);
  // MOSMIX speichert eine Map (Stunde -> Temperatur)
  const realFetch = globalThis.fetch, hour = Math.floor(now / H) * H;
  globalThis.fetch = async () => new Response(JSON.stringify({ issued: hour, t0: hour, stations: [{ id: 'a', name: 'NAH', lat: 52.52, lon: 13.41, h: 40, temp: [1, 2, 3] }] }), { status: 200 });
  await fetchMosmix(52.52, 13.41);
  const saved = storage.read('x:mosmix', {}).list?.[0]?.[2];
  check('Stationsvorhersage: Werte je Stunde stehen im Speicher', peekMosmix(52.52, 13.41).temps.get(hour + H) === 2 && new Map(saved.temps).get(hour + H) === 2);
  globalThis.fetch = realFetch; delete globalThis.localStorage;
}

console.log(fail ? `\n${fail} fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fail ? 1 : 0);
