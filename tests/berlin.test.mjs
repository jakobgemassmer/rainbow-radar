// Vorrat des Servers für Berlin (cloudflare/vorrat.js, js/berlin.js) und der kurze Weg zu „Regen in X Minuten“ (js/dwd-point.js).
// Aufruf: node tests/berlin.test.mjs
import { createRequire } from 'node:module';
import { PARTS, packOf, refill } from '../cloudflare/vorrat.js';
import { handle } from '../cloudflare/router.js';
import { BERLIN, FORECAST_URL } from '../js/config/sources.js';
import { NOWCAST } from '../js/config/tuning.js';
import { INSIDE, boxContains, coverageDist, fullyDwd, gridBox, mixRegion } from '../js/dwd-grid.js';
import { DWD_COVERAGE } from '../js/dwd-coverage.js';
import { pointFromDwd, pointTiles } from '../js/dwd-point.js';
import { radarUrl } from '../js/dwd-radar.js';
import { pointNowcast } from '../js/nowcast.js';
import { enc, TILE } from '../js/radar-tiles.js';
import { KM_PER_DEG, kmPerPx, lat2px, lon2px } from '../js/math.js';
import { berlinForecast, berlinRadar } from '../js/berlin.js';
import { getForecast } from '../js/api.js';
import { forecastUrl } from '../js/forecast-url.js';

const mock = createRequire(import.meta.url)('./mock.cjs');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const { area, box, place, snow } = BERLIN, CORNERS = [[area.s, area.w], [area.s, area.e], [area.n, area.w], [area.n, area.e]];
const MIN = 60000, now = Math.floor(Date.now() / (10 * MIN)) * 10 * MIN + MIN;

// ---------- Ausschnitt ----------
{
  const km = NOWCAST.point.nearKm + 2, dLat = km / KM_PER_DEG, dLon = km / (KM_PER_DEG * Math.cos(area.n * Math.PI / 180));
  check('BERLIN.box reicht rund um die Stadt für „in der Nähe“', boxContains(box, gridBox({ s: area.s - dLat, n: area.n + dLat, w: area.w - dLon, e: area.e + dLon })), JSON.stringify(gridBox({ s: area.s - dLat, n: area.n + dLat, w: area.w - dLon, e: area.e + dLon })));
  const dist = coverageDist(DWD_COVERAGE), tiles = CORNERS.map(([lat, lon]) => pointTiles(lat, lon));
  check('Ganz Berlin liegt weit innen im DWD-Gebiet (INSIDE)', CORNERS.every(([lat, lon]) => fullyDwd(dist, 7, Math.floor(lon2px(lon, 7)) - 50, Math.floor(lat2px(lat, 7)) - 50, 100, 100)));
  check('BERLIN.snow deckt alle Kacheln für Regen oder Schnee ab', tiles.every((t) => t.z === snow.z + 2 && [t.tx0, t.tx0 + t.nx - 1].every((x) => x >> 2 === snow.x) && [t.ty0, t.ty0 + t.ny - 1].every((y) => y >> 2 === snow.y)), JSON.stringify(tiles[0]));
  check('„Berlin“ aus der Suche liegt im Gebiet', place.lat > area.s && place.lat < area.n && place.lon > area.w && place.lon < area.e);
}

