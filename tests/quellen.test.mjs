// Daten aus dem Zweig „data“ in der App (js/daten.js) und ihr Zusammenspiel mit Bright Sky und dem Geodienst des DWD: was
// zuerst gilt und was einspringt – ohne Netz. Aufruf: node tests/quellen.test.mjs
import { mosmixOf, stationOf, pastOf, staticSat, satTileUrl } from '../js/daten.js';
import { fetchMosmix } from '../js/mosmix.js';
import { fetchStation } from '../js/station.js';
import { fetchSunObs } from '../js/sunobs.js';
import { satTiles, satRegion, snapRegion, satSize } from '../js/radar-satellite.js';
import { tileRanges } from '../tools/daten/sat.mjs';
import { lon2px } from '../js/math.js';
import { DATEN_URL } from '../js/config/sources.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const H = 3600, hour = Math.floor(Date.now() / 1000 / H) * H, now = hour + 1200;
const near = { id: 'a', name: 'NAH', lat: 52.55, lon: 13.4, h: 40 }, far = { id: 'b', name: 'FERN', lat: 52.6, lon: 13.4, h: 50 };

// ---------- Auswertung der Dateien ----------
{
  const file = { issued: hour - H, t0: hour - 2 * H, stations: [{ ...far, temp: [9, 9, 9, 9] }, { ...near, temp: [1, 2, 3, null, 5] }] };
  const m = mosmixOf(file, 52.52, 13.4, now);
  check('MOSMIX: nächste Station, Werte je Stunde ohne Lücken', m.station === 'NAH' && m.height === 40 && Math.abs(m.km - 3.3) < 0.1
    && m.temps.get(hour) === 3 && m.temps.size === 4 && !m.temps.has(hour + H), JSON.stringify([...m.temps]));
  check('MOSMIX: Station ohne die laufende Stunde zählt nicht', mosmixOf({ ...file, stations: [{ ...near, temp: [1, 2, null, 4] }, file.stations[0]] }, 52.52, 13.4, now).station === 'FERN');
  check('MOSMIX: zu alt, zu weit weg oder unerwartete Form: null', mosmixOf({ ...file, issued: hour - 7 * H }, 52.52, 13.4, now) === null
    && mosmixOf(file, 52.9, 13.4, now) === null && mosmixOf({}, 52.52, 13.4, now) === null && mosmixOf(null, 52.52, 13.4, now) === null
    && mosmixOf({ ...file, stations: [null, { lat: 'x' }, { ...near, temp: 'x' }] }, 52.52, 13.4, now) === null);

  const obs = { t0: hour - 3 * H, step: H, stations: [
    { ...near, temp: [1, 2, 3, null], sun: [null, null, null, null], cloud: [null, null, null, null], rain: [0, 0.4, 0, 0] },
    { ...far, temp: [7, 7, 7, 7], sun: [0, 30, 60, null], cloud: [100, 50, 0, 10] }] };
  const s = stationOf(obs, 52.52, 13.4);
  check('Messwert: letzte gemessene Temperatur der nächsten Station', s.temp === 3 && s.t === hour - H && s.station === 'NAH', JSON.stringify(s));
  const p = pastOf(obs, 52.52, 13.4, hour - 2 * H);
  check('Vergangene Stunden: je Größe die nächste Station, die sie misst', JSON.stringify(p.hours) === JSON.stringify([
    { t: hour - 2 * H, sec: 1800, cloud: 50, mm: 0.4 }, { t: hour - H, sec: 3600, cloud: 0, mm: 0 }, { t: hour, sec: null, cloud: 10, mm: 0 }]), JSON.stringify(p));
  check('Messwerte: Datei ohne Stationen oder ohne Bewölkung und Regen (ältere Form)', stationOf({ t0: 1, stations: [] }, 52.5, 13.4) === null && pastOf({}, 52.5, 13.4, 0) === null
    && pastOf({ t0: hour, stations: [{ ...near, temp: [1], sun: [10] }] }, 52.52, 13.4, 0).hours[0].cloud === null);
}