// ---------- Kurzer Weg = langer Weg ----------
{
  // wandernde Schauer, jede Zelle und Vorlaufzeit anders
  const w = box.right - box.left + 1, n = w * (box.bottom - box.top + 1), t0 = Math.floor(now / 1000 / 300) * 300;
  const leads = Array.from({ length: 25 }, (_, k) => k * 5), dist = coverageDist(DWD_COVERAGE);
  const frameAt = async (lead) => ({ box, vals: Uint16Array.from({ length: n }, (_, i) => Math.max(0, 40 * Math.sin(((i % w) + lead) / 9) + 25 * Math.cos(Math.floor(i / w) / 7 - lead / 20))) });
  // Schnee ortsfest westlich von x; überall Echos, damit es an jedem Ort feststeht
  const scene = (snowWest) => async (z, tx) => Uint8Array.from({ length: TILE * TILE }, (_, k) => enc(20, tx * TILE + (k % TILE) < snowWest));
  let wet = 0, snowy = 0;
  const bad = [], spots = [...CORNERS, [place.lat, place.lon], [52.45, 13.3], [52.6, 13.6]];
  for (const [lat, lon] of spots) for (const [name, west] of [['Regen', -Infinity], ['Schnee', Infinity], ['Grenze', lon2px(13.45, 7)]]) {
    const rvTile = scene(west), quick = await pointFromDwd({ lat, lon, leads, frameAt, rvTile, dist: INSIDE });
    const loadTile = async (path, z, x, y) => mixRegion({ z, px0: x * TILE, py0: y * TILE, W: TILE, H: TILE, frame: await frameAt(0), dist, rv: await rvTile(z, x, y), stale: true });
    const ext = async (lead, r) => mixRegion({ ...r, frame: await frameAt(lead), dist, ext: true });
    ext.alone = async () => true;
    const full = await pointNowcast({ loadTile, past: [{ time: t0, path: 'd' }], lat, lon, leads, ext });
    quick?.steps.forEach((s, i) => {
      const o = full.steps[i];
      if (s.cover) { wet++; if (s.snow) snowy++; }
      if (s.lead !== o.lead || Math.abs(s.cover - o.cover) > 0.01 || Math.abs(s.rate - o.rate) > 0.05 * Math.max(1, o.rate) || (s.cover > 0.1 && o.cover > 0.1 && s.snow !== o.snow)) bad.push(`${name} ${lat},${lon} +${s.lead}: ${JSON.stringify(s)} statt ${JSON.stringify(o)}`);
    });
    if (!quick || Math.abs(quick.near - full.near) > 0.005) bad.push(`${name} ${lat},${lon}: Nähe ${quick?.near} statt ${full.near}`);
  }
  check('Kurzer Weg: gleiches Ergebnis wie pointNowcast, mit Regen, Schnee und an der Grenze dazwischen', !bad.length && wet > 50 && snowy > 10 && snowy < wet, `${wet} nasse Punkte, ${snowy} mit Schnee; ${bad.slice(0, 3).join(' | ')}`);
  // Schnee weit im Westen, am Ort keine Echos im Bild von RainViewer: offen, ob es schneit
  const far = async (z, tx) => Uint8Array.from({ length: TILE * TILE }, (_, k) => (tx * TILE + (k % TILE) < lon2px(11.6, 7) ? enc(30, true) : 0));
  const wetAt = async (lead) => ({ box, vals: (await frameAt(lead)).vals.fill(40) });
  check('Kurzer Weg: offen, ob es schneit -> Regen, aber gekennzeichnet', await pointFromDwd({ lat: place.lat, lon: place.lon, leads, frameAt: wetAt, rvTile: far, dist }).then((r) => r.open === true && r.steps.every((s) => s.cover === 1 && !s.snow)));
  check('Kurzer Weg: fehlendes Bild oder Rand des Gebiets -> null', await pointFromDwd({ lat: place.lat, lon: place.lon, leads, frameAt: async (l) => (l === 30 ? null : frameAt(l)), rvTile: async () => null, dist }) === null
    && await pointFromDwd({ lat: 48, lon: 20, leads, frameAt, rvTile: async () => null, dist }) === null);
  check('Kurzer Weg: ohne Bild von RainViewer Regen', (await pointFromDwd({ lat: place.lat, lon: place.lon, leads, frameAt: wetAt, rvTile: async () => null, dist }))?.steps.every((s) => s.cover === 1 && !s.snow));
  check('Kreis und Umkreis nach den Werten der App', Math.abs(kmPerPx(place.lat, 7) - 0.745) < 0.01);
}