// ---------- Reihenfolge der Quellen ----------
{
  const realFetch = globalThis.fetch, asked = [];
  let down = [];
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
  const src = (type) => ({ id: 1, observation_type: type, distance: 1000, height: 40, station_name: 'BRIGHT' });
  const iso = new Date(hour * 1000).toISOString();
  const answers = {
    mosmix: () => json({ issued: hour - H, t0: hour, stations: [{ ...near, temp: [1, 2] }] }),
    obs: () => json({ t0: hour - H, stations: [{ ...near, temp: [3, 4], sun: [10, 20], cloud: [80, 90], rain: [0, 1] }] }),
    meta: () => json({ v: 1, sat: { t: hour, ranges: { 5: [0, 31, 0, 31] } } }),
    current: () => json({ weather: { timestamp: iso, temperature: 8, source_id: 1 }, sources: [src('synop')] }),
    weather: () => json({ weather: [{ timestamp: iso, temperature: 9, cloud_cover: 5, source_id: 1 }], sources: [src('forecast')] }),
  };
  globalThis.fetch = async (u) => {
    const url = String(u), key = url.startsWith(DATEN_URL) ? url.slice(DATEN_URL.length).split(/[./]/)[0] : url.includes('current_weather') ? 'current' : 'weather';
    asked.push(key);
    return down.includes(key) ? json({}, 404) : answers[key]();
  };
  const run = async (fn) => { asked.length = 0; return { v: await fn(), asked: asked.join() }; };
  let r = await run(() => fetchMosmix(52.52, 13.4));
  check('MOSMIX: zuerst aus dem Zweig „data“, Bright Sky bleibt unbehelligt', r.v.station === 'NAH' && r.asked === 'mosmix', JSON.stringify(r.asked));
  down = ['mosmix'];
  r = await run(() => fetchMosmix(52.53, 13.4));
  check('MOSMIX: Datei fehlt → Bright Sky', r.v.station === 'BRIGHT' && r.asked === 'mosmix,weather', r.asked);
  r = await run(() => fetchStation(52.52, 13.4));
  check('Messwert: zuerst Bright Sky (frischer)', r.v.station === 'BRIGHT' && r.asked === 'current', r.asked);
  down = ['current', 'weather'];
  r = await run(() => fetchStation(52.53, 13.4));
  check('Messwert: Bright Sky fällt aus → Zweig „data“', r.v.station === 'NAH' && r.v.temp === 4 && r.asked === 'current,obs', r.asked);
  r = await run(() => fetchSunObs(52.53, 13.4, hour - 2 * H));
  check('Vergangene Stunden: Bright Sky fällt aus → Zweig „data“', r.v.hours.length === 2 && r.v.hours[1].cloud === 90 && r.asked === 'weather,obs', r.asked);
  down = ['current', 'weather', 'obs', 'mosmix'];
  r = await run(async () => [await fetchStation(52.54, 13.4), await fetchMosmix(52.54, 13.4), await fetchSunObs(52.54, 13.4, hour - H)]);
  check('Beide Quellen weg: null, kein Fehler', r.v.every((x) => x === null), r.asked);
  check('Satellit: Zeit und Kachelbereiche aus meta.json', (await staticSat()).t === hour);
  check('Satellit: zu altes Bild gilt nicht', await staticSat(hour + 6 * H).then(() => false, () => true));
  globalThis.fetch = realFetch;
}

// ---------- Satellitenkacheln für einen Kartenausschnitt ----------
{
  const ranges = tileRanges(), at = (lat, lon, zoom) => {
    const w = 390 / 2 / 256 / 2 ** zoom * 360, view = { s: lat - w * 1.2, n: lat + w * 1.2, w: lon - w, e: lon + w };
    const region = snapRegion(satRegion(view, [{ e: 60, n: 10 }, { e: -90, n: -20 }]), zoom), { W, H } = satSize(region, zoom);
    return { region, W, H, set: satTiles(region, W, ranges) };
  };
  const b = at(50.1, 8.7, 8);
  check('Kacheln: Zoomstufe so fein wie das Bild, lückenlos, höchstens 25', b.set.z === 7 && b.set.tiles.length === b.set.cols * b.set.rows && b.set.tiles.length <= 25, JSON.stringify([b.set.z, b.set.cols, b.set.rows, b.W, b.H]));
  check('Kacheln: Lage des Gebiets in den Kacheln', Math.abs(b.set.x0 * 256 + b.set.sx - lon2px(b.region.w, 7)) < 1e-6 && b.set.sx + b.set.sw <= b.set.cols * 256 + 1e-3 && b.set.sy + b.set.sh <= b.set.rows * 256 + 1e-3 && b.set.sx < 256 && b.set.sy < 256);
  check('Kacheln: tief hineingezoomt die feinste Stufe', at(50.1, 8.7, 11).set.z === 7);
  check('Kacheln: außerhalb der feinen Kacheln der Geodienst (Lissabon), weit herausgezoomt wieder Kacheln', at(38.7, -9.1, 9).set === null && at(50, 10, 5).set?.z <= 5, JSON.stringify(at(50, 10, 5).set));
  check('Kacheln: ohne Bereiche keine', satTiles(b.region, b.W, {}) === null);
  check('Kachel-Adresse', satTileUrl(123, { z: 5, x: 16, y: 10 }) === `${DATEN_URL}sat/123/5/16/10.jpg`);
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen der Quellen bestanden');
process.exit(fail ? 1 : 0);