// ---------- Server: Zeitplan und Antwort ----------
const saved = new Map(), asked = [];
let answer = (url) => {
  const u = new URL(url), q = u.searchParams;
  if (u.host === 'api.brightsky.dev') return Response.json(mock.dwdRadar(q.get('bbox'), Date.parse(q.get('date')) / 1000, Date.parse(q.get('last_date')) / 1000, now / 1000));
  if (u.host === 'api.rainviewer.com') return Response.json({ radar: { past: [{ time: 1, path: '/v2/alt' }, { time: now / 1000 - 300, path: '/v2/radar/neu' }] } });
  if (u.host === 'tilecache.rainviewer.com') return new Response(new Uint8Array(20000).fill(7));
  return Response.json(mock.forecast(place.lat, place.lon, 'normal', now / 1000));
};
const env = (t) => ({ now: t, fetch: async (url, o) => { asked.push([url, o]); return answer(url); }, put: async (k, v) => { saved.set(k, v); } });
{
  const first = await refill(env(now)), a = asked.splice(0).map(([u]) => new URL(u));
  check('Zeitplan: Radar und Vorhersage', !first.length && [...saved.keys()].sort().join() === 'radar,wetter' && a.length === 2, first.join());
  const { box: b, from, to } = { box, from: Math.floor(now / (5 * MIN)) * 300 - 900, to: Math.floor(now / (5 * MIN)) * 300 + 7500 };
  check('Zeitplan: fragt dieselben Adressen ab wie die App', a[0].href === new URL(radarUrl(b, from, to)).href && a[1].href === new URL(forecastUrl(place.lat, place.lon)).href && a[1].href.startsWith(FORECAST_URL));
  const second = await refill(env(now + 5 * MIN)), c = asked.splice(0);
  check('Zeitplan: fünf Minuten später Radar und Schnee', !second.length && [...saved.keys()].sort().join() === 'radar,schnee,wetter' && c.at(-1)[0] === 'https://tilecache.rainviewer.com/v2/radar/neu/512/5/17/10/2/1_1.png', second.join());
  const keep = new Map(saved), good = answer;
  answer = (url) => (url.includes('brightsky') ? new Response('<html>', { status: 200 }) : new Response('{}', { status: 429 }));
  const errors = await refill(env(now + 10 * MIN));
  answer = good; asked.length = 0;
  check('Zeitplan: Scheitert ein Dienst, bleibt der bisherige Teil', errors.length === 2 && PARTS.every((n) => saved.get(n) === keep.get(n)), errors.join(' | '));
  const pack = JSON.parse(packOf(saved));
  check('Antwort: gültiges JSON mit allen Teilen und ihrem Alter', pack.radar.at === now + 5 * MIN && pack.wetter.at === now && pack.schnee.at === now - 5 * MIN && pack.radar.j.radar.length > 20 && atob(pack.schnee.png).length === 20000);
  check('Antwort: leerer Vorrat', packOf(new Map()) === '{}');

  let packs = 0;
  const ask = (cookie, method = 'GET', ok = true) => handle(new Request('https://rr.example/zugang/berlin', { method, headers: cookie ? { Cookie: `__Host-rr=${'a'.repeat(64)}` } : {} }), { call: async () => ({ ok }), pack: async () => { packs++; return packOf(saved); } });
  const yes = await ask(true);
  check('Abruf: nur mit Einladung', (await ask(false)).status === 403 && packs === 1 && (await ask(true, 'GET', false)).status === 403 && (await ask(true, 'POST')).status === 405 && yes.status === 200);
  check('Abruf: Der Service Worker legt ihn nicht ab', yes.headers.get('X-Zugang') === 'berlin' && yes.headers.get('Cache-Control') === 'no-store' && (await yes.json()).radar.box.top === box.top);
}

// ---------- App: Vorrat nehmen oder selbst abrufen ----------
{
  const realFetch = globalThis.fetch, realNow = Date.now;
  let clock = now + 6 * MIN, calls = [], served = packOf(saved), wait = 0;
  Date.now = () => clock;
  globalThis.fetch = async (u) => {
    calls.push(String(u));
    if (!String(u).includes('zugang')) return answer(String(u));
    if (wait) await new Promise((r) => setTimeout(r, wait));
    return served ? new Response(served) : new Response('{}', { status: 403 });
  };
  const url = forecastUrl(place.lat, place.lon), q = { maxAgeMs: 15 * MIN };
  const [w, r] = await Promise.all([berlinForecast(url, q), berlinRadar(52.45, 13.3)]);
  check('App: Vorhersage und Radar in einem Abruf', w?.at === now && !!w.raw.hourly && r?.radar.radar.length > 20 && r.snow.size === 20000 && calls.length === 1, calls.join());
  calls = [];
  check('App: anderer Ort fragt den Server gar nicht', await berlinForecast(forecastUrl(52.45, 13.3), q) === null && await berlinRadar(53.55, 10) === null && !calls.length);
  check('App: nicht neuer als das Gespeicherte -> null', await berlinForecast(url, { ...q, newerThan: now }) === null);
  const res = await getForecast(place, { force: true });
  check('App: getForecast nimmt den Vorrat mit seiner Abrufzeit', res.fetchedAt === now && !calls.some((c) => c.includes('open-meteo')), calls.join());
  calls = [];
  const pulled = await getForecast(place, { force: true, direct: true });
  check('App: Ziehen zum Aktualisieren fragt Open-Meteo selbst', pulled.fetchedAt === clock && calls.length === 1 && calls[0].includes('open-meteo'));
  clock += 20 * MIN; calls = [];
  const old = await getForecast(place, { force: true });
  check('App: zu alter Vorrat -> selbst abrufen', old.fetchedAt === clock && calls.some((c) => c.includes('open-meteo')));
  clock += MIN; served = null; calls = [];
  const none = await berlinRadar(52.45, 13.3);
  clock += MIN;
  check('App: Nach einem Fehler fünf Minuten nicht wieder fragen', none === null && await berlinRadar(52.45, 13.3) === null && calls.length === 1);
  clock += 10 * MIN; served = packOf(saved); wait = 1500;
  const t = performance.now();
  check('App: wartet nicht auf einen langsamen Server', await berlinRadar(52.45, 13.3) === null && performance.now() - t < 1200);
  globalThis.fetch = realFetch; Date.now = realNow;
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zum Vorrat bestanden');
process.exit(fail ? 1 : 0);
