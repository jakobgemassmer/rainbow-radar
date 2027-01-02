// End-to-End-Test mit Playwright (headless Chromium).
// Liefert die App unter dem Unterpfad /rainbow-radar/ aus (wie GitHub Pages) – alles
// außerhalb dieses Pfads ist 404, damit absolute Pfade auffallen. APIs werden simuliert.
//
// Aufruf:  node tests/e2e.cjs [ausgabeordner-für-screenshots]
//          E2E_PART=2/3 …  nur das zweite Drittel der Abschnitte (sie sind unabhängig): drei Läufe zugleich brauchen rund
//          ein Drittel der Zeit (so in CI)
//          E2E_BROWSER=webkit …  nur der Kurztest in diesem Browser (WebKit: die Technik hinter Safari, also jedes iPhone)

const playwright = require('playwright');
const { chromium, devices } = playwright;
const http = require('http');
const fs = require('fs');
const path = require('path');
const mock = require('./mock.cjs');

const ROOT = path.resolve(__dirname, '..');
// ausgeliefert wird der Quelltext oder – in CI – die minimierte Seite (tools/build-site.mjs), wie sie veröffentlicht wird
const SITE = process.env.E2E_SITE ? path.resolve(process.env.E2E_SITE) : ROOT;
const PREFIX = '/rainbow-radar/';
const OUT = process.argv[2] || path.join(ROOT, 'tests', 'out');
fs.mkdirSync(OUT, { recursive: true });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };

// In der gebündelten Seite stecken die Module in js/app.js; die, in die ein Test hineinsieht, gibt es dort als Export
// (tools/build-site.mjs: TEST_MODULES). Der Testserver liefert unter dem alten Pfad eine Weiterleitung auf dieselben Objekte.
const BRIDGE = { 'js/state.js': 'state', 'js/sheet.js': 'sheet', 'js/charts.js': 'charts', 'js/rain-soon.js': 'rainSoon', 'js/station.js': 'station', 'js/hero.js': 'hero' };
function bridge(file) {
  const names = [...fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/^export (?:const|let|(?:async )?function) (\w+)/gm)].map((m) => m[1]);
  return `import { ${BRIDGE[file]} as m } from './app.js';\nexport const { ${names.join(', ')} } = m;`;
}

/** Datei (in der gebündelten Seite das Bündel bundle, in dem sie steckt) für diesen Kontext verändern: hinter re kommt code */
async function patchFile(ctx, file, bundle, re, code) {
  const f = fs.existsSync(path.join(SITE, file)) ? file : bundle, js = fs.readFileSync(path.join(SITE, f), 'utf8');
  if (!re.test(js)) throw new Error(`${f}: Stelle für die Änderung nicht gefunden`);
  await ctx.route((u) => u.pathname === PREFIX + f, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: js.replace(re, (m) => m + code) }));
}

const notFound = [];
const hits = {};
// Veröffentlichung einer neuen App-Version nachstellen: der Server liefert js/config/sources.js mit dieser APP_VERSION
let serverVersion = null;
// Registrierung einer neuen Version scheitern lassen: sw.js antwortet mit einem Serverfehler
let swFail = false;
// Übernahme hängen lassen: der neue Worker ignoriert die Bitte der App (skipWaiting)
let swStuck = false;
// Dieselbe Version neu ausliefern: andere Kennung in sw.js (tools/build-site.mjs), anderer Inhalt in js/app.js
let rebuilt = false;
let slowInstall = false; // die neue sw.js braucht zum Installieren einen Moment
// Kaputte Version ausliefern: js/app.js bricht beim Start ab
let appBroken = false;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  hits[u.pathname] = (hits[u.pathname] || 0) + 1;
  // eine zweite App unter derselben Adresse (wie bei GitHub Pages), siehe 5d1
  if (u.pathname === '/andere-app/sw.js') { res.writeHead(200, { 'Content-Type': TYPES['.js'] }); return res.end('// andere App'); }
  // Vorrat für Berlin (cloudflare/vorrat.js), sonst leer: dann fragt die App die Dienste selbst
  if (u.pathname === PREFIX + 'zugang/berlin' && api.pack) { api.packCalls++; res.writeHead(200, { 'Content-Type': TYPES['.json'], 'X-Zugang': 'berlin' }); return res.end(api.pack); }
  // Verwaltung der Einladungen: gehört nicht zur App, ihr Service Worker darf weder die Seite noch die Liste beantworten (5d5)
  if (u.pathname === PREFIX + 'verwaltung') { res.writeHead(200, { 'Content-Type': TYPES['.html'] }); return res.end('<h1>Verwaltung</h1>'); }
  if (u.pathname === PREFIX + 'verwaltung/liste') { res.writeHead(200, { 'Content-Type': TYPES['.json'] }); return res.end(String(hits[u.pathname])); }
  // Zugang (cloudflare/router.js): hier immer eingeladen; die Regeln selbst prüft tests/zugang.test.mjs
  if (u.pathname.startsWith(PREFIX + 'zugang/')) { res.writeHead(200, { 'Content-Type': TYPES['.json'] }); return res.end('{}'); }
  if (!u.pathname.startsWith(PREFIX)) { notFound.push(u.pathname); res.writeHead(404); return res.end('not found'); }
  if (swFail && u.pathname === PREFIX + 'sw.js') { res.writeHead(503); return res.end('unavailable'); }
  let p = path.join(SITE, decodeURIComponent(u.pathname.slice(PREFIX.length)));
  if (p.endsWith(path.sep) || p === SITE) p = path.join(p, 'index.html');
  const file = path.relative(SITE, p).split(path.sep).join('/');
  if (BRIDGE[file] && !fs.existsSync(p)) { res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-cache' }); return res.end(bridge(file)); }
  fs.readFile(p, (err, buf) => {
    if (err) { notFound.push(u.pathname); res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    if (serverVersion && u.pathname.endsWith('/js/config/sources.js')) buf = String(buf).replace(/APP_VERSION\s*=\s*(['"])[^'"]+\1/, `APP_VERSION = '${serverVersion}'`);
    if (appBroken && u.pathname === PREFIX + 'js/app.js') buf = 'throw new Error("kaputte Version");' + buf;
    if (rebuilt && u.pathname === PREFIX + 'js/app.js') buf = 'self.neuGebaut = true;' + buf;
    if (rebuilt && u.pathname === PREFIX + 'sw.js') buf += '// neu gebaut\n';
    if (slowInstall && u.pathname === PREFIX + 'sw.js') buf += "self.addEventListener('install', (e) => e.waitUntil(new Promise((done) => setTimeout(done, 1500))));\n";
    if (swStuck && u.pathname === PREFIX + 'sw.js') buf = String(buf).replace('self.skipWaiting()', 'Promise.resolve()');
    res.end(buf);
  });
});

// now: simulierte Uhr (s) für die Testdaten, wenn die Seite eine gesteuerte Uhr hat; forecast zählt Vorhersage-Abrufe
const api = { satWidths: [], rvFrames: new Set(), rvNoCoverage: false, now: null, edit: null, dwdRadar: false, dwdRadarCalls: 0, forecast: 0, bright: false, ensemble: false, ensembleHold: null, ensembleCalls: 0, scenario: 'normal', fail: null, dwd: false, grid: 0, gridPoints: 0, rvOffset: 0, air: 0, climate: 0, climateFail: false, airHold: false, airHeld: [], climateLog: [], sat: 0, satFail: false, satCaps: 0, satHold: null, wind: 0, daten: false, datenCalls: [] };
// Luft-Antworten zurückhalten (airHold) und freigeben – außer für den Ort mit Breite keepLat. Damit hängt das Vorladen
// eines Orts bei der Luft, bis der Test weitergewechselt hat: unabhängig vom Tempo des Testlaufs
function releaseAir(keepLat = null) {
  const keep = (h) => keepLat != null && Math.abs(h.lat - keepLat) < 0.01;
  for (const h of api.airHeld.filter((x) => !keep(x))) h.release();
  api.airHeld = api.airHeld.filter(keep);
}
// 1×1 transparentes PNG für Kartenkacheln
const tileCache = {};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==', 'base64');
const BLACK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==', 'base64'); // Abdeckungskarte: kein Radar
const SAT_TILE = mock.satImage(256, 256);
const CORS = { 'access-control-allow-origin': '*' };
/** o.hint: die einmaligen Tipps zeigen (sonst gelten sie als gesehen und liegen nicht über Kacheln und Karte) */
async function routeApis(ctx, o = {}) {
  if (!o.hint) await ctx.addInitScript(() => { try { for (const [k, v] of [['tileHint', 2], ['mapHint', 1]]) localStorage.getItem(`rr:v1:${k}`) || localStorage.setItem(`rr:v1:${k}`, JSON.stringify({ test: v, release: v })); } catch { /* fremder Rahmen ohne Speicher */ } });
  await ctx.route('https://api.open-meteo.com/**', async (route) => {
    if (api.fail === '429') return route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":true,"reason":"Minutely API request limit exceeded. Please try again in one minute."}' });
    if (api.fail === 'tag') return route.fulfill({ status: 429, contentType: 'application/json', headers: CORS, body: '{"error":true,"reason":"Daily API request limit exceeded. Please try again tomorrow."}' });
    if (api.fail === 'net') return route.abort('internetdisconnected');
    const u = new URL(route.request().url());
    const lats = u.searchParams.get('latitude').split(',').map(Number);
    const lons = u.searchParams.get('longitude').split(',').map(Number);
    if (u.searchParams.get('minutely_15')?.includes('precipitation')) { // Radar-Modellpunkte (die Vorhersage fragt nur Sonnenschein ab)
      if (api.gridFail) return route.fulfill({ status: 503, contentType: 'application/json', headers: CORS, body: '{}' });
      api.grid++; api.gridPoints += lats.length;
      return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(mock.grid(lats, lons, undefined, +(u.searchParams.get('past_hours') || 0))) });
    }
    if (u.pathname.endsWith('/elevation')) { api.elevation = (api.elevation || 0) + 1; return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ elevation: mock.elevation(lats, lons) }) }); }
    if (u.searchParams.get('hourly') === 'wind_speed_700hPa,wind_direction_700hPa') { // Höhenwind für die Satellitenwolken
      api.wind++; api.windPoints = lats.length;
      // ein Punkt: Objekt, mehrere: Liste (wie Open-Meteo)
      const w = lats.map(() => mock.wind(api.now?.() ?? Date.now() / 1000));
      return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(w.length === 1 ? w[0] : w) });
    }
    if (u.searchParams.has('models')) {
      if (api.edit) return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{}' }); // geänderte Vorhersage: allein, ohne Vergleich
      return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(mock.spread(lats[0], lons[0], api.scenario, api.now?.())) });
    }
    api.forecast++;
    const out = lats.map((la, i) => mock.forecast(la, lons[i], api.scenario, api.now?.()));
    if (api.edit) out.forEach(api.edit); // ein Test ändert die Vorhersage
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(out.length === 1 ? out[0] : out) });
  });
  // Ensemble: nur mit api.ensemble (sonst eine leere Antwort – die App nimmt dann den Vergleich einzelner Modelle)
  await ctx.route('https://ensemble-api.open-meteo.com/**', async (route) => {
    const u = new URL(route.request().url());
    api.ensembleCalls++;
    if (api.ensembleHold) await api.ensembleHold; // ein Test hält es zurück
    const body = api.ensemble ? mock.ensemble(+u.searchParams.get('latitude'), +u.searchParams.get('longitude'), api.scenario, api.now?.()) : { hourly: { time: [] } };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  });
  // Klima: Archiv und Meerestemperatur (api.climate zählt die Anfragen, api.climateFail simuliert Fehler, api.climateYearFail nur beim Vorjahr)
  await ctx.route(/https:\/\/(archive|marine)-api\.open-meteo\.com\/.*/, (route) => {
    const u = new URL(route.request().url());
    const q = (k) => u.searchParams.get(k);
    const isArchive = u.hostname.startsWith('archive');
    if (isArchive) { api.climate++; api.climateLog.push({ lat: +q('latitude'), t: Date.now() }); }
    if (api.climateFail && isArchive) return route.fulfill({ status: 429, contentType: 'application/json', headers: CORS, body: JSON.stringify({ error: true, reason: `${api.climateFail} API request limit exceeded.` }) });
    if (api.climateYearFail && isArchive && +q('start_date').slice(0, 4) > 2020) return route.fulfill({ status: 500, contentType: 'application/json', headers: CORS, body: '{}' });
    const body = (isArchive ? mock.archive : mock.marine)(+q('latitude'), +q('longitude'), q('start_date'), q('end_date'));
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  });
  await ctx.route('https://air-quality-api.open-meteo.com/**', async (route) => {
    const u = new URL(route.request().url());
    const lat = +u.searchParams.get('latitude');
    api.air++;
    if (api.airHold) await new Promise((release) => api.airHeld.push({ lat, release }));
    await route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(mock.airQuality(lat, +u.searchParams.get('longitude'))) })
      .catch(() => {}); // Anfrage inzwischen abgebrochen (anderer Ort)
  });
  await ctx.route('https://geocoding-api.open-meteo.com/**', (route) => {
    const u = new URL(route.request().url());
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(mock.geocode(u.searchParams.get('name'))) });
  });
  await ctx.route('https://api.rainviewer.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(mock.rainviewer((api.now?.() ?? Math.floor(Date.now() / 1000)) + api.rvOffset)) }));
  await ctx.route(/https:\/\/(tilecache\.rainviewer\.com|tile\.openstreetmap\.org)\/.*/, (route) => {
    // Radarkacheln: ziehende Regenbänder (für die Hochrechnung), Karte: leeres PNG
    const m = route.request().url().match(/\/radar\/mock(\d+)\/(256|512)\/(\d+)\/(\d+)\/(\d+)\//);
    if (m && api.rvTiles === 'fail') return route.fulfill({ status: 503, contentType: 'text/plain', headers: CORS, body: '' });
    if (m) api.rvFrames.add(+m[1]);
    const cov = api.rvNoCoverage && route.request().url().includes('/v2/coverage/');
    const body = m ? (tileCache[m.slice(1).join('/')] ||= mock.radarTile(+m[1], +m[3], +m[4], +m[5], +m[2])) : cov ? BLACK_PNG : PNG;
    route.fulfill({ status: 200, contentType: 'image/png', headers: CORS, body });
  });
  await ctx.route('https://maps.dwd.de/**', async (route) => {
    const u = new URL(route.request().url());
    // Satellitenbild der Wolken: Capabilities (neuestes Bild vor gut einer Stunde) und das Bild selbst
    if (/Satellite/.test(u.pathname + u.search)) {
      if (api.satFail) return route.fulfill({ status: 503, contentType: 'text/plain', headers: CORS, body: '' });
      const now = api.now?.() ?? Math.floor(Date.now() / 1000);
      if (/GetCapabilities/i.test(u.search)) { api.satCaps++; return route.fulfill({ status: 200, contentType: 'application/xml', headers: CORS, body: mock.satCaps(Math.floor((now - 3600) / 10800) * 10800) }); }
      api.sat++;
      api.satWidths.push(+u.searchParams.get('width'));
      if (api.satHold) await api.satHold; // ein Test hält das Bild zurück (Ladezustand)
      const W = Math.min(1024, +u.searchParams.get('width') || 64), H = Math.min(1024, +u.searchParams.get('height') || 64);
      return route.fulfill({ status: 200, contentType: 'image/png', headers: CORS, body: mock.satImage(W, H) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(mock.dwd(api.dwd)) });
  });
  // Bright Sky: jede vergangene Stunde voll sonnig gemessen; ein Wert aus der Vorhersage und eine ferne Station werden ignoriert
  await ctx.route('https://api.brightsky.dev/**', (route) => {
    const u = new URL(route.request().url());
    // DWD-Radar: nur wenn ein Test es einschaltet (api.dwdRadar)
    if (u.pathname === '/radar') {
        // aus: keine Bilder (die App nimmt RainViewer); 'fail': Serverfehler
      if (api.dwdRadar === 'fail') return route.fulfill({ status: 503, contentType: 'application/json', headers: CORS, body: '{}' });
      if (!api.dwdRadar) return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{"radar":[]}' });
      api.dwdRadarCalls++;
      const q = (k) => Date.parse(u.searchParams.get(k)) / 1000;
      return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(mock.dwdRadar(u.searchParams.get('bbox'), q('date'), q('last_date'), (api.now?.() ?? Math.floor(Date.now() / 1000)) + api.rvOffset)) });
    }
    // aktueller Messwert (Messwert-Anpassung): nur wenn ein Test ihn setzt (api.station), sonst keine Station
    if (api.bright && u.pathname === '/weather' && u.searchParams.get('max_dist') === '30000') return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(mock.brightForecast(Math.floor(Date.now() / 1000))) }); // Ersatz-Vorhersage
    if (u.pathname.endsWith('/current_weather')) return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(api.station ? api.station() : {}) });
    const from = Date.parse(u.searchParams.get('date')) / 1000, to = Date.parse(u.searchParams.get('last_date')) / 1000;
    const weather = [];
    // gemessen wechselnd sonnig/teils/bewölkt: auch wenn nach Sonnenuntergang der ganze Tag gemessen ist,
    // bleibt der Bogen mehrfarbig (sonst schlägt „Bogen eingefärbt“ zwischen Untergang und +30 Min. fehl)
    for (let t = Math.ceil(from / 3600) * 3600; t <= to; t += 3600) weather.push({ timestamp: new Date(t * 1000).toISOString(), sunshine: [60, 30, 0][(t / 3600) % 3], source_id: 1 });
    weather.push({ timestamp: new Date((Math.floor(to / 3600) + 1) * 3600e3).toISOString(), sunshine: 60, source_id: 2 });
    weather.push({ timestamp: new Date((Math.floor(to / 3600) + 2) * 3600e3).toISOString(), sunshine: 60, source_id: 3 });
    const sources = [{ id: 1, observation_type: 'current', station_name: 'BERLIN-MITTE', distance: 2100 },
      { id: 2, observation_type: 'forecast', station_name: 'BERLIN-MITTE', distance: 2100 },
      { id: 3, observation_type: 'current', station_name: 'WEIT WEG', distance: 40000 }];
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ weather, sources }) });
  });
  // Zweig „data“: leer (die App nimmt Bright Sky und den Geodienst), mit api.daten: Satellitenkacheln und Stationen
  await ctx.route('https://raw.githubusercontent.com/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/data/')[1];
    api.datenCalls.push(path);
    if (/\.jpg$/.test(path)) return route.fulfill({ status: 200, contentType: 'image/jpeg', headers: CORS, body: SAT_TILE });
    return route.fulfill({ status: 200, contentType: 'text/plain', headers: CORS, body: JSON.stringify((api.daten && mock.daten(path, Math.floor(Date.now() / 1000))) || {}) });
  });
  await ctx.route('https://nominatim.openstreetmap.org/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(mock.reverse()) }));
}

// Aufteilen (E2E_PART=k/n): Jeder Abschnitt geht an den bisher kürzesten Teil – in jedem Teil gleich gerechnet.
const [PART, PARTS] = (process.env.E2E_PART || '1/1').split('/').map(Number);
if (!(PART >= 1 && PART <= PARTS)) throw new Error('E2E_PART: k/n mit 1 ≤ k ≤ n');
const load = new Array(PARTS).fill(0);
let block = null;
/** Ist der nächste Abschnitt (rund sec Sekunden lang) in diesem Teil dran? */
function turn(name, sec) {
  if (process.env.E2E_BROWSER) return false; // dort läuft nur der Kurztest
  if (block) console.log(`  (${block.name}: ${((Date.now() - block.at) / 1000).toFixed(0)} s)`);
  block = null;
  if (process.env.E2E_ONLY) { // nur diese Abschnitte (Entwicklung): E2E_ONLY=8,9
    if (!process.env.E2E_ONLY.split(',').includes(name.split(':')[0])) return false;
    block = { name, at: Date.now() };
    return true;
  }
  const k = load.indexOf(Math.min(...load));
  load[k] += sec;
  if (k !== PART - 1) return false;
  block = { name, at: Date.now() };
  return true;
}

const results = [];
function check(name, cond, info = '') {
  results.push({ name, ok: !!cond, info });
  console.log(`${cond ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`);
}

const location = (u) => new URL(u).hash.slice(1);
/** Das Startbild fängt Berührungen ab (Antippen beendet es): vor rohen Gesten abwarten */
const splashGone = (page) => page.waitForFunction(() => !document.querySelector('#splash'), null, { timeout: 10000 });
// Echte Touch-Geste über CDP (Start x0 → Ende x1 auf Höhe y, optional senkrecht nach y1)
async function swipe(page, x0, x1, y, y1 = y) {
  await splashGone(page);
  const cdp = await page.context().newCDPSession(page);
  const steps = 8;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y: y + ((y1 - y) * i) / steps }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

// Aktualisieren auf Touch-Geräten: oben nach unten ziehen (js/ptr.js) – einen Knopf gibt es dort nicht
async function pullToRefresh(page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await swipe(page, 180, 180, 160, 480);
}

/** Einstellungen: Blatt aus „Orte“ öffnen (page: Unterseiten der Reihe nach), schließen */
async function openSettings(page, ...pages) {
  await page.click('.tabbar a[data-view="orte"]');
  await page.click('#settings-btn');
  await page.waitForSelector('.sheet.show .set');
  await page.waitForTimeout(400);
  for (const id of pages) { await page.click(`.sheet [data-go="${id}"]`); await page.waitForFunction(() => !document.querySelector('.sheet-still')); }
}
async function closeSettings(page) {
  await page.click('.sheet-close');
  await page.waitForFunction(() => !document.querySelector('.sheet.show') && !document.documentElement.classList.contains('sheet-open') && !history.state?.sheet);
}
function watch(page, errors) {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}${/Failed to load resource/.test(m.text()) ? ` (${m.location().url})` : ''}`); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
}

/** Antwort der Seite oder null: Lädt sie gerade neu, geht eine Frage an sie verloren – sie scheitert oder bleibt (selten) für immer offen */
const ask = (p, ms = 5000) => { let t; return Promise.race([p.catch(() => null), new Promise((done) => { t = setTimeout(done, ms, null); })]).finally(() => clearTimeout(t)); };

/** Kurztest in einem anderen Browser: Start, alle Ansichten, Neustart aus dem Speicher, neue Version */
async function shortTest(browser, base, errors) {
  const berlin = { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' };
  const open = async (opts) => {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'de-DE', timezoneId: 'Europe/Berlin', ...opts });
    await routeApis(ctx);
    await ctx.addInitScript((p) => {
      localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p }));
      localStorage.setItem('rr:v1:favorites', JSON.stringify([p]));
    }, berlin);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
    await page.goto(base);
    return { ctx, page };
  };
  const seen = (page, sel) => page.waitForSelector(sel, { timeout: 20000 }).then(() => true, () => false);
  Object.assign(api, { ensemble: true, dwdRadar: true });
  {
    const { ctx, page } = await open({ serviceWorkers: 'block' });
    check('Heute: Temperatur und Stunden', await seen(page, '.hero-temp') && await seen(page, '.hourly .hr'));
    for (const [view, sel] of [['vorschau', '.day-row'], ['radar', '#view-radar .leaflet-pane img, #view-radar .leaflet-pane canvas'], ['klima', '.clim-table tbody tr'], ['orte', '#fav-list .row-temp']]) {
      await page.click(`.tabbar a[data-view="${view}"]`);
      check(`Ansicht ${view}`, await seen(page, sel));
      if (view === 'radar') {
        await page.waitForTimeout(4000);
        const msg = await page.evaluate(() => { const e = document.querySelector('.map-status'); return e && !e.hidden ? e.textContent.trim() : ''; });
        check('Radar: Bilder ohne Fehlermeldung', !/nicht/.test(msg), msg);
      }
      await page.screenshot({ path: path.join(OUT, `kurz-${view}.png`) });
    }
    await ctx.close();
  }
  {
    const { ctx, page } = await open({});
    await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 20000 });
    await page.reload();
    check('Neustart aus dem Speicher', await seen(page, '.hero-temp'));
    serverVersion = '9.9.9-kurz';
    await page.reload();
    const now = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('rr-shell-')).join()).catch(() => '');
    // Antwort merken: Die App lädt sich danach neu, eine zweite Frage träfe mitten hinein und bliebe leer
    let shell = '';
    for (let i = 0; i < 60 && (shell = await now()) !== 'rr-shell-v9.9.9-kurz'; i++) await page.waitForTimeout(250);
    const runs = await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.includes('9.9.9-kurz') && !!document.querySelector('.hero-temp'), null, { timeout: 20000 }).then(() => true, () => false);
    check('Neue Version übernimmt, App startet', shell === 'rr-shell-v9.9.9-kurz' && runs, JSON.stringify({ shell, runs }));
    serverVersion = null;
    await ctx.close();
  }
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}${PREFIX}`;
  console.log('Basis-URL', BASE);
  const only = process.env.E2E_BROWSER;
  const browser = await (only ? playwright[only] : chromium).launch();
  const allErrors = [];

  // ---------- 1. Android 360×800, hell: Erststart, Suche, Ort wählen ----------
  if (turn('1', 75)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light', locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('.start-sheet');
    check('Erststart: Karte und Blatt mit beiden Wegen zum Ort', await page.evaluate(() => location.hash === '#start' && document.querySelectorAll('.start-sheet .btn').length === 2));
    const oneLine = await page.evaluate(() => ['.start-sheet h1', '.start-sub'].map((q) => { const e = document.querySelector(q); return Math.round(e.offsetHeight / parseFloat(getComputedStyle(e).lineHeight)); }).join());
    check('Erststart: Überschrift und Satz darunter je in einer Zeile', oneLine === '1,1', oneLine);
    // Vorschau für geteilte Links: steht in der Startseite für Gäste (cloudflare/router.js setzt %ADRESSE% ein), das Bild gibt es
    const og = Object.fromEntries([...fs.readFileSync(path.join(ROOT, 'cloudflare/seiten/start.html'), 'utf8').matchAll(/<meta property="(og:[\w:]+)" content="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const ogImg = await page.request.get(BASE + og['og:image'].replace('%ADRESSE%/', ''));
    check('Link-Vorschau: Titel, Beschreibung, Bild (JPEG, unter 300 KB)', og['og:title'] && og['og:description'] && ogImg.ok()
      && ogImg.headers()['content-type'] === 'image/jpeg' && (await ogImg.body()).length < 300 * 1024, JSON.stringify(og));
    await page.waitForSelector('.start .leaflet-control-attribution, #map .leaflet-control-attribution');
    await page.screenshot({ path: path.join(OUT, '01-erststart-android-hell.png') });
    await page.click('[data-start="search"]');
    await page.waitForTimeout(150);
    check('„Ort suchen“: Suchfeld hat Fokus', await page.evaluate(() => document.activeElement?.id === 'q'));
    await page.fill('#q', 'Berl');
    await page.waitForSelector('#search-results .row-main');
    await page.screenshot({ path: path.join(OUT, '02-suche-android-hell.png') });
    await page.click('#search-results .row-main >> nth=0');
    await page.waitForSelector('.hero-temp');
    check('Heute-Ansicht nach Auswahl', (await page.textContent('#today-title')) === 'Berlin');
    check('Kein Status-Hinweis bei aktuellen Daten', (await page.$('.status-line')) == null);
    {
      const foot = await page.evaluate(() => [...document.querySelectorAll('.tiles-today .tile')].find((e) => e.querySelector('.tile-title').textContent === 'Niederschlag')?.querySelector('.tile-foot').textContent.trim());
      check('Niederschlagskachel Heute: „Nächste 24h: … mm“', /^Nächste 24h: [\d,]+ mm$/.test(foot), foot);
    }
    {
      // Eine Spalte „Jetzt“: Kopf, Stundenleiste, Stundendetail, Diagramm und Wind-Karte zeigen dieselben Werte
      // (Testdaten: Augenblickswerte weichen von der Stundenspalte ab)
      // Heute kann währenddessen neu zeichnen (z. B. kommt „Regen in X Minuten“): dann noch einmal zeigen
      let box = null, v = null;
      for (let i = 0; i < 3 && !(v?.tip && v.detailTitle); i++) {
        if (!(await page.$('#hour-detail:not([hidden])'))) await page.click('.hr-btn >> nth=0');
        await page.waitForSelector('#hour-detail:not([hidden])');
        box = await page.locator('#chart24 .now-mark line').boundingBox(); // der Strich steht auf „Jetzt“
        if (!box) { await page.waitForTimeout(300); continue; }
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForSelector('#chart24 .chart-tip:not([hidden])', { timeout: 3000 }).catch(() => {});
        v = await page.evaluate(() => {
          const t = (sel) => document.querySelector(sel)?.textContent.trim();
          const cells = Object.fromEntries([...document.querySelectorAll('#hour-detail .hd-cell')].map((c) => [c.querySelector('.hd-k').textContent.trim(), c.querySelector('.hd-v').textContent.trim()]));
          const wind = [...document.querySelectorAll('.wind-card .wind-row .tile-big')].map((e) => e.textContent.trim());
          return { hero: t('.hero-temp'), feels: t('.hero-sub').replace('Gefühlt ', ''), strip: t('.hourly .hr-temp'), detailTitle: t('#hour-detail .hd-title'),
            detailTemp: cells.Temperatur, detailWind: cells['Wind/Böen'], tip: t('#chart24 .chart-tip'), windTile: wind };
        });
      }
      const [dTemp, dFeels] = /^(\S+)\s+\(gef\. (\S+)\)$/.exec(v.detailTemp)?.slice(1) || [];
      const [dWind, dGust] = (v.detailWind || '').split(/[/\s]/);
      check('„Jetzt“ überall gleich: Temperatur in Kopf, Leiste, Detail und Diagramm', v.detailTitle.startsWith('Jetzt') && v.strip === v.hero
        && dTemp === v.hero && v.tip.startsWith('Jetzt') && v.tip.includes(v.hero), JSON.stringify(v));
      check('„Jetzt“ überall gleich: gefühlt in Kopf und Detail', dFeels === v.feels, `${v.feels} / ${dFeels}`);
      check('„Jetzt“ überall gleich: Wind und Böen in Wind-Karte und Detail', dWind === v.windTile[0] && dGust === v.windTile[1], `${v.windTile} / ${v.detailWind}`);
      await page.click('.hr-btn >> nth=0'); // Detail wieder zu
      await page.mouse.move(box.x + box.width / 2, box.y - 60);
    }
    const hours = await page.$$eval('.hourly .hr', (els) => els.length);
    check('Stundenleiste hat 25 Einträge (Jetzt + 24 h)', hours === 25, String(hours));
    {
      // Neuzeichnen (Minutentakt, nachgeladene Daten) lässt die Leiste stehen
      await page.$eval('.hourly', (e) => { e.scrollLeft = 300; });
      await page.waitForTimeout(200); // Einrasten (scroll-snap)
      const before = await page.$eval('.hourly', (e) => e.scrollLeft);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.waitForTimeout(200);
      const left = await page.$eval('.hourly', (e) => e.scrollLeft);
      check('Stundenleiste behält den Scrollstand beim Neuzeichnen', before > 100 && Math.abs(left - before) < 2, `${before} -> ${left}`);
      // Neuzeichnen, bevor das scroll-Ereignis kommt (Daten kommen genau beim Wischen): Leiste bleibt trotzdem stehen
      const race = await page.evaluate(async () => {
        const e = document.querySelector('.hourly');
        e.scrollLeft = 600;
        const set = e.scrollLeft;
        window.dispatchEvent(new Event('offline'));
        await new Promise((r) => setTimeout(r, 300));
        return { set, left: document.querySelector('.hourly').scrollLeft };
      });
      check('Stundenleiste: Neuzeichnen vor dem scroll-Ereignis setzt sie nicht zurück', race.set > 400 && Math.abs(race.left - race.set) < 2, JSON.stringify(race));
      // Antippen: die äußerste ganz sichtbare Stunde (und jede angeschnittene) wandert in die Mitte, links wie rechts
      await page.waitForTimeout(200);
      const taps = await page.evaluate(() => {
        const e = document.querySelector('.hourly'), x = e.scrollLeft, x0 = e.getBoundingClientRect().left - x, r = [];
        for (const li of e.children) {
          const l = li.getBoundingClientRect().left - x0 - x, right = l + li.offsetWidth;
          if (right <= 0 || l >= e.clientWidth) continue;
          let to = null;
          e.scrollTo = (o) => { to = o.left; };
          li.firstElementChild.click();
          li.firstElementChild.click(); // wieder zu
          r.push({ cut: l < 0 || right > e.clientWidth, to, mid: x + l + li.offsetWidth / 2 - e.clientWidth / 2 });
        }
        delete e.scrollTo;
        return r;
      });
      const full = taps.map((t, k) => (t.cut ? -1 : k)).filter((k) => k >= 0), edge = (k) => taps[k].cut || k === full[0] || k === full.at(-1);
      check('Stundenleiste: Antippen holt die letzte ganz sichtbare Stunde in die Mitte, links wie rechts',
        full.length > 3 && taps[0].cut && taps.every((t, k) => (edge(k) ? Math.abs(t.to - t.mid) < 1 : t.to === null)), JSON.stringify(taps));
      await page.$eval('.hourly', (e) => { e.scrollLeft = 0; e.dispatchEvent(new Event('scroll')); });
    }
    check('Diagramm gezeichnet', await page.$('#chart24 svg path.tline') != null);
    const axes = await page.$eval('#chart24 svg', (e) => ({ words: [...e.querySelectorAll('.paxis text')].map((t) => t.textContent).join(), lines: e.querySelectorAll('.ygrid').length, bars: e.querySelectorAll('.b-rain, .b-snow').length, now: e.querySelector('.xt')?.textContent }));
    check('Diagramm: Niederschlagsachse mit Wörtern, jede Stufe zwischen zwei Linien', axes.words === 'leicht,mittel,stark' && axes.lines === 4, JSON.stringify(axes));
    {
      // Zeichnet die Ansicht gerade neu, hat das alte Diagramm keine Maße mehr: noch einmal messen
      let box = null;
      for (let n = 0; n < 20 && !box; n++) { if (n) await page.waitForTimeout(100); box = await page.locator('#chart24 svg').boundingBox(); }
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      check('Diagramm: Wert beim Überstreichen', await page.isVisible('#chart24 .chart-tip'));
      check('Diagramm: Temperatur im Hinweis in Temperaturfarbe', await page.$eval('#chart24 .chart-tip .tip-temp', (e) => getComputedStyle(e).color !== getComputedStyle(e.parentElement).color));
      await page.mouse.move(box.x + box.width / 2, box.y - 60);
      await page.waitForTimeout(1150);
      check('Diagramm: nach max. 1 s wieder Ausgangsansicht', await page.isHidden('#chart24 .chart-tip'));
    }
    {
      // Sonnenkachel im Browser (die Rechnung dahinter prüft tests/sun.test.mjs)
      const sun = await page.evaluate(() => {
        const segs = [...document.querySelectorAll('.sun-card .sa-seg')].map((e) => e.getAttribute('class'));
        return { title: document.querySelector('#t-sun').textContent, segs };
      });
      check('Sonne: Titel mit Tag', /^Sonne (heute|morgen)$/.test(sun.title), sun.title);
      check('Sonne: Bogen eingefärbt (sonnig/teils/bewölkt), gleiche Stufen zusammengefasst', sun.segs.length >= 3
        && sun.segs.every((c) => /lv-(sun|part|cloud)/.test(c)) && new Set(sun.segs).size >= 2
        && sun.segs.filter((c) => c.includes('sa-end')).length === 2, sun.segs.join(' | '));
      await page.locator('.sun-card').screenshot({ path: path.join(OUT, '03b-sonne-android-hell.png') });
    }
    await page.click('.hr-btn >> nth=3');
    await page.waitForSelector('#hour-detail:not([hidden])');
    check('Stunde antippen zeigt Regendetails (Risiko mit Tropfen/Flocke)', await page.evaluate(() => {
      const k = document.querySelector('#hour-detail .hd-k');
      return k.textContent.trim() === 'Risiko' && !!k.querySelector('.drop-ic, .flake-ic') && document.querySelector('#hour-detail').textContent.includes('Menge');
    }));
    await page.click('.hr-btn >> nth=3');
    check('Erneutes Antippen schließt Details', await page.isHidden('#hour-detail'));
    {
      // Neuzeichnen gleicht ab statt zu ersetzen (js/morph.js): Fokus bleibt, offene Details werden nicht neu vorgelesen
      await page.focus('.hr-btn >> nth=5');
      await page.keyboard.press('Enter');
      await page.waitForSelector('#hour-detail:not([hidden])');
      const before = await page.evaluate(() => {
        window.__hero = document.querySelector('#view-heute .hero');
        window.__muts = 0;
        new MutationObserver((m) => { window.__muts += m.length; }).observe(document.querySelector('#hour-detail'), { childList: true, subtree: true, characterData: true });
        return document.activeElement?.dataset.hour;
      });
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.waitForTimeout(200);
      const after = await page.evaluate(() => ({
        hour: document.activeElement?.dataset.hour,
        heroKept: window.__hero === document.querySelector('#view-heute .hero'),
        open: !document.querySelector('#hour-detail').hidden,
        muts: window.__muts,
      }));
      check('Neuzeichnen: Fokus bleibt auf der Stunde', before != null && after.hour === before, `${before} -> ${after.hour}`);
      check('Neuzeichnen: Elemente bleiben erhalten, offene Details unverändert', after.heroKept && after.open && after.muts === 0, JSON.stringify(after));
      await page.keyboard.press('Enter');
      await page.evaluate(() => document.activeElement?.blur());
    }
    // Regen in X Minuten (Radar-Hochrechnung am Ort), Luftqualität und Pollen
    {
      // Berlin ist in den Testdaten trocken: Das steht nach der Berechnung auch da, mit Uhrzeit und ohne Balken
      const computed = await page.waitForFunction(() => !['busy', undefined].includes(document.querySelector('#rain-soon')?.dataset.state), null, { timeout: 20000 }).then(() => true, () => false);
      await page.waitForTimeout(300);
      const dryBox = await page.$eval('#rain-soon', (e) => ({ state: e.dataset.state, text: e.innerText.replace(/\s+/g, ' '), bars: e.querySelectorAll('.nc-bars i').length }));
      check('Regen in X Minuten: trocken -> „Trocken bis mindestens …“, ohne Balken', computed && dryBox.state === 'dry' && /^Trocken bis mindestens \d\d:\d\d Kein Regen im Umkreis von 2 km$/.test(dryBox.text) && dryBox.bars === 0, JSON.stringify(dryBox));
      await page.waitForSelector('#pollen-tile');
      const air = await page.evaluate(() => ({
        order: [...document.querySelectorAll('.tiles-today .tile')].map((t) => t.id || t.querySelector('.tile-title').id),
        aqi: document.querySelector('#aqi-tile').textContent.replace(/\s+/g, ' '),
        head: document.querySelector('#pollen-tile .pl-head').textContent,
        rows: [...document.querySelectorAll('#pollen-tile li')].map((li) => li.getAttribute('aria-label')),
      }));
      check('Luftqualität: Index, Stufe und Hauptschadstoff', /46\s*Mäßig/.test(air.aqi) && air.aqi.includes('Ozon') && api.air >= 1, air.aqi);
      check('Pollen: drei voreingestellte Arten mit Stufe', air.head === 'Gräser mittel' && air.rows.join() === 'Gräser: mittel,Birke: gering,Erle: keine', JSON.stringify(air));
      const days = await page.evaluate(() => [document.querySelector('#t-sun').textContent, document.querySelector('#t-pollen').textContent]);
      check('Pollen: heute/morgen wie die Sonnenkachel', /^Pollen (heute|morgen)$/.test(days[1]) && days[0].split(' ')[1] === days[1].split(' ')[1], days.join(' | '));
      const uvT = await page.textContent('#t-uv');
      check('UV: tagsüber „aktuell“, abends „morgen“ wie die Sonnenkachel', uvT === (/morgen$/.test(days[0]) ? 'UV morgen' : 'UV aktuell'), `${uvT} | ${days[0]}`);
      check('Kacheln: Grundordnung der kleinen Kacheln', air.order.slice(-6).join() === 't-niederschlag,t-uv,aqi-tile,vis-tile,pollen-tile,moon-t', air.order.join());
      check('Mond: Neumond und Vollmond als saubere Liste (nur Name und Datum)', await page.$$eval('.moon-next > div', (d) => d.length === 2 && d.every((e) => [...e.children].map((c) => c.tagName).join() === 'DT,DD')));
      const vis = await page.$eval('#vis-tile', (e) => e.innerText.replace(/\s+/g, ' '));
      check('Sichtweite: Wert und Wort', /(\d|,)+ km (Gering|Mäßig|Gut|Sehr gut)$/i.test(vis), vis);
      const scene = await page.evaluate(() => ({ cls: document.querySelector('#vis-tile .scene')?.getAttribute('class'), row: document.querySelector('.vis-line').getBoundingClientRect().height < 40 }));
      check('Sichtweite: Bild passt zum Ort (Berlin: Stadt), Höhen nur einmal abgefragt', scene.cls === 'scene scene-city' && scene.row && api.elevation >= 1, JSON.stringify([scene, api.elevation]));
      await page.locator('.tiles-today').screenshot({ path: path.join(OUT, '03c-kacheln-luft-pollen.png') });
      // Neustart: Regenzeile und Luftkacheln aus dem Speicher sofort, nicht erst nach dem Laden
      await page.reload({ waitUntil: 'commit' });
      await page.waitForSelector('.hero-temp');
      const inst = await page.evaluate(() => ({ rain: document.querySelector('#rain-soon')?.dataset.state, aqi: !!document.querySelector('#aqi-tile'), pollen: !!document.querySelector('#pollen-tile') }));
      check('Neustart: Regenantwort und Luftkacheln sofort da', inst.rain === 'dry' && inst.aqi && inst.pollen, JSON.stringify(inst));
    }
    // Datenspeicher: große Einträge früherer Versionen (localStorage) wandern einmalig nach IndexedDB
    {
      const ctx3 = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
      await routeApis(ctx3);
      await ctx3.addInitScript(() => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053 } }));
        localStorage.setItem('rr:v1:c:test:alt', JSON.stringify({ fetchedAt: 1, raw: { alt: true } }));
        localStorage.setItem('rr:v1:cacheIndex', JSON.stringify(['test:alt']));
        localStorage.setItem('rr:v1:favorites', '"kaputt"'); // beschädigter Eintrag: App startet trotzdem
      });
      const p3 = await ctx3.newPage();
      watch(p3, errors);
      await p3.goto(BASE);
      await p3.waitForSelector('.hero-temp');
      const probe = () => p3.evaluate(async () => {
        const { storage, storeFlush } = await import('./js/state.js');
        await storeFlush();
        return { moved: storage.read('c:test:alt', null)?.raw?.alt === true, orphan: !!storage.read('c:test:waise', null), lsBig: Object.keys(localStorage).filter((k) => /^rr:v1:(c:|cacheIndex|cacheAt|rain|climate|favcur)/.test(k)),
          small: !!localStorage.getItem('rr:v1:selection') };
      });
      const m1 = await probe();
      // verwaister Eintrag (ohne Verzeichnis, etwa aus einem zweiten Tab): beim nächsten Start entfernt
      await p3.evaluate(async () => { const { storage, storeFlush } = await import('./js/state.js'); storage.write('c:test:waise', { fetchedAt: 1 }); await storeFlush(); });
      await p3.reload();
      await p3.waitForSelector('.hero-temp');
      const m2 = await probe();
      check('Datenspeicher: alte Einträge nach IndexedDB übernommen, aus localStorage entfernt, Auswahl bleibt dort',
        m1.moved && m2.moved && !m1.lsBig.length && !m2.lsBig.length && m1.small, JSON.stringify({ m1, m2 }));
      check('Datenspeicher: verwaiste Einträge beim Start entfernt, beschädigte Favoriten stören den Start nicht', m2.orphan === false, JSON.stringify({ m1, m2 }));
      await ctx3.close();
    }
    // Regen in X Minuten an einem Ort mit Regen (Testdaten: Regenband bei 10,34° O)
    {
      const ctx2 = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
      await routeApis(ctx2);
      await ctx2.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 1, name: 'Testort', admin: '', country: '', cc: 'DE', lat: 52.52, lon: 10.34 } })));
      const p2 = await ctx2.newPage();
      watch(p2, errors);
      await p2.goto(BASE);
      const nc = await p2.waitForSelector('#rain-soon[data-state="rain"]', { timeout: 20000 }).then(() => p2.evaluate(() => {
        const el = document.querySelector('#rain-soon'), sub = el.querySelector('.nc-txt span');
        return { title: el.querySelector('strong')?.textContent, bars: el.querySelectorAll('.nc-bars i').length, first: el.parentElement.firstElementChild === el,
          oneLine: sub.scrollWidth <= sub.clientWidth && sub.getClientRects().length === 1,
          axis: [...el.querySelectorAll('.nc-axis span')].map((s) => s.textContent).join('|') };
      }), () => null);
      check('Regen in X Minuten: Zeile mit Balken oben in der 24-h-Kachel', nc && nc.first && /Regen|Schnee|Schauer/.test(nc.title) && nc.bars === 19, JSON.stringify(nc));
      check('Regen in X Minuten: Untertitel einzeilig', nc && nc.oneLine);
      check('Regen in X Minuten: Achse aus der Reichweite (js/config/thresholds.js)', nc && nc.axis === 'Jetzt|+30 min|+60 min|+90 min', nc && nc.axis);
      // „Jetzt“ mit dem Radar abgeglichen: Detail (Menge, Regenrisiko) passt zur Regenzeile
      await p2.click('.hourly li:first-child .hr-btn');
      const jd = await p2.evaluate(() => ({ title: document.querySelector('#rain-soon strong')?.textContent || '',
        first: document.querySelector('#rain-soon .nc-bars i')?.className, txt: document.querySelector('#hour-detail')?.textContent.replace(/\s+/g, ' ') }));
      const mm = parseFloat((jd.txt.match(/Menge\s*([\d,]+)/) || [])[1]?.replace(',', '.'));
      check('Jetzt-Detail mit Radar abgeglichen: nass -> Menge > 0', /^(dry|echo)/.test(jd.first) || mm > 0, JSON.stringify({ ...jd, mm }));
      check('Mit Maus (Computer): Aktualisieren-Knopf vorhanden', await p2.isVisible('#view-heute [data-action="refresh"]'));
      await p2.locator('.h24-card').screenshot({ path: path.join(OUT, '03d-regen-in-x-minuten.png') });
      await p2.reload({ waitUntil: 'commit' });
      await p2.waitForSelector('.hero-temp');
      check('Neustart: Regenzeile sofort da', !!(await p2.$('#rain-soon[data-state="rain"]')));
      await ctx2.close();
    }
    // Abdeckungskarte veraltet (z. B. Indonesien): Echos in der Nähe beweisen Radar, die Regenzeile kommt trotzdem;
    // ohne Echos bleibt es bei „keine Aussage“ (gespeichert: null statt einer trockenen Hochrechnung)
    {
      api.rvNoCoverage = true;
      const ctx2 = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
      await routeApis(ctx2);
      await ctx2.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 1, name: 'Testort', admin: '', country: '', cc: 'ID', lat: 52.52, lon: 10.34 } })));
      const p2 = await ctx2.newPage();
      watch(p2, errors);
      await p2.goto(BASE);
      const shown = await p2.waitForSelector('#rain-soon[data-state="rain"]', { timeout: 20000 }).then(() => true, () => false);
      check('Regen in X Minuten: Abdeckungskarte ohne Radar, aber Echos am Ort -> Zeile trotzdem da', shown);
      const dry = await p2.evaluate(async () => {
        const m = await import('./js/rain-soon.js');
        return m.rainSoon({ lat: 52.52, lon: 13.4 });
      });
      check('Regen in X Minuten: Abdeckungskarte ohne Radar und keine Echos -> keine Aussage', dry === null, JSON.stringify(dry)?.slice(0, 120));
      // am Ort selbst: kein Radar, dafür die Vorhersage
      await ctx2.addInitScript(() => { localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2, name: 'Ohne Radar', admin: '', country: '', cc: 'ID', lat: 52.52, lon: 13.4 } })); });
      await p2.reload();
      const none = await p2.waitForSelector('#rain-soon[data-state="none"]', { timeout: 20000 }).then((e) => e.evaluate((x) => ({ text: x.innerText.replace(/\s+/g, ' '), bars: x.querySelectorAll('.nc-bars, .nc-axis').length })), () => null);
      check('Regen in X Minuten: ohne Radar steht das da, mit der Vorhersage, ohne leere Balken', none && /^Kein Regenradar verfügbar Laut Vorhersage /.test(none.text) && none.bars === 0, JSON.stringify(none));
      await ctx2.close();
      api.rvNoCoverage = false;
    }
    // Satellitenbild nicht zu haben: die Wolken kommen wie früher aus dem Modell, so gekennzeichnet, ohne Satellit-Quelle
    {
      api.satFail = true;
      const ctx2 = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
      await routeApis(ctx2);
      await ctx2.addInitScript(() => {
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 1, name: 'Testort', admin: '', country: '', cc: 'DE', lat: 52.52, lon: 13.41 } }));
        localStorage.setItem('rr:v1:mapLayers', JSON.stringify({ rain: true, cloud: true }));
      });
      const p2 = await ctx2.newPage(), satErrors = [];
      watch(p2, satErrors);
      await p2.goto(BASE);
      await p2.click('.tabbar a[data-view="radar"]');
      await p2.waitForFunction(() => { const i = document.querySelector('.cloud-overlay'); return !!i && i.src.startsWith('blob:') && /Modell/.test(document.querySelector('.layer-note').textContent); }, null, { timeout: 25000 }).catch(() => {});
      const fb = await p2.evaluate(() => ({ note: document.querySelector('.layer-note').textContent, src: document.querySelector('.cloud-overlay')?.src.slice(0, 5) || '',
        attr: document.querySelector('.leaflet-control-attribution')?.textContent || '' }));
      check('Wolken: ohne Satellitenbild aus dem Modell, so gekennzeichnet', fb.note === 'Wolken: Modell' && fb.src === 'blob:' && !/EUMETSAT/.test(fb.attr)
        && /, Open-Meteo$/.test(fb.attr), JSON.stringify(fb));
      // auch das Modell nicht zu haben: „nicht verfügbar“ statt eines endlosen „lädt …“
      api.gridFail = true;
      await p2.evaluate(() => { const r = document.querySelector('.tl'); r.value = 0; r.dispatchEvent(new Event('input', { bubbles: true })); });
      await p2.reload();
      const none = await p2.waitForFunction(() => document.querySelector('.layer-note')?.textContent === 'Wolken: nicht verfügbar', null, { timeout: 25000 }).then(() => true, () => false);
      check('Wolken: weder Satellit noch Modell: „Wolken: nicht verfügbar“', none, await p2.$eval('.layer-note', (e) => e.textContent));
      api.gridFail = false;
      allErrors.push(...satErrors.filter((e) => !/503|Wolken|Radar/.test(e)).map((e) => 'Ohne Satellit: ' + e));
      await ctx2.close();
      api.satFail = false;
    }
    // Satellitenbild: „lädt …“, solange noch keine Wolken da sind; danach aus dem eigenen Speicher (Neustart ohne Abruf);
    // gegen Ende der Zeitleiste mit dem Modell überblendet
    {
      let release;
      api.satHold = new Promise((ok) => { release = ok; });
      const ctx2 = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
      await routeApis(ctx2);
      await ctx2.addInitScript(() => {
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 1, name: 'Testort', admin: '', country: '', cc: 'DE', lat: 52.52, lon: 13.41 } }));
        localStorage.setItem('rr:v1:mapLayers', JSON.stringify({ rain: true, cloud: true }));
      });
      const p2 = await ctx2.newPage(), satErrors = [];
      watch(p2, satErrors);
      const w0 = api.satWidths.length;
      await p2.goto(BASE + '#radar');
      const satBefore = api.sat;
      await p2.waitForFunction(() => document.querySelector('.layer-note')?.textContent === 'Wolken: lädt …', null, { timeout: 15000 }).catch(() => {});
      for (let i = 0; i < 40 && api.sat === satBefore; i++) await p2.waitForTimeout(250);
      const loadingNote = await p2.$eval('.layer-note', (e) => e.textContent);
      check('Wolken: „lädt …“, solange das Satellitenbild unterwegs ist', loadingNote === 'Wolken: lädt …' && api.sat > satBefore, loadingNote);
      api.satHold = null; release();
      const satNote = () => p2.waitForFunction(() => /^Wolken: Satellit \d\d:\d\d/.test(document.querySelector('.layer-note')?.textContent || ''), null, { timeout: 20000 }).then(() => true, () => false);
      const shown = await satNote();
      const ws = api.satWidths.slice(w0), big = Math.max(...ws), small = Math.min(...ws);
      const sharpShown = await p2.waitForFunction((b) => document.querySelector('.cloud-overlay')?.naturalWidth === b, big, { timeout: 10000 }).then(() => true, () => false);
      check('Wolken: erstes Bild zuerst grob, dann scharf', ws.length === 2 && small * 2 < big && sharpShown, JSON.stringify({ ws, sharpShown }));
      await p2.waitForTimeout(500); // Ablegen im eigenen Speicher
      const [sat0, caps0] = [api.sat, api.satCaps];
      await p2.reload();
      const again = await satNote();
      check('Wolken: nach dem Neustart sofort aus dem eigenen Speicher (kein neuer Abruf von Bild und Zeitangabe)', shown && again && api.sat === sat0 && api.satCaps === caps0,
        JSON.stringify({ shown, again, sat: api.sat - sat0, caps: api.satCaps - caps0 }));
      await p2.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 }).catch(() => {});
      await p2.evaluate(() => { const r = document.querySelector('.tl'); r.value = r.max; r.dispatchEvent(new Event('input', { bubbles: true })); });
      const mixed = await p2.waitForFunction(() => /^Wolken: Satellit \d\d:\d\d \+ Modell$/.test(document.querySelector('.layer-note')?.textContent || ''), null, { timeout: 20000 }).then(() => true, () => false);
      check('Wolken: am Ende der Zeitleiste (+90 min) mit dem Modell überblendet', mixed, await p2.$eval('.layer-note', (e) => e.textContent));
      allErrors.push(...satErrors.map((e) => 'Satellit gespeichert: ' + e));
      await ctx2.close();
    }
    await page.screenshot({ path: path.join(OUT, '03-heute-android-hell.png') });
    await page.screenshot({ path: path.join(OUT, '03b-heute-android-hell-voll.png'), fullPage: true });

    // Favorit hinzufügen
    await page.click('[data-action="toggle-fav"]');
    check('Favorit gespeichert', await page.evaluate(() => JSON.parse(localStorage.getItem('rr:v1:favorites')).length === 1));

    // Einheiten umstellen
    const tempC = await page.textContent('.hero-temp');
    await openSettings(page);
    await page.click('label:has(input[name="u-temp"][value="f"])');
    await page.click('label:has(input[name="u-wind"][value="mph"])');
    await page.screenshot({ path: path.join(OUT, '04-orte-einstellungen-android-hell.png') });
    await closeSettings(page);
    await page.click('.tabbar a[data-view="heute"]');
    const tempF = await page.textContent('.hero-temp');
    const c = parseInt(tempC.replace('−', '-')), f = parseInt(tempF.replace('−', '-'));
    check('°F-Umrechnung', Math.abs(f - (c * 9 / 5 + 32)) <= 1.5, `${tempC} -> ${tempF}`);
    check('mph angezeigt', (await page.textContent('#view-heute')).includes('mph'));
    // zurück auf metrisch
    await openSettings(page);
    await page.click('label:has(input[name="u-temp"][value="c"])');
    await page.click('label:has(input[name="u-wind"][value="kmh"])');

    // Modus: System / Hell / Dunkel
    const bodyBg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const themeState = () => page.evaluate(() => ({ t: document.documentElement.dataset.theme, bar: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.content).join(','), cs: getComputedStyle(document.documentElement).colorScheme }));
    check('Modus: „System“ vorausgewählt', await page.isChecked('input[name="theme"][value="auto"]'));
    check('System-Modus im hellen System: hell', (await bodyBg()) !== 'rgb(0, 0, 0)' && (await themeState()).t === 'light');
    await page.click('label:has(input[name="theme"][value="dark"])');
    await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(0, 0, 0)');
    const ts = await themeState();
    check('Dunkel gewählt: dunkler Hintergrund, Statusleiste und Bedienelemente dunkel', ts.t === 'dark' && ts.bar === '#000000,#000000' && ts.cs === 'dark', JSON.stringify(ts));
    await page.screenshot({ path: path.join(OUT, '04c-orte-dunkel-gewaehlt.png') });
    // data-theme muss schon vor den App-Modulen stehen (js/theme-boot.js), sonst blitzt es hell auf
    await page.reload({ waitUntil: 'commit' });
    await page.waitForSelector('body');
    const darkEarly = await page.evaluate(() => document.documentElement.dataset.theme === 'dark');
    await page.waitForSelector('#settings-btn');
    await openSettings(page);
    check('Dunkel bleibt nach Neuladen (vor dem ersten Zeichnen gesetzt) und ausgewählt', darkEarly && await page.isChecked('input[name="theme"][value="dark"]'));
    await page.click('label:has(input[name="theme"][value="auto"])');
    await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(0, 0, 0)');
    check('Zurück auf System: wieder hell', (await themeState()).t === 'light');

    // Einstellungen: Pollenauswahl (Unterseite, höchstens drei)
    {
      const st = () => page.evaluate(() => ({
        title: document.querySelector('.sheet-title').textContent, val: document.querySelector('[data-go="pollen"] .set-val')?.textContent,
        on: [...document.querySelectorAll('input[name="pollen"]:checked')].map((i) => i.value).join(),
        off: [...document.querySelectorAll('input[name="pollen"]:disabled')].map((i) => i.value).join(),
        saved: (JSON.parse(localStorage.getItem('rr:v1:settings')) || {}).pollen?.join(),
      }));
      let s0 = await st();
      check('Pollen: Auswahl steht in der Zeile', s0.title === 'Einstellungen' && s0.val === 'Gräser, Birke, Erle', JSON.stringify(s0));
      await page.click('[data-go="pollen"]');
      await page.waitForFunction(() => !document.querySelector('.sheet-still'));
      s0 = await st();
      check('Pollen: Unterseite, drei gewählt, Rest gesperrt', s0.title === 'Pollen' && s0.on === 'grass,birch,alder' && s0.off === 'mugwort,ragweed,olive', JSON.stringify(s0));
      await page.click('label:has(input[name="pollen"][value="alder"])');
      const s1 = await st();
      await page.click('label:has(input[name="pollen"][value="mugwort"])');
      s0 = await st();
      check('Pollen: abgewählt -> andere wieder wählbar; Beifuß gewählt und gespeichert, bleibt offen',
        s1.on === 'grass,birch' && !s1.off && s0.on === 'grass,birch,mugwort' && s0.saved === 'grass,birch,mugwort' && s0.title === 'Pollen', JSON.stringify([s1, s0]));
      check('Pollen: Fokus bleibt nach dem Wählen erhalten', await page.evaluate(() => document.activeElement?.value === 'mugwort'));
      await page.locator('.sheet').screenshot({ path: path.join(OUT, '04d-einstellungen-pollen.png') });
      await page.click('.sheet-back');
      await page.waitForFunction(() => document.querySelector('.sheet-title').textContent === 'Einstellungen' && !document.querySelector('.sheet-still'));
      const back = await st();
      check('Pollen: „Zurück“ führt zur ersten Seite, die Zeile zeigt die neue Auswahl und hat den Fokus', back.val === 'Gräser, Birke, Beifuß' && await page.evaluate(() => document.activeElement?.dataset.go === 'pollen'), JSON.stringify(back));
      {
        // Design per Tastatur wechseln: die Einstellungen werden neu gezeichnet, der Fokus bleibt auf der Wahl
        const was = await page.$eval('input[name="theme"]:checked', (i) => i.value);
        const other = was === 'dark' ? 'light' : 'dark';
        await page.focus(`input[name="theme"][value="${was}"]`);
        await page.keyboard.press(other === 'dark' ? 'ArrowRight' : 'ArrowLeft');
        const f = await page.evaluate(() => ({ name: document.activeElement?.name, value: document.activeElement?.value, checked: document.querySelector('input[name="theme"]:checked').value }));
        check('Design per Tastatur: Fokus bleibt auf der gewählten Option', f.name === 'theme' && f.value === f.checked && f.value !== was, JSON.stringify(f));
        await page.click(`label:has(input[name="theme"][value="${was}"])`);
      }
      await closeSettings(page);
      await page.click('.tabbar a[data-view="heute"]');
      await page.waitForSelector('#pollen-tile');
      const rows = await page.$$eval('#pollen-tile li span', (els) => els.map((e) => e.textContent).join());
      check('Pollen-Kachel zeigt die gewählten Arten', rows === 'Gräser,Birke,Beifuß', rows);
      // keine Art gewählt: Hinweis statt fehlender Kachel
      const pick = async () => { for (const v of ['grass', 'birch', 'mugwort']) await page.click(`label:has(input[name="pollen"][value="${v}"])`); };
      await openSettings(page, 'pollen');
      await pick();
      await closeSettings(page); // schließt auch von der Unterseite aus ganz
      await page.click('.tabbar a[data-view="heute"]');
      const none = await page.$eval('#pollen-tile', (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => 'fehlt');
      check('Pollen-Kachel ohne gewählte Art: Hinweis', /Keine Art gewählt.*Einstellungen/.test(none), none);
      await openSettings(page, 'pollen');
      await pick();
      await page.click('label:has(input[name="pollen"][value="mugwort"])');
      await page.click('label:has(input[name="pollen"][value="alder"])');
      await closeSettings(page);
      {
        await openSettings(page);
        const contact = await page.evaluate(() => { const box = [...document.querySelectorAll('.sheet .group-title')].find((e) => e.textContent === 'Kontakt')?.nextElementSibling; const links = (e) => [...e.querySelectorAll('a')].map((a) => a.getAttribute('href')).join();
          return { text: box?.innerText.trim(), links: box && links(box), foot: document.querySelector('.sheet .set-foot').innerText, footLinks: links(document.querySelector('.sheet .set-foot')) }; });
        check('Einstellungen: Kontakt mit E-Mail, darunter Quelltext und Lizenz', contact.text === 'Verantwortlich: Jakob Gemassmer, gem-apps@proton.me' && /\nOpen-Source-Projekt auf GitHub, Lizenz: AGPL-3\.0$/.test(contact.foot)
          && contact.links === 'mailto:gem-apps@proton.me' && contact.footLinks === 'https://github.com/jakobgemassmer/rainbow-radar', JSON.stringify(contact));
        await closeSettings(page);
        // Was die Kacheln zeigen: ein Balken je Zeitraum, alle in der Leiste, Titel ganz lesbar
        await openSettings(page, 'kacheln');
        const ti = await page.evaluate(() => {
          const box = (e) => e.getBoundingClientRect(), t = document.querySelector('.sheet-title');
          const rows = [...document.querySelectorAll('.ti-row')], out = [...document.querySelectorAll('.ti-track i')].filter((i) => { const b = box(i), p = box(i.parentElement); return b.left < p.left - 5 || b.right > p.right + 5 || b.top < p.top || b.bottom > p.bottom; });
          const now = box(document.querySelector('.ti-axis b')), line = box(rows[0].querySelector('.ti-track')), at = new Date();
          return { rows: rows.length, two: document.querySelectorAll('.ti-two').length, eve: document.querySelectorAll('.ti-track .ti-eve').length, out: out.length, title: t.textContent, cut: t.scrollWidth > t.clientWidth,
            wide: document.querySelector('.ti-fig').scrollWidth > document.querySelector('.ti').clientWidth, wind: rows.find((r) => /^Wind/.test(r.textContent)).querySelector('span').textContent,
            off: Math.round((now.left + now.right) / 2 - line.left - line.width * (at.getHours() + at.getMinutes() / 60) / 48) };
        });
        check('Einstellungen: „Was die Kacheln zeigen“ mit Balken je Kachel, „Jetzt“ bei der Uhrzeit', ti.rows === 14 && ti.two === 6 && ti.eve === 3 && !ti.out && !ti.cut && !ti.wide && Math.abs(ti.off) <= 2 && ti.title === 'Kacheln' && ti.wind === 'Wind: jetzt, Rückseite heute von 0 bis 24 Uhr', JSON.stringify(ti));
        // Schmaler Bildschirm: Das Bild schrumpft als Ganzes, nichts bricht um oder läuft in die Balken
        const size = page.viewportSize(), shape = () => page.evaluate(() => { const f = document.querySelector('.ti-fig'), w = f.offsetWidth; return { ratio: f.offsetHeight / w, w, hit: [...document.querySelectorAll('.ti-row')].some((r) => { const g = document.createRange(); g.selectNode(r.querySelector('.ti-name').firstChild); return g.getBoundingClientRect().right > r.querySelector('.ti-track').getBoundingClientRect().left; }) }; });
        const shapes = [];
        for (const width of [390, 360, 320]) { await page.setViewportSize({ width, height: size.height }); await page.waitForTimeout(150); shapes.push(await shape()); }
        await page.setViewportSize(size);
        check('„Was die Kacheln zeigen“: auf kleinen Bildschirmen schrumpft das Bild, statt umzubrechen', shapes.every((x) => !x.hit && Math.abs(x.ratio - shapes[0].ratio) < 0.03) && shapes[2].w < shapes[0].w, JSON.stringify(shapes));
        await closeSettings(page);
        // Methodik › Radar: zwei Ebenen tief, Zurück-Geste des Browsers und Escape gehen je eine Seite zurück
        await openSettings(page, 'methodik', 'm-radar');
        const title = () => page.evaluate(() => (document.querySelector('.sheet.show') ? document.querySelector('.sheet-title').textContent : '–'));
        const t0 = await title(), body = await page.textContent('.sheet-body');
        await page.goBack(); await page.waitForTimeout(450);
        const t1 = await title();
        await page.keyboard.press('Escape'); await page.waitForTimeout(450);
        const t2 = await title();
        await page.keyboard.press('Escape'); await page.waitForTimeout(450);
        const t3 = await title();
        check('Einstellungen: Unterseiten, Zurück und Escape gehen Seite für Seite zurück', [t0, t1, t2, t3].join() === 'Radar,Methodik,Einstellungen,–' && page.url().endsWith('#orte'), [t0, t1, t2, t3, page.url()].join());
        await openSettings(page, 'methodik');
        const topics = await page.$$eval('.sheet .set-row .row-title', (e) => e.map((x) => x.textContent).join());
        check('Methodik: Themen, erst was überall gilt, dann je Ansicht', topics === 'Allgemeine Regeln,Heute,Vorschau,Radar,Klima,Warnungen', topics);
        await page.click('.sheet [data-go="m-vorschau"]');
        await page.waitForFunction(() => !document.querySelector('.sheet-still'));
        const look = await page.evaluate(() => { const p = [...document.querySelectorAll('.sheet .set-text p')].map((e) => { const c = getComputedStyle(e); return [c.fontWeight, c.color, c.fontSize].join(); }); return { same: new Set(p).size === 1, weight: p[0].split(',')[0], first: document.querySelector('.sheet .set-text h4').textContent }; });
        check('Methodik: Erklärtext oben sieht aus wie die übrigen; „Heute und morgen“ steht zuerst', look.same && look.weight === '400' && look.first === 'Heute und morgen' && /Deutschland und Umgebung/.test(body), JSON.stringify(look));
        await closeSettings(page);
      }
      // Orte beginnt immer oben, auch nach Herunterscrollen und Umweg über Heute
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await page.click('.tabbar a[data-view="heute"]');
      await page.click('.loc-name');
      await page.waitForSelector('.fav-menu');
      await page.click('.fav-menu [data-more="search"]');
      await page.waitForSelector('#view-orte:not([hidden])');
      const y1 = await page.evaluate(() => scrollY);
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await page.click('.tabbar a[data-view="radar"]');
      await page.click('.tabbar a[data-view="orte"]');
      const y2 = await page.evaluate(() => scrollY);
      check('Orte: immer oben', y1 === 0 && y2 === 0, `${y1}, ${y2}`);
    }

    // Weitere Orte in anderen Zeitzonen. Tokio und Los Angeles gelten als übersprungen: ihr Vorladen hängt bei der
    // Luft, bis der nächste Ort gewählt ist – so kommt es nie mit dem Ort noch gewählt beim Klima an
    const topY = [];
    let sydneyPicked = 0;
    api.airHold = true;
    for (const [q, name, tz] of [['Tok', 'Tokio', 'Asia/Tokyo'], ['Los', 'Los Angeles', 'America/Los_Angeles'], ['Syd', 'Sydney', 'Australia/Sydney']]) {
      // Heute und Vorschau unten verlassen: beim neuen Ort beginnen sie wieder oben
      await page.click('.tabbar a[data-view="vorschau"]');
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await page.click('.tabbar a[data-view="heute"]');
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await page.click('.tabbar a[data-view="orte"]');
      await page.fill('#q', q);
      await page.waitForSelector(`#search-results .row-main:has-text("${name}")`);
      const pickedAt = Date.now();
      await page.click(`#search-results .row-main:has-text("${name}")`);
      await page.waitForFunction((n) => document.querySelector('#today-title')?.textContent === n && document.querySelector('.hero-temp'), name);
      if (name === 'Sydney') sydneyPicked = pickedAt;
      if (name === 'Sydney') { api.airHold = false; releaseAir(); } // bleibt gewählt: Klima nach PRELOAD_MS.climateDwell
      else releaseAir(await page.evaluate(() => JSON.parse(localStorage.getItem('rr:v1:selection')).place.lat));
      // vor und nach dem Ablesen: springt dazwischen die Stunde um, gilt beides
      const hourAt = () => new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit' }).format(new Date(Date.now() + 3600e3)).replace(/\D/g, '');
      const expA = hourAt();
      const firstHour = await page.textContent('.hourly .hr:nth-child(2) .hr-t');
      const expH = hourAt();
      check(`Stundenleiste ${name} in Ortszeit`, firstHour.startsWith(expA) || firstHour.startsWith(expH), `${firstHour} vs ${expA}/${expH}`);
      topY.push(await page.evaluate(() => scrollY));
      await page.click('.tabbar a[data-view="vorschau"]');
      topY.push(await page.evaluate(() => scrollY));
      await page.click('.tabbar a[data-view="heute"]');
    }
    check('Anderer Ort: Heute und Vorschau beginnen oben', topY.every((y) => y === 0), topY.join());
    await page.screenshot({ path: path.join(OUT, '05-heute-sydney-android-hell.png') });

    // Neustart: letzter Ort (Sydney) bleibt. Ab hier mit gestellter Uhr (sie läuft normal weiter), siehe nextMinute
    let open = 0; // Anfragen der Seite, die noch laufen
    page.on('request', () => { open++; });
    for (const e of ['requestfinished', 'requestfailed']) page.on(e, () => { open--; });
    await page.clock.install({ time: Date.now() });
    await page.reload();
    await page.waitForSelector('.hero-temp');
    check('Neustart am zuletzt gewählten Ort', (await page.textContent('#today-title')) === 'Sydney');

    // Vorladen im Hintergrund: beim Start alle Reiter für den Favoriten (Berlin), ohne ihn zu öffnen
    const stored = (k) => page.evaluate(async (k) => {
      const key = `${(+k.lat).toFixed(3)},${(+k.lon).toFixed(3)}`;
      const { storage } = await import('./js/state.js');
      const get = (n) => storage.read(n, null);
      return { fc: !!get('c:fc:' + key), sp: !!get('c:sp:' + key), aq: !!get('c:aq:' + key),
        rain: key in (get('rain') || {}), klima: !!get('climate')?.[key]?.year };
    }, k);
    const berlin = await page.evaluate(() => JSON.parse(localStorage.getItem('rr:v1:favorites'))[0]);
    const sydney = await page.evaluate(() => JSON.parse(localStorage.getItem('rr:v1:selection')).place);
    const done = async () => Object.values(await stored(berlin)).every(Boolean) && (await stored(sydney)).klima;
    // Das Klima des Favoriten braucht das Kontingent der Minute auf (QUOTA.minute): das des gewählten Orts kommt in der nächsten.
    // Wartet die App nur noch darauf (keine Anfrage unterwegs, climateDwell vorbei), die Uhr eine Minute vorstellen, statt je
    // nach Startsekunde bis zu 60 s zu warten
    const { QUOTA } = await import('../js/config/tuning.js');
    const quotaFull = () => page.evaluate((max) => (JSON.parse(localStorage.getItem('rr:v1:quota') || '{}')[Math.floor(Date.now() / 60e3)] ?? 0) >= max, QUOTA.minute * QUOTA.brake);
    let quiet = 0;
    const nextMinute = async () => {
      quiet = open <= 0 && Date.now() - sydneyPicked > 4000 && await quotaFull() ? quiet + 1 : 0;
      if (quiet < 4) return; // eine Sekunde lang ruhig
      quiet = 0;
      await page.clock.fastForward(60e3);
    };
    for (let i = 0; i < 300 && !(await done()); i++) { await nextMinute(); await page.waitForTimeout(250); }
    const pre = await stored(berlin);
    check('Vorladen: Favorit mit Vorhersage, Modellvergleich, Luft, Radar und Klima', Object.values(pre).every(Boolean), JSON.stringify(pre));
    // Klima (rund 900 Abrufe je Ort): oberste zwei Favoriten und der gewählte Ort, nicht übersprungene Orte
    check('Vorladen: gewählter Ort (Sydney, gesucht) mit Klima, ohne die Klima-Ansicht zu öffnen', (await stored(sydney)).klima);
    {
      const first = api.climateLog.find((c) => Math.abs(c.lat - sydney.lat) < 0.01);
      check('Vorladen: Klima des gewählten Orts erst nach 3 s (PRELOAD_MS.climateDwell)', first && first.t - sydneyPicked >= 3000, first ? `${first.t - sydneyPicked} ms` : 'kein Abruf');
    }
    const skipped = await page.evaluate(async () => Object.keys((await import('./js/state.js')).storage.read('climate', {})).length);
    check('Vorladen: kein Klima für übersprungene Orte (Tokio, Los Angeles)', skipped === 2, String(skipped));

    // Favoriten: Liste, Wechsel, Entfernen (Stundenleiste vorher weitergeschoben)
    await page.$eval('.hourly', (e) => { e.scrollLeft = 480; });
    await page.waitForTimeout(300);
    const stripBefore = await page.$eval('.hourly', (e) => e.scrollLeft);
    await page.click('.tabbar a[data-view="orte"]');
    await page.waitForSelector('#fav-list .row-main');
    check('Favorit Berlin in Liste', (await page.textContent('#fav-list')).includes('Berlin'));
    await page.waitForSelector('#fav-list .row-temp');
    check('Favorit zeigt aktuelle Temperatur', (await page.textContent('#fav-list .row-temp')).includes('°'));
    await page.click('#fav-list .row-main');
    await page.waitForFunction(() => document.querySelector('#today-title')?.textContent === 'Berlin');
    // Heute: Ortszeit neben dem Untertitel; Orte: Symbol und Temperatur wie im Hero
    await page.waitForSelector('.hero-temp');
    // der vorgeladene Ort erscheint ohne Ladeansicht: die Stundenleiste beginnt trotzdem bei „Jetzt“
    await page.waitForTimeout(300);
    const stripAfter = await page.$eval('.hourly', (e) => e.scrollLeft);
    check('Anderer Ort: Stundenleiste beginnt bei „Jetzt“', stripBefore > 300 && stripAfter === 0, `${stripBefore} -> ${stripAfter}`);
    const hero = await page.evaluate(() => ({ sub: document.querySelector('.loc-sub').textContent, cond: document.querySelector('.hero-cond').textContent.trim(), temp: document.querySelector('.hero-temp').textContent.trim() }));
    check('Heute: Ortszeit neben dem Untertitel', /· \d{1,2}:\d{2}$/.test(hero.sub), hero.sub);
    await page.click('.tabbar a[data-view="orte"]');
    const fav = await page.evaluate(() => { const r = document.querySelector('#fav-list .row-main'); return { cond: r.querySelector('.row-wx svg')?.getAttribute('aria-label'), temp: r.querySelector('.row-temp')?.textContent.trim(), sub: r.querySelector('.row-sub').textContent }; });
    check('Orte: Favorit zeigt Symbol und Temperatur wie der Hero', fav.cond === hero.cond && fav.temp === hero.temp, `${JSON.stringify(fav)} / ${JSON.stringify(hero)}`);
    // gleiche Ortszeit; springt zwischen beiden Ansichten die Minute um, ist eine Minute Abstand erlaubt
    const mins = (t) => { const m = /(\d{1,2}):(\d{2})$/.exec(t); return m ? +m[1] * 60 + +m[2] : NaN; };
    const dMin = (mins(fav.sub) - mins(hero.sub) + 1440) % 1440;
    check('Orte und Heute: gleiche Ortszeit', dMin === 0 || dMin === 1, `${fav.sub} / ${hero.sub}`);
    // vorgeladenes Klima: sofort da, ohne neue Abfrage
    const climCalls = api.climate;
    await page.click('.tabbar a[data-view="klima"]');
    check('Vorladen: Klima des Favoriten sofort da', !!(await page.$('.clim-table tbody tr')));
    await page.waitForTimeout(300);
    check('Vorladen: Klima ohne neue Archiv-Abfrage', api.climate === climCalls, String(api.climate - climCalls));
    await page.click('.tabbar a[data-view="orte"]');
    await page.click('#edit-btn');
    await page.screenshot({ path: path.join(OUT, '06-favoriten-bearbeiten.png') });
    await page.click('#fav-list [data-action="remove"]');
    check('Favorit entfernt', await page.evaluate(() => JSON.parse(localStorage.getItem('rr:v1:favorites')).length === 0));

    // Ratenlimit mit vorhandenem Cache
    api.fail = '429';
    await page.click('.tabbar a[data-view="heute"]');
    check('Nur Touch: kein Aktualisieren-Knopf (Nach-unten-Ziehen)', (await page.$('#view-heute [data-action="refresh"]')) == null);
    await pullToRefresh(page);
    await page.waitForSelector('.badge-offline');
    const rlMsg = await page.textContent('.status-msg');
    check('Ratenlimit: gespeicherte Daten + Hinweis mit Minutenlimit', rlMsg.includes('Zu viele Anfragen') && rlMsg.includes('Minutenlimit'), rlMsg);
    await page.screenshot({ path: path.join(OUT, '07-ratenlimit.png') });
    api.fail = null;

    // Ratenlimit ohne Cache
    await page.evaluate(async () => {
      const { storage, storeFlush } = await import('./js/state.js');
      for (const k of storage.read('cacheIndex', [])) if (k.startsWith('fc:')) storage.write('c:' + k, undefined);
      await storeFlush();
    });
    api.fail = '429';
    await page.reload();
    await page.waitForSelector('.error-card');
    check('Ratenlimit ohne Cache: Fehlerkarte', (await page.textContent('.error-card')).includes('Zu viele Anfragen'));
    api.fail = null;
    await page.click('.error-card [data-action="refresh"]');
    await page.waitForSelector('.hero-temp');

    // 429 wurde oben absichtlich simuliert – der Browser protokolliert das selbst
    allErrors.push(...errors.filter((e) => !/status of 429/.test(e)).map((e) => 'Android hell: ' + e));
    await ctx.close();
  }

  // ---------- 1b. Suche: Enter direkt nach dem Tippen wählt einen Treffer zur aktuellen Eingabe ----------
  // „Ber“ → Treffer Berlin, dann „n“ + Enter: gewählt wird Bern – sofort (Entprellung läuft noch) und wenn die
  // Anfrage für „Bern“ schon unterwegs ist (dann ohne zweite Anfrage)
  for (const [label, waitMs] of [['sofort', 0], ['Anfrage unterwegs', 350]]) {
    if (!turn('1b: ' + label, 5)) continue;
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    const BERN = { id: 2661552, name: 'Bern', latitude: 46.94809, longitude: 7.44744, country: 'Schweiz', country_code: 'CH', admin1: 'Bern', timezone: 'Europe/Zurich' };
    const asked = [];
    await ctx.route('https://geocoding-api.open-meteo.com/**', async (route) => {
      const name = new URL(route.request().url()).searchParams.get('name');
      asked.push(name);
      await new Promise((r) => setTimeout(r, name === 'Bern' ? 400 : 50)); // langsame Antwort für „Bern“
      const body = name === 'Bern' ? { results: [BERN] } : mock.geocode(name);
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }).catch(() => {});
    });
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.click('[data-start="search"]');
    await page.waitForSelector('#q');
    await page.fill('#q', 'Ber');
    await page.waitForSelector('#search-results .row-main:has-text("Berlin")');
    await page.press('#q', 'n');
    if (waitMs) await page.waitForTimeout(waitMs);
    await page.press('#q', 'Enter');
    await page.waitForSelector('.hero-temp');
    const title = await page.textContent('#today-title');
    check(`Suche, Enter (${label}): Treffer zur Eingabe „Bern“ gewählt`, title === 'Bern', title);
    if (waitMs) check('Suche, Enter: laufende Anfrage abgewartet, keine zweite', asked.filter((n) => n === 'Bern').length === 1, asked.join(', '));
    allErrors.push(...errors.map((e) => `Suche Enter (${label}): ` + e));
    await ctx.close();
  }

  // ---------- 2. iPhone 390×844, dunkel ----------
  if (turn('2', 5)) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'dark', locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('rr:v1:selection')) {
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 1850147, name: 'Tokio', admin: 'Tokio', country: 'Japan', cc: 'JP', lat: 35.6895, lon: 139.69171, tz: 'Asia/Tokyo' } }));
        localStorage.setItem('rr:v1:favorites', JSON.stringify([{ id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053 }, { id: 1850147, name: 'Tokio', admin: 'Tokio', country: 'Japan', cc: 'JP', lat: 35.6895, lon: 139.69171 }]));
      }
    });
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('.hero-temp');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check('Dark Mode aktiv (schwarzer Hintergrund)', bg === 'rgb(0, 0, 0)', bg);
    await page.screenshot({ path: path.join(OUT, '10-heute-iphone-dunkel.png') });
    await page.screenshot({ path: path.join(OUT, '10b-heute-iphone-dunkel-voll.png'), fullPage: true });
    await page.click('.tabbar a[data-view="orte"]');
    await page.waitForSelector('#fav-list .row-temp');
    await page.screenshot({ path: path.join(OUT, '11-orte-iphone-dunkel.png'), fullPage: true });
    // Modus im dunklen System: Hell erzwingen, dann folgt „System“ dem Gerät live
    await openSettings(page);
    await page.click('label:has(input[name="theme"][value="light"])');
    await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(0, 0, 0)');
    check('Hell im dunklen System erzwungen', await page.evaluate(() => document.documentElement.dataset.theme === 'light'));
    await page.click('label:has(input[name="theme"][value="auto"])');
    await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(0, 0, 0)');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    check('System-Modus folgt Wechsel am Gerät ohne Neuladen', true);
    await closeSettings(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    // Stunde aufgeklappt, dann zu einem schon geladenen Ort wechseln (Tokio): Heute ohne aufgeklappte Stunde
    await page.click('[data-action="pick-fav"] >> nth=0');
    await page.waitForFunction(() => document.querySelector('#today-title')?.textContent === 'Berlin');
    await page.waitForSelector('#view-heute .hr-btn');
    await page.click('.hr-btn >> nth=3');
    await page.waitForSelector('#hour-detail:not([hidden])');
    await page.click('.tabbar a[data-view="orte"]');
    await page.click('[data-action="pick-fav"] >> nth=1');
    await page.waitForFunction(() => document.querySelector('#today-title')?.textContent === 'Tokio');
    await page.waitForSelector('#view-heute .hr-btn');
    await page.waitForTimeout(300);
    check('Ortswechsel: keine Stunde aufgeklappt', await page.evaluate(() => document.querySelector('#hour-detail')?.hidden !== false && !document.querySelector('.hr-btn[aria-expanded="true"]')));
    allErrors.push(...errors.map((e) => 'iPhone dunkel: ' + e));
    await ctx.close();
  }

  // ---------- 3. GPS: erlaubt + verweigert ----------
  if (turn('3', 10)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE',
      permissions: ['geolocation'], geolocation: { latitude: 52.39041, longitude: 13.06038 } }); // gespeichert und verschickt auf rund 100 m gerundet
    await routeApis(ctx);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    const exact = []; page.on('request', (r) => { if (/52\.3904|13\.0604/.test(r.url())) exact.push(r.url()); });
    await page.goto(BASE);
    await page.waitForFunction(() => /RainViewer|Wetterdienst/.test(document.querySelector('.leaflet-control-attribution')?.textContent), null, { timeout: 10000 }).catch(() => {});
    await splashGone(page);
    const credit = await page.evaluate(() => { const c = document.querySelector('.leaflet-control-attribution'), r = c.querySelector('a').getBoundingClientRect(); return { text: c.textContent, links: c.querySelectorAll('a').length, hit: !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('a') }; });
    await page.screenshot({ path: path.join(OUT, '30-erster-start.png') });
    await page.click('.map-info');
    const lic = await page.waitForSelector('.sheet.show .ri-src', { timeout: 3000 }).then((e) => e.textContent(), () => '');
    await page.waitForTimeout(400);
    await page.click('.sheet-close');
    await page.waitForFunction(() => !document.querySelector('.sheet.show'), null, { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);
    check('Erster Start: Quellen auf der Karte mit Link, Infoknopf nennt die Lizenzen – wie im Radar', /^© OpenStreetMap, /.test(credit.text) && credit.links >= 2 && credit.hit && /OpenStreetMap/.test(lic), JSON.stringify({ ...credit, lic: lic.slice(0, 80) }));
    await page.click('[data-start="gps"]');
    await page.waitForFunction(() => location.hash === '#heute' && document.querySelector('#today-title')?.textContent === 'Potsdam');
    check('Erster Start: Standort führt nach „Heute“, das Blatt ist weg', await page.evaluate(() => !document.querySelector('.start') && !/start-mode|map-mode/.test(document.documentElement.className)));
    await page.screenshot({ path: path.join(OUT, '20-gps.png') });
    // Neustart mit GPS-Zittern (~160 m, andere 3. Nachkommastelle): derselbe Ort, nichts für die neue Position laden
    const jitterReqs = [];
    page.on('request', (r) => { if (/open-meteo\.com/.test(r.url()) && new URL(r.url()).searchParams.get('latitude')?.startsWith('52.391')) jitterReqs.push(r.url()); });
    await ctx.setGeolocation({ latitude: 52.3912, longitude: 13.0612 });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#today-title')?.textContent === 'Potsdam');
    await page.waitForTimeout(2500);
    const selJ = await page.evaluate(() => JSON.parse(localStorage.getItem('rr:v1:selection')));
    check('Standort verlässt das Gerät nur gerundet (rund 100 m)', selJ.place.lon === 13.06 && !exact.length, exact.join(' '));
    check('GPS-Zittern (~160 m): Ort und Koordinaten bleiben, keine Abrufe für die neue Position',
      selJ.type === 'gps' && selJ.place.lat === 52.39 && selJ.place.name === 'Potsdam' && jitterReqs.length === 0, `${selJ.place.lat} · ${jitterReqs.length} Abrufe`);
    // Neustart: GPS wird neu bestimmt (neue Position)
    await ctx.setGeolocation({ latitude: 52.52, longitude: 13.40 });
    await page.reload();
    await page.waitForFunction(() => {
      const s = JSON.parse(localStorage.getItem('rr:v1:selection'));
      return s.type === 'gps' && Math.abs(s.place.lat - 52.52) < 0.001;
    }, null, { timeout: 8000 });
    allErrors.push(...errors.map((e) => 'GPS: ' + e));
    await ctx.close();

    const ctx2 = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE' });
    await routeApis(ctx2);
    await ctx2.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (ok, err) => setTimeout(() => err({ code: 1, message: 'denied' }), 50);
    });
    const p2 = await ctx2.newPage();
    const e2 = []; watch(p2, e2);
    await p2.goto(BASE);
    await p2.click('[data-start="gps"]');
    await p2.waitForSelector('.start-note:not([hidden])');
    check('Erster Start: Standort verweigert – Erklärung im Blatt statt darüber, das Blatt bleibt', /darf deinen Standort nicht abfragen/.test(await p2.textContent('.start-note')) && !(await p2.$('.toast.show')) && await p2.isVisible('.start-sheet'));
    await p2.click('[data-start="search"]');
    await p2.click('#gps-group .row');
    await p2.waitForSelector('#gps-msg:not([hidden])');
    check('GPS verweigert: verständliche Meldung', (await p2.textContent('#gps-msg')).includes('darf deinen Standort nicht abfragen'));
    await p2.screenshot({ path: path.join(OUT, '21-gps-verweigert.png') });
    allErrors.push(...e2.map((e) => 'GPS verweigert: ' + e));
    await ctx2.close();

    // Browser antwortet nie (Firefox: Berechtigungsabfrage weggeklickt): nach der Frist Meldung, neuer Versuch möglich
    const ctx3 = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE' });
    await routeApis(ctx3);
    await ctx3.addInitScript(() => {
      window.__geoCalls = 0;
      navigator.geolocation.getCurrentPosition = () => { window.__geoCalls++; };
    });
    const p3 = await ctx3.newPage();
    const e3 = []; watch(p3, e3);
    await p3.clock.install();
    await p3.goto(BASE);
    await p3.click('[data-start="search"]');
    await p3.click('#gps-group .row');
    // zwei Schritte: der zweite Versuch (GPS genau) startet erst, nachdem der erste aufgegeben hat
    // (js/config/timing.js GEO_MS: quick + answer, dann precise + answer; je eine Sekunde Luft)
    const GEO_WAIT = { quick: 8000 + 30000 + 1000, precise: 20000 + 30000 + 1000 };
    await p3.clock.fastForward(GEO_WAIT.quick); await p3.waitForTimeout(200);
    await p3.clock.fastForward(GEO_WAIT.precise); await p3.waitForTimeout(200);
    await p3.waitForSelector('#gps-msg:not([hidden])', { timeout: 5000 }).catch(() => {});
    const silentMsg = await p3.textContent('#gps-msg');
    await p3.click('#gps-group .row');
    const calls = await p3.evaluate(() => window.__geoCalls);
    check('GPS ohne Antwort des Browsers: nach der Frist Meldung, erneuter Versuch möglich', silentMsg.includes('zu lange') && calls === 3, `${silentMsg} | Aufrufe: ${calls}`);
    allErrors.push(...e3.map((e) => 'GPS stumm: ' + e));
    await ctx3.close();
  }

  // ---------- 4. Offline (Service Worker + Cache) ----------
  if (turn('4', 13)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE' });
    await routeApis(ctx);
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('rr:v1:selection'))
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053 } }));
    });
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('.hero-temp');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // jetzt vom SW kontrolliert
    await page.waitForSelector('.hero-temp');
    check('Service Worker kontrolliert Seite', await page.evaluate(() => !!navigator.serviceWorker.controller));
    const before = { app: hits[PREFIX + 'js/app.js'] || 0, html: hits[PREFIX] || 0 };
    await page.reload();
    await page.waitForSelector('.hero-temp');
    await page.waitForTimeout(300); // Versions-Abfrage
    check('Start aus dem Speicher: keine Rückfrage für App-Dateien, nur die Versions-Abfrage',
      (hits[PREFIX + 'js/app.js'] || 0) === before.app && (hits[PREFIX] || 0) === before.html && hits[PREFIX + 'js/config/sources.js'] > 0,
      JSON.stringify({ before, app: hits[PREFIX + 'js/app.js'], html: hits[PREFIX] }));
    // Cache als veraltet markieren, dann offline
    await page.evaluate(async () => {
      const { storage, storeFlush, placeKey } = await import('./js/state.js');
      for (const k of storage.read('cacheIndex', [])) if (k.startsWith('fc:')) {
        const v = storage.read('c:' + k, null); if (v) { v.fetchedAt -= 90 * 60 * 1000; storage.write('c:' + k, v); }
      }
      // der gewählte Ort ist Favorit, die gespeicherten Kurzwerte der Favoritenliste sagen etwas anderes
      const { place } = storage.read('selection', {}), key = placeKey(place);
      storage.write('favorites', [place]);
      storage.write('favcur', { ids: key, at: Date.now(), map: { [key]: { temp: 44, code: 95, isDay: true, cloud: 100 } } });
      await storeFlush();
    });
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForSelector('.hero-temp');
    await page.waitForSelector('.badge-offline');
    check('Offline: App-Shell + letzte Daten mit "Stand"', (await page.textContent('.status-line')).includes('Stand'));
    await page.screenshot({ path: path.join(OUT, '30-offline.png') });
    {
      const hero = await page.evaluate(() => ({ cond: document.querySelector('.hero-cond').textContent.trim(), temp: document.querySelector('.hero-temp').textContent.trim() }));
      await page.click('.tabbar a[data-view="orte"]');
      await page.waitForSelector('#fav-list .row-temp');
      const fav = await page.evaluate(() => ({ cond: document.querySelector('#fav-list .wx-row').getAttribute('aria-label'), temp: document.querySelector('#fav-list .row-temp').textContent.trim() }));
      check('Offline mit alter Vorhersage: Favorit zeigt Symbol und Temperatur wie der Hero', fav.cond === hero.cond && fav.temp === hero.temp, `${JSON.stringify(fav)} / ${JSON.stringify(hero)}`);
      await page.click('.tabbar a[data-view="heute"]');
      await page.waitForSelector('.hero-temp');
    }
    await ctx.setOffline(false);
    allErrors.push(...errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|net::/.test(e)).map((e) => 'Offline: ' + e));
    {
      // Neue Version veröffentlicht: Start noch aus dem Speicher, dann erkennt die App die neue Version, lädt sie im
      // Hintergrund und – solange nichts angetippt wurde – startet einmal neu mit der neuen Version
      serverVersion = '9.9.9-test';
      let starts = 0; // dieser Neustart und der, den die App auslöst
      page.on('domcontentloaded', () => { starts++; });
      await page.reload();
      await page.waitForSelector('.hero-temp');
      let st = null;
      for (let t = 0; t < 60 && !(st && st.ctrl.includes('9.9.9-test') && starts > 1); t++) {
        await page.waitForTimeout(250);
        st = await page.evaluate(async () => ({
          ctrl: navigator.serviceWorker.controller?.scriptURL || '',
          caches: (await caches.keys()).filter((k) => k.startsWith('rr-shell-')),
          version: (await import('./js/config/sources.js')).APP_VERSION,
        })).catch(() => null); // Seite lädt gerade neu
      }
      await page.waitForTimeout(500); // ein weiterer Neustart wäre einer zu viel
      await page.waitForSelector('.hero-temp');
      check('Neue Version: erkannt, im Hintergrund geladen, einmal neu gestartet, alter Speicher gelöscht',
        st && starts === 2 && st.ctrl.includes('v=9.9.9-test') && st.version === '9.9.9-test' && st.caches.join() === 'rr-shell-v9.9.9-test', JSON.stringify({ starts, ...st }));
      // Dieselbe Versionsnummer mit neuem Inhalt: Der Browser bemerkt die geänderte sw.js, die App startet neu
      rebuilt = true;
      const t0 = Date.now();
      await page.reload();
      const fresh = await page.waitForFunction(() => self.neuGebaut && document.querySelector('.hero-temp'), null, { timeout: 15000 }).then(() => true, () => false);
      check('Dieselbe Version neu ausgeliefert: kommt beim nächsten Öffnen von allein an', fresh, `${Date.now() - t0} ms`);
      rebuilt = false;
      // Der Browser findet die geänderte sw.js selbst, bevor die App zuhört: Sie muss den Worker trotzdem übernehmen lassen
      slowInstall = true;
      await ctx.addInitScript(() => {
        const sw = navigator.serviceWorker, get = sw.getRegistration.bind(sw);
        const first = get().then(async (r) => { if (!r) return; await r.update(); for (let i = 0; i < 400 && !r.installing && !r.waiting; i++) await new Promise((done) => setTimeout(done, 5)); }).catch(() => {});
        sw.getRegistration = async () => { await first; return get(); };
      });
      await page.reload();
      const early = await page.waitForFunction(() => !self.neuGebaut && document.querySelector('.hero-temp'), null, { timeout: 15000 }).then(() => true, () => false);
      check('Browser findet die neue Fassung vor der App: wird trotzdem übernommen', fresh && early);
      slowInstall = false;
      serverVersion = null;
    }
    await ctx.close();
  }
  if (turn('4', 13)) {
    // Erste Sitzung: Die Seite kam vom Server, der Service Worker übernimmt sie ohne Neuladen. Erscheint danach
    // – noch in derselben Sitzung – eine neue Version, startet die App einmal neu (nicht alte Seite mit neuem Worker)
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE' });
    await routeApis(ctx);
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('rr:v1:selection'))
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053 } }));
    });
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    let before = 0; // so viele Meldungen stammen noch von der Seite vor dem Neustart
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) before = errors.length; });
    await page.goto(BASE);
    await page.waitForSelector('.hero-temp');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
    await page.evaluate(() => { window.__erste = true; });
    check('Erste Sitzung: Service Worker übernimmt ohne Neuladen', await page.evaluate(() => !!navigator.serviceWorker.controller && window.__erste));
    serverVersion = '9.9.9-erste';
    // Rückkehr in die App nach mehr als TTL_MIN.appUpdate: Versions-Abfrage. Beim ersten Mal scheitert die
    // Registrierung (Server-Fehler), beim nächsten Mal muss sie erneut versucht werden
    const comeBack = (h) => page.evaluate((h) => {
      window.__realNow ||= Date.now;
      Date.now = () => window.__realNow() + h * 60 * 60 * 1000;
      document.dispatchEvent(new Event('visibilitychange'));
    }, h);
    swFail = true;
    const swHits = hits[PREFIX + 'sw.js'] || 0;
    await comeBack(2);
    for (let t = 0; t < 20 && (hits[PREFIX + 'sw.js'] || 0) === swHits; t++) await page.waitForTimeout(100);
    await page.waitForTimeout(300);
    check('Erste Sitzung: Registrierung der neuen Version scheitert ohne Neustart',
      await page.evaluate(() => window.__erste && !navigator.serviceWorker.controller.scriptURL.includes('9.9.9')) && (hits[PREFIX + 'sw.js'] || 0) > swHits);
    swFail = false;
    await comeBack(4);
    let st = null;
    for (let t = 0; t < 60 && !(st && st.ctrl.includes('9.9.9-erste') && !st.alt); t++) {
      // lief die gescheiterte Registrierung beim Zurückkehren noch, fragt die App erst beim nächsten Mal wieder:
      // alle 2 s erneut „zurückkehren“ (wie ein Nutzer, der die App wieder öffnet)
      if (t && t % 8 === 0) await ask(comeBack(4 + t / 8)); // lädt die Seite gerade neu: egal
      await page.waitForTimeout(250);
      st = await ask(page.evaluate(() => ({ alt: !!window.__erste, ctrl: navigator.serviceWorker.controller?.scriptURL || '' })));
    }
    await page.waitForSelector('.hero-temp');
    const version = await page.evaluate(async () => (await import('./js/config/sources.js')).APP_VERSION).catch(() => null);
    check('Erste Sitzung, dann neue Version: erneut versucht, einmal neu gestartet mit der neuen Version',
      st && !st.alt && st.ctrl.includes('v=9.9.9-erste') && version === '9.9.9-erste', JSON.stringify({ ...st, version }));
    serverVersion = null;
    // Beendet Chrome beim Wechsel die alte Version, bricht eine noch laufende Anfrage der alten Seite ab (ERR_FAILED,
    // in CI schon bei eigenen Dateien, einer Radarkachel und dem Modellvergleich): harmlos, sie lädt gerade neu. Dasselbe nach dem Neustart wäre ein Fehler
    allErrors.push(...errors.filter((e, i) => !/sw\.js|ServiceWorker|503/.test(e) && !(i < before && e.includes('net::ERR_FAILED')))
      .map((e) => 'Erste Sitzung: ' + e));
    await ctx.close();
  }
  if (turn('4', 13)) {
    // App lief angetippt im Hintergrund weiter, inzwischen gibt es eine neue Version: Die Rückkehr nach längerer Zeit
    // gilt wie ein Start, die neue Version übernimmt gleich (früher blieb bis zum nächsten Verlassen die alte stehen)
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE' });
    await routeApis(ctx);
    await ctx.addInitScript(() => {
      localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053 } }));
      sessionStorage.setItem('starts', +(sessionStorage.getItem('starts') || 0) + 1);
      let state = 'visible', dt = 0;
      const now = Date.now;
      Date.now = () => now() + dt;
      Object.defineProperty(document, 'visibilityState', { get: () => state });
      window.__show = (s, min = 0) => { state = s; dt += min * 60e3; document.dispatchEvent(new Event('visibilitychange')); };
    });
    const page = await ctx.newPage();
    const stand = () => ask(page.evaluate(async () => ({ version: (await import('./js/config/sources.js')).APP_VERSION, starts: +sessionStorage.getItem('starts'),
      waiting: !!(await navigator.serviceWorker.getRegistration())?.waiting })));
    const until = async (ok, ms) => { let s = null; for (const t0 = Date.now(); Date.now() - t0 < ms; await page.waitForTimeout(200)) if ((s = await stand()) && ok(s)) break; return s; };
    const tap = () => page.locator('.hourly .hr').nth(1).click();
    await page.goto(BASE);
    await page.waitForSelector('.hourly .hr');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
    const alt = await stand();
    await tap();
    await page.evaluate(() => window.__show('hidden'));
    serverVersion = '9.9.9-zurueck';
    await page.evaluate(() => window.__show('visible', 100));
    const neu = await until((s) => s.version === serverVersion, 15000);
    check('Rückkehr nach 100 min: neue Version übernimmt ohne erneutes Verlassen der App', alt.version !== serverVersion && neu?.version === serverVersion, JSON.stringify({ alt, neu }));

    // Der Wechsel bleibt hängen (hier: der alte Worker gibt nicht ab, weil der neue die Bitte ignoriert): genau einmal neu
    // laden, keine Schleife
    await page.waitForSelector('.hourly .hr');
    serverVersion = '9.9.9-haengt'; swStuck = true;
    const vor = (await stand()).starts;
    await page.evaluate(() => window.__show('visible', 100));
    await until((s) => s.waiting && s.starts > vor, 15000);
    await page.waitForTimeout(5000);
    const fest = await stand();
    check('Hängender Wechsel: genau einmal neu geladen, keine Schleife', fest?.waiting && fest.starts === vor + 1, JSON.stringify({ vor, fest }));
    serverVersion = null; swStuck = false;
    await ctx.close();
  }

  if (turn('4b', 12)) {
    // Eine kaputte Version ist installiert (js/start-guard.js): Sie zeigt einen Hinweis statt einer leeren Seite, und sobald eine
    // reparierte erscheint, kommt die App beim nächsten Start von selbst wieder – mit den gespeicherten Favoriten
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    const berlin = { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053 };
    let page = await ctx.newPage();
    await page.goto(BASE);
    await page.evaluate((p) => { localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p })); localStorage.setItem('rr:v1:favorites', JSON.stringify([p])); }, berlin);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
    const restart = async () => { await page.close(); page = await ctx.newPage(); await page.goto(BASE); };
    const shell = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('rr-shell-')).join());
    serverVersion = '9.9.9-kaputt'; appBroken = true;
    await restart();
    const help = await page.waitForSelector('main [role="alert"]', { timeout: 20000 }).then((e) => e.textContent(), () => '');
    check('Kaputte Version: Hinweis mit „Erneut versuchen“ statt leerer Seite', /startet gerade nicht.*Erneut versuchen/.test(help) && await shell() === 'rr-shell-v9.9.9-kaputt', `${help} ${await shell()}`);
    serverVersion = '9.9.9-repariert'; appBroken = false;
    await restart();
    const back = await page.waitForSelector('.hero-temp', { timeout: 20000 }).then(() => true, () => false);
    await page.waitForTimeout(500);
    check('Reparierte Version: installierte App startet von selbst wieder, Favoriten sind noch da',
      back && await shell() === 'rr-shell-v9.9.9-repariert' && await page.evaluate(() => JSON.parse(localStorage.getItem('rr:v1:favorites'))[0].name) === 'Berlin', await shell());
    // beschädigter Speicher derselben Version: eine Datei der App ist unbrauchbar
    await page.evaluate(async (v) => { const c = await caches.open(`rr-shell-v${v}`); await c.put('./js/app.js', new Response('kaputt(', { headers: { 'content-type': 'text/javascript' } })); }, serverVersion);
    await restart();
    check('Beschädigte App-Datei im Speicher: wird frisch geladen, App startet', await page.waitForSelector('.hero-temp', { timeout: 20000 }).then(() => true, () => false));
    serverVersion = null;
    await ctx.close();
  }

  // ---------- 5. Vorschau (14 Tage) + Detail-Sheet, Radar, Warnungen – 360×800 hell und 390×844 dunkel ----------
  for (const [label, opts] of [
    ['Android hell', { viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' }],
    ['iPhone dunkel', { ...devices['iPhone 13'], colorScheme: 'dark' }],
  ]) {
    if (!turn('5: ' + label, label.startsWith('Android') ? 75 : 5)) continue;
    const tag = label.startsWith('Android') ? 'a' : 'i';
    const ctx = await browser.newContext({ ...opts, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('rr:v1:selection'))
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' } }));
    });
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    api.scenario = 'normal'; api.dwd = false; api.grid = 0; api.gridPoints = 0; api.rvFrames.clear();

    if (tag === 'i') {
      // Dunkelmodus: kurzer Rauchtest der Ansichten (Logik und Gesten prüft der helle Durchlauf)
      await page.goto(BASE + '#vorschau');
      await page.waitForSelector('.day-row');
      check(`${label}: Vorschau mit 14 Tagen und Diagramm`, (await page.$$('.day-row')).length === 14 && (await page.$$('.daychart-card svg .dc-hit')).length === 14);
      await page.screenshot({ path: path.join(OUT, `40${tag}-vorschau.png`) });
      await page.click('.day-row >> nth=1');
      await page.waitForSelector('.sheet.show .chart-svg');
      await page.waitForTimeout(400);
      // Neue Daten zeichnen das Detail neu, das Diagramm folgt im nächsten Bild: warten statt einmal nachsehen
      check(`${label}: Tagesdetail mit Stundenverlauf`, await page.waitForSelector('.sheet.show .chart-svg', { timeout: 5000 }).then(() => true, () => false));
      await page.screenshot({ path: path.join(OUT, `41${tag}-tag-detail.png`) });
      await page.keyboard.press('Escape');
      await page.click('.tabbar a[data-view="radar"]');
      await page.waitForSelector('.leaflet-container');
      await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 });
      await page.waitForTimeout(800);
      check(`${label}: Radarkacheln geladen`, (await page.$$('.leaflet-pane .radar-tiles canvas.leaflet-tile')).length > 0);
      await page.screenshot({ path: path.join(OUT, `42${tag}-radar.png`) });
      api.scenario = 'storm'; api.dwd = true;
      await page.click('.tabbar a[data-view="heute"]');
      await page.waitForSelector('.hero-temp');
      await pullToRefresh(page);
      await page.waitForSelector('.warn-banner');
      check(`${label}: Warnbanner im Kopf`, /Glätte|Sturm/i.test(await page.textContent('.warn-banner')));
      await page.screenshot({ path: path.join(OUT, `45${tag}-warnung-banner.png`) });
      api.scenario = 'normal'; api.dwd = false;
      allErrors.push(...errors.map((e) => `${label} (Etappe 2/3): ` + e));
      await ctx.close();
      continue;
    }

    // Wischen zwischen den Ansichten
    await page.goto(BASE + '#heute');
    await page.waitForSelector('.hero-temp');
    const hero = await page.$eval('.hero', (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; });
    await swipe(page, 300, 60, await page.$eval('.hero', (e) => e.getBoundingClientRect().top - 20)); // über dem Kopf: auf ihm wischt man durch die Stunden (Abschnitt 10)
    await page.waitForTimeout(500);
    // bis die Überblendung fertig ist, nimmt die App keine neue Wischgeste an (js/swipe.js: busy)
    await page.waitForFunction(() => { const v = document.querySelector('#view-vorschau'); return !v.hidden && !v.style.transition; }, null, { timeout: 5000 }).catch(() => {});
    check(`${label}: Wischen nach links → Vorschau`, location(await page.url()) === 'vorschau' && await page.isVisible('#view-vorschau'));
    await page.waitForSelector('.day-row');
    await swipe(page, 60, 300, 400);
    await page.waitForTimeout(500);
    check(`${label}: Wischen nach rechts → Heute`, location(await page.url()) === 'heute');
    await swipe(page, 60, 320, 400);
    await page.waitForTimeout(500);
    check(`${label}: Am Rand bleibt Heute`, location(await page.url()) === 'heute');
    const strip = await page.$eval('.hourly', (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; });
    await swipe(page, 300, 60, strip);
    await page.waitForTimeout(500);
    check(`${label}: Stundenleiste wischt nicht die Ansicht weg`, location(await page.url()) === 'heute');
    await swipe(page, 200, 180, hero, 300);
    await page.waitForTimeout(400);
    check(`${label}: Senkrechtes Wischen wechselt nicht`, location(await page.url()) === 'heute');

    await page.goto(BASE + '#vorschau');
    await page.waitForSelector('.day-row');
    check(`${label}: Vorschau zeigt 14 Tage (letzter Tag aus Stundenwerten ergänzt)`, (await page.$$('.day-row')).length === 14);
    check(`${label}: Diagramm hat Temperatur am letzten Tag`, (await page.$$('.daychart-card .dc-val:not(.dc-min)')).length === 14);
    check(`${label}: Tagesdiagramm gezeichnet`, (await page.$$('.daychart-card svg .dc-hit')).length === 14);
    const fit = await page.$eval('.daychart-card', (c) => ({ svg: c.querySelector('svg').getBoundingClientRect().right, card: c.getBoundingClientRect().right, sw: c.scrollWidth, cw: c.clientWidth }));
    check(`${label}: Diagramm passt ohne Scrollen auf den Bildschirm`, fit.svg <= fit.card && fit.sw <= fit.cw, JSON.stringify(fit));
    await page.waitForSelector('.daychart-card .dc-spread', { timeout: 5000 }).catch(() => {});
    check(`${label}: Spannbreite der Modelle im Diagramm`, (await page.$$('.daychart-card .dc-spread')).length === 2 && !/unsicher/.test(await page.textContent('.daychart-card')));
    // Band reicht bis zum letzten Tag, auch wenn dort kaum noch Modelle rechnen
    const bandEnd = await page.evaluate(() => {
      const svg = document.querySelector('.daychart-card svg');
      const hits = svg.querySelectorAll('.dc-hit'), last = hits[hits.length - 1];
      const lastX = +last.getAttribute('x') + +last.getAttribute('width') / 2;
      return [...svg.querySelectorAll('.dc-spread')].map((p) => p.getBBox().x + p.getBBox().width >= lastX - 1);
    });
    check(`${label}: Band bis zum letzten Tag`, bandEnd.length === 2 && bandEnd.every(Boolean), JSON.stringify(bandEnd));
    const confs = await page.$$eval('.day-row', (rs) => rs.map((r) => r.querySelectorAll('.conf .on').length));
    const says = await page.$$eval('.day-row', (rs) => rs.map((r) => r.getAttribute('aria-label')));
    check(`${label}: Einigkeit der Modelle als Punkte in den Tageszeilen, im Namen der Zeile als Wort`, confs[0] === 0 && confs[4] === 1 && confs.some((c) => c === 2) && confs.every((c, i) => (c === 1) === /Vorhersage unsicher/.test(says[i])), confs.join('|'));
    const key = await page.$eval('.conf-key', (e) => e.textContent);
    check(`${label}: Punkte einmal über der Liste erklärt`, key === 'Vorhersagesicherrecht sicherunsicher', key);
    check(`${label}: keine Bereiche in der Tagesliste`, !(await page.$('.daylist .sc-range')));
    check(`${label}: Heute-Diagramm ohne Band`, !(await page.$('#view-heute .spread-band')));
    const line = await page.$$eval('.day-row', (rs) => rs.map((r) => ({ say: r.querySelector('.dr-say').textContent, hi: getComputedStyle(r.querySelector('.dr-hi')).color, lo: getComputedStyle(r.querySelector('.dr-lo')).color, cut: r.scrollWidth > r.clientWidth })));
    check(`${label}: je Tag ein Satz, Höchst- und Tiefstwert in ihrer Farbe, nichts abgeschnitten`, line.every((l) => l.say.length > 4 && l.hi !== l.lo && !l.cut), JSON.stringify(line.slice(0, 3)));
    await page.screenshot({ path: path.join(OUT, `40${tag}-vorschau.png`) });
    await page.screenshot({ path: path.join(OUT, `40${tag}b-vorschau-voll.png`), fullPage: true });

    // Detail-Sheet: heute mit Markierung der aktuellen Uhrzeit
    await page.click('.day-row >> nth=0');
    await page.waitForSelector('.sheet.show .chart-svg');
    await page.waitForTimeout(300);
    check(`${label}: Jetzt-Strich im Stundenverlauf von heute`, (await page.$$('.sheet .now-mark line')).length === 1);
    // unabhängig von der Uhrzeit: Strich auch in der letzten Stunde (23:00–24:00) am rechten Rand, danach keiner
    const edge = await page.evaluate(async () => {
      const { hourChart } = await import('./js/charts.js');
      const el = document.createElement('div');
      el.style.width = '320px';
      document.body.appendChild(el);
      const time = Array.from({ length: 24 }, (_, k) => 1e9 + k * 3600);
      const hourly = { time, temp: time.map((_, k) => 5 + k / 4), precip: time.map(() => 0), snow: time.map(() => 0), pop: time.map(() => 0), code: time.map(() => 1), isDay: time.map(() => 1) };
      const mark = (now) => { hourChart(el, { hourly, tz: 'UTC', start: 0, count: 24, now }); const l = el.querySelector('.now-mark line'); return l ? +l.getAttribute('x1') : null; };
      const r = { mid: mark(time[12] + 1800), last: mark(time[23]), late: mark(time[23] + 1800), next: mark(time[23] + 3600), before: mark(time[0] - 1) };
      el.remove();
      return r;
    });
    check(`${label}: Jetzt-Strich auch 23:00–24:00 (rechter Rand), sonst keiner`, edge.mid > 0 && edge.late === edge.last && edge.late > edge.mid && edge.next === null && edge.before === null, JSON.stringify(edge));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await page.click('.day-row >> nth=1');
    await page.waitForSelector('.sheet.show');
    await page.waitForTimeout(400);
    const t1 = await page.textContent('.sheet-title');
    check(`${label}: Detail-Sheet öffnet`, !!t1, t1);
    check(`${label}: Detail mit Stundenverlauf`, (await page.$('.sheet svg path.tline')) != null);
    const note = await page.textContent('.sheet .unc-note').catch(() => '');
    check(`${label}: Detail mit Modellvergleich`, /Wettermodelle .*einig/.test(note) && /[0-9]+ bis −?[0-9]+ °C/.test(note) && !/[0-9]–[0-9]/.test(note), note);
    check(`${label}: Bereiche in den Tagesabschnitten`, (await page.$$('.sheet .sc-range')).length === 4 && / bis .*°C$/.test((await page.textContent('.sheet .sc-range')).trim()));
    check(`${label}: Band im Stundenverlauf`, (await page.$('.sheet .spread-band')) != null);
    {
      // Niederschlagskachel ab morgen: groß die Menge mit ungefährer Dauer („2,3 mm / ~2 Std.“), darunter das Risiko; trocken auch, was es gäbe, wenn es doch regnet
      const pt = await page.evaluate(() => { const t = [...document.querySelectorAll('.sheet .tile')].find((e) => e.querySelector('.tile-title').textContent === 'Niederschlag');
        return { big: t.querySelector('.tile-big').textContent.replace(/\s+/g, ' ').trim(), foot: t.querySelector('.tile-foot').innerText.trim() }; });
      check(`${label}: Niederschlagskachel groß die Menge, darunter „Risiko“`, /^0 mm$/.test(pt.big) ? /^Risiko:\s\d+\s%(\nggf\. .+)?$/.test(pt.foot) : /^[\d,]+ mm \/ ~\d+ Std\.$/.test(pt.big) && /^(Nur nachts\n)?Risiko( tagsüber)?:\s\d+\s%(\n[\d,]+\scm\sSchnee)?$/.test(pt.foot), JSON.stringify(pt));
    }
    await page.screenshot({ path: path.join(OUT, `41${tag}-tag-detail.png`) });
    await page.click('.sheet [data-nav="1"]');
    await page.waitForTimeout(150);
    const t2 = await page.textContent('.sheet-title');
    check(`${label}: Nächster Tag im Sheet`, t2 !== t1, `${t1} → ${t2}`);
    {
      // Zeile unter der Einigkeit: Spannen der Temperatur, an Regentagen auch der Menge – kein zweites Risiko neben dem der Kachel
      const line = (await page.$$eval('.sheet .unc-note > span:not(.unc-head)', (l) => l.map((e) => e.textContent))).join('\n');
      check(`${label}: Spannen für Höchst- und Tiefstwert, kein zweites Risiko und kein Hinweis auf die Rechenart`,
        /^Höchstwert [^\n]+ · Tiefstwert [^\n]+(\nNiederschlag [\d,]+( bis [\d,]+)?\s(mm|cm))?$/.test(line) && !/%|Median|Modellen/.test(note + line), line);
    }
    // seitlich wischen blättert zwischen den Tagen
    const sy = await page.$eval('.sheet .day-hero', (e) => e.getBoundingClientRect().top + 30);
    await swipe(page, 320, 80, sy);
    await page.waitForTimeout(400);
    const t3 = await page.textContent('.sheet-title');
    check(`${label}: Wischen nach links → nächster Tag`, t3 !== t2 && await page.isVisible('.sheet.show'), `${t2} → ${t3}`);
    await swipe(page, 80, 320, sy);
    await page.waitForTimeout(400);
    check(`${label}: Wischen nach rechts → vorheriger Tag`, (await page.textContent('.sheet-title')) === t2);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    check(`${label}: Escape schließt Sheet`, !(await page.$('.sheet.show')));
    await page.click('.dc-hit >> nth=9');
    await page.waitForSelector('.sheet.show');
    check(`${label}: Modellvergleich auch an Tag 10`, /Wettermodelle (uneinig|weitgehend einig)/.test(await page.textContent('.sheet .unc-note').catch(() => '')));
    {
      // letzter Tag (Testdaten: ein Abschnitt ohne Regenrisiko): Menge, Wind und Böen stehen in allen Abschnitten auf einer Höhe
      for (let k = 0; k < 4; k++) { await page.click('.sheet [data-nav="1"]'); await page.waitForTimeout(100); }
      const rows = await page.evaluate(() => {
        const cells = [...document.querySelectorAll('.sheet .seg-cell')];
        const top = (c, sel) => Math.round(c.querySelector(sel).getBoundingClientRect().top);
        return { empty: cells.filter((c) => !c.querySelector('.sc-rain').textContent.trim()).length,
          tops: ['.sc-mm', '.sc-wind', '.sc-gust'].map((sel) => [...new Set(cells.map((c) => top(c, sel)))].length) };
      });
      check(`${label}: Abschnitte ohne Regenrisiko: Zeilen auf einer Höhe mit den Nachbarn`, rows.empty > 0 && rows.tops.every((n) => n === 1), JSON.stringify(rows));
    }
    {
      // Tag 5 (Testdaten): die einzelnen Modelle rechnen verschieden viel. Die Spanne steht genau dann da, wenn der Tag Regen zeigt
      for (let k = 0; k < 9; k++) { await page.click('.sheet [data-nav="-1"]'); await page.waitForTimeout(80); }
      const t = await page.evaluate(() => ({ cond: document.querySelector('.sheet .dh-cond').textContent, line: document.querySelector('.sheet .unc-note > span:last-child').textContent }));
      check(`${label}: Spanne der Menge genau an Tagen mit Regen oder Schnee`, /Regen|Schnee|Niesel|Schauer|Gewitter/.test(t.cond) === /Niederschlag/.test(t.line), JSON.stringify(t));
    }
    await page.goBack();
    await page.waitForTimeout(500);
    check(`${label}: Zurück schließt Sheet, bleibt in Vorschau`, !(await page.$('.sheet.show')) && await page.isVisible('#view-vorschau'));
    {
      // schließen und sofort wieder öffnen: das neue Sheet bleibt offen (das Zurück des Schließens schließt es nicht)
      await page.click('.day-row >> nth=1');
      await page.waitForSelector('.sheet.show');
      await page.evaluate(() => { document.querySelector('.sheet-close').click(); document.querySelectorAll('.day-row')[2].click(); });
      await page.waitForTimeout(600);
      const reopened = await page.evaluate(() => ({ open: !!document.querySelector('.sheet.show'), state: !!history.state?.sheet }));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const after = await page.evaluate(() => ({ open: !!document.querySelector('.sheet.show'), hash: location.hash, state: !!history.state?.sheet }));
      check(`${label}: Sheet schließen und gleich wieder öffnen: bleibt offen, danach sauber zu`, reopened.open && reopened.state && !after.open && after.hash === '#vorschau' && !after.state, JSON.stringify({ reopened, after }));
    }

    // Radar: im Hintergrund vorgeladen (Kacheln aller gemessenen Bilder, nicht nur die vier für „Regen in X Minuten“)
    check(`${label}: Radar vorgeladen, bevor es offen ist`, api.rvFrames.size >= 9, `${api.rvFrames.size} Bilder`);
    await page.click('.tabbar a[data-view="radar"]');
    await page.waitForSelector('.leaflet-container');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 });
    await page.waitForTimeout(800);
    const tl = await page.evaluate(() => { const r = document.querySelector('.tl'); return { max: +r.max, val: +r.value }; });
    check(`${label}: Radar-Zeitleiste −90 bis +90 min, jetzt in der Mitte`, tl.max === 36 && tl.val === 18, JSON.stringify(tl));
    check(`${label}: Hochrechnung in 5-min-Schritten`, await page.evaluate(() => { const r = document.querySelector('.tl'); r.value = 19; r.dispatchEvent(new Event('input', { bubbles: true })); const t = document.querySelector('.tl-time').textContent; r.value = 18; r.dispatchEvent(new Event('input', { bubbles: true })); return t; }).then((t) => /:\d5$/.test(t)), '');
    {
      // Infoknopf unten rechts in der Karte, über der Quellenzeile: öffnet „Was zeigt die Karte?“
      const pos = await page.evaluate(() => {
        const b = document.querySelector('.map-info'), a = document.querySelector('.leaflet-control-attribution'), m = document.querySelector('#map');
        if (!b || !a) return null;
        const rb = b.getBoundingClientRect(), ra = a.getBoundingClientRect(), rm = m.getBoundingClientRect();
        return { above: rb.bottom <= ra.top + 1, right: rm.right - rb.right < 30, size: Math.round(rb.width) };
      });
      check(`${label}: Infoknopf unten rechts über der Quellenzeile`, pos && pos.above && pos.right && pos.size >= 44, JSON.stringify(pos));
      await page.click('.map-info');
      const info = await page.waitForSelector('.sheet.show', { timeout: 3000 }).then(() => page.evaluate(() => ({
        title: document.querySelector('.sheet-title')?.textContent, rows: document.querySelectorAll('.ri-list li').length,
        text: document.querySelector('.sheet-body')?.textContent.replace(/\s+/g, ' ') || '',
        // jede Zeile einzeilig: verschiedene Oberkanten der Textstücke zählen
        wrapped: [...document.querySelectorAll('.ri-word')].filter((e) => {
          const r = document.createRange(); r.selectNodeContents(e);
          return new Set([...r.getClientRects()].map((x) => Math.round(x.bottom))).size > 1;
        }).map((e) => e.textContent) })), () => null);
      check(`${label}: Infoknopf öffnet Farben und Mengen (mm/h)`, info && info.title === 'Was zeigt die Karte?' && info.rows === 9 && /Leichter Regen\s*0,2–2,5/.test(info.text), JSON.stringify(info)?.slice(0, 200));
      check(`${label}: Infoblatt: jede Zeile passt in eine Zeile, kein Zeit-Abschnitt`, info && info.wrapped.length === 0 && !/Hochrechnung|Wettermodell/.test(info.text), JSON.stringify(info?.wrapped));
      await page.click('.sheet-close');
      await page.waitForTimeout(500);
    }
    {
      // Sheet schließen zeichnet die Ansicht nicht neu (Merkmal: gewählte Radarzeit bleibt; das Sheet wird dafür künstlich geöffnet)
      const kept = await page.evaluate(async () => {
        const r = document.querySelector('.tl'); r.value = 10; r.dispatchEvent(new Event('input', { bubbles: true }));
        const { openSheet, closeSheet } = await import('./js/sheet.js');
        openSheet({ title: 'Test', render: (b) => { b.textContent = 'x'; } });
        await new Promise((res) => setTimeout(res, 300));
        closeSheet();
        await new Promise((res) => setTimeout(res, 600));
        const v = +r.value;
        r.value = 18; r.dispatchEvent(new Event('input', { bubbles: true }));
        return v;
      });
      check(`${label}: Sheet schließen zeichnet die Ansicht nicht neu (Radarzeit bleibt)`, kept === 10, String(kept));
    }
    // Vergangenheit ebenfalls in 5-min-Schritten: Zwischenbild als „gemessen“, gerechnet als Bild über der Karte
    const inter = await page.evaluate(async () => {
      const r = document.querySelector('.tl'); r.value = 17; r.dispatchEvent(new Event('input', { bubbles: true }));
      const t = document.querySelector('.tl-time').textContent, k = document.querySelector('.tl-kind').textContent;
      for (let i = 0; i < 100; i++) { const im = document.querySelector('.nowcast-overlay'); if (im?.src.startsWith('blob:') && im.complete) break; await new Promise((res) => setTimeout(res, 100)); }
      const img = !!document.querySelector('.nowcast-overlay')?.src.startsWith('blob:');
      r.value = 18; r.dispatchEvent(new Event('input', { bubbles: true }));
      return { t, k, img };
    });
    check(`${label}: Radar der letzten 90 min in 5-min-Schritten (Zwischenbild „gemessen“)`, /:\d5$/.test(inter.t) && inter.k === 'Radar · gemessen' && inter.img, JSON.stringify(inter));
    const kind0 = await page.textContent('.tl-kind');
    check(`${label}: Radar startet bei "jetzt" (Messung)`, tl.val < tl.max && kind0.length > 0, kind0);
    check(`${label}: Radarkacheln geladen`, (await page.$$('.leaflet-pane .radar-tiles canvas.leaflet-tile')).length > 0);
    check(`${label}: Standort-Marker`, (await page.$('.loc-pin')) != null);
    // Schneeflocken: nur über Schneegebieten, bewegen sich (außer bei „Bewegung reduzieren“)
    const flakes = async () => page.evaluate(() => {
      // nur der sichtbare Teil der Leinwand (sie ragt über den Kartenausschnitt hinaus)
      const c = document.querySelector('.snowfall'); if (!c) return null;
      const cr = c.getBoundingClientRect(), mr = document.querySelector('#map').getBoundingClientRect(), sc = c.width / cr.width;
      const x0 = Math.max(0, Math.round((mr.left - cr.left) * sc)), y0 = Math.max(0, Math.round((mr.top - cr.top) * sc));
      const w = Math.min(c.width - x0, Math.round(mr.width * sc)), h0 = Math.min(c.height - y0, Math.round(mr.height * sc));
      if (w <= 0 || h0 <= 0) return { n: 0 };
      const t = document.createElement('canvas'); t.width = w; t.height = h0;
      const g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(c, x0, y0, w, h0, 0, 0, w, h0);
      const d = g.getImageData(0, 0, w, h0).data; let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 60) n++;
      return { n };
    });
    await page.waitForTimeout(1200);
    const fl1 = await flakes();
    check(`${label}: Schneeflocken im Schneegebiet`, fl1 && fl1.n > 50, JSON.stringify(fl1));
    await page.click('.layer-chip[data-layer="rain"]');
    await page.waitForTimeout(900);
    check(`${label}: ohne Regen-Ebene keine Flocken`, (await flakes())?.n === 0);
    await page.click('.layer-chip[data-layer="rain"]');
    // Flocken hängen an der Karte: beim Verschieben (Finger noch unten) wandern sie mit
    {
      await page.waitForTimeout(600);
      const box = await page.locator('#map').boundingBox();
      const r0 = await page.evaluate(() => document.querySelector('.snowfall').getBoundingClientRect().x);
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy); await page.mouse.down();
      for (let k = 1; k <= 8; k++) await page.mouse.move(cx - 12 * k, cy, { steps: 2 });
      const r1 = await page.evaluate(() => document.querySelector('.snowfall').getBoundingClientRect().x);
      await page.mouse.up();
      check(`${label}: Flocken wandern beim Verschieben mit der Karte`, Math.abs(r0 - r1 - 96) < 6, `${r0} → ${r1}`);
    }
    await page.screenshot({ path: path.join(OUT, `42${tag}-radar.png`) });
    // Play bei „jetzt“ (so öffnet das Radar): von dort in die Hochrechnung; nach dem letzten Bild ab dem ältesten
    const vNow = await page.evaluate(() => +document.querySelector('.tl').value);
    await page.click('[data-map="play"]');
    await page.waitForTimeout(1600);
    const vStart = await page.evaluate(() => +document.querySelector('.tl').value);
    await page.click('[data-map="play"]');
    const vEnd = await page.evaluate(async () => {
      const r = document.querySelector('.tl'), b = document.querySelector('[data-map="play"]');
      r.value = +r.max - 1; r.dispatchEvent(new Event('input', { bubbles: true }));
      b.click();
      for (let t = 0; t < 160 && +r.value >= +r.max - 1; t++) await new Promise((res) => setTimeout(res, 50));
      const v = +r.value;
      b.click();
      return v;
    });
    check(`${label}: Play läuft ab „jetzt“ in die Hochrechnung und nach dem Ende von vorn`, vNow === 18 && vStart > vNow && vStart < vNow + 6 && vEnd <= 1, `${vNow} → ${vStart}, Ende → ${vEnd}`);
    {
      // beim Abspielen bleibt „jetzt“ länger stehen (TIMELINE.nowPause), dann geht es mit der Hochrechnung weiter
      await page.evaluate((v) => { const r = document.querySelector('.tl'); r.value = v - 2; r.dispatchEvent(new Event('input', { bubbles: true })); }, vNow);
      await page.waitForTimeout(300);
      await page.click('[data-map="play"]');
      const seen = await page.evaluate(async (v) => {
        const r = document.querySelector('.tl'), t0 = performance.now();
        let from = null, to = null;
        while (performance.now() - t0 < 5000 && to == null) {
          await new Promise((res) => setTimeout(res, 25));
          const now = +r.value === v;
          if (now && from == null) from = performance.now();
          if (!now && from != null) to = performance.now();
        }
        return { stay: from != null && to != null ? Math.round(to - from) : null, after: +r.value };
      }, vNow);
      await page.click('[data-map="play"]');
      check(`${label}: Abspielen hält bei „jetzt“ länger an`, seen.stay > 1300 && seen.stay < 2600 && seen.after > vNow, JSON.stringify(seen));
    }
    const tileWorker = page.workers().find((w) => w.url().endsWith('/js/tile-worker.js'));
    check(`${label}: Radarkacheln im Web Worker`, !!tileWorker && await tileWorker.evaluate(() => typeof self.onmessage === 'function').catch(() => false), page.workers().map((w) => w.url()).join(' '));
    await page.evaluate(() => { const r = document.querySelector('.tl'); r.value = r.max; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(500);
    const kind1 = await page.textContent('.tl-kind');
    check(`${label}: +90 min als „Prognose · unsicher“ beschriftet`, kind1 === 'Prognose · unsicher', kind1);
    await page.waitForFunction(() => { const i = document.querySelector('.nowcast-overlay'); return !!i && i.src.startsWith('blob:') && i.complete; }, null, { timeout: 15000 }).catch(() => {});
    check(`${label}: Hochrechnungs-Bild sichtbar`, await page.evaluate(() => { const i = document.querySelector('.nowcast-overlay'); return !!i && i.src.startsWith('blob:') && i.naturalWidth >= 512 && getComputedStyle(i).opacity !== '0'; }));
    // Worker-Modul geladen und betriebsbereit (sonst rechnet der Hauptthread)
    const ncWorker = page.workers().find((w) => w.url().endsWith('/js/nowcast-worker.js'));
    check(`${label}: Hochrechnung im Web Worker`, !!ncWorker && await ncWorker.evaluate(() => typeof self.onmessage === 'function').catch(() => false), page.workers().map((w) => w.url()).join(' '));
    await page.screenshot({ path: path.join(OUT, `43${tag}-radar-prognose.png`) });
    await page.click('[data-map="play"]');
    await page.waitForTimeout(1500);
    const playing = await page.getAttribute('[data-map="play"]', 'aria-pressed');
    const v2 = await page.evaluate(() => +document.querySelector('.tl').value);
    await page.click('[data-map="play"]');
    check(`${label}: Abspielen bewegt Zeitleiste`, playing === 'true' && v2 !== tl.max, `${playing} ${v2}`);
    await page.click('label:has(input[name="map-mode"][value="tomorrow"])');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max >= 40, null, { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => { const r = document.querySelector('.tl'); r.value = 30; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(500);
    const tlMax = await page.evaluate(() => +document.querySelector('.tl').max);
    check(`${label}: Umschalter „Aktuell“ und „Bis morgen“`, (await page.$$eval('.map-seg .seg-opt', (l) => l.map((e) => e.textContent.trim()).join())) === 'Aktuell,Bis morgen');
    check(`${label}: Morgen-Modus bis Ende des nächsten Tages`, tlMax >= 23 && tlMax <= 47, tlMax);
    await page.evaluate(() => { const s = document.querySelector('.tl'); s.value = s.max; s.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(200);
    check(`${label}: letztes Bild 23 Uhr morgen`, /23:00/.test(await page.textContent('.tl-time').catch(() => '')), await page.textContent('.tl-time').catch(() => ''));
    const mk = await page.$eval('.tl-kind', (e) => ({ text: e.textContent, cut: e.scrollWidth > e.clientWidth }));
    check(`${label}: „Bis morgen“ nennt das einzelne Modell, Text nicht abgeschnitten`, mk.text === 'Ein Modell von vielen' && !mk.cut, JSON.stringify(mk));
    await page.screenshot({ path: path.join(OUT, `44${tag}-radar-morgen.png`) });
    // Modell unterscheidet Regen und Schnee (Testdaten: südlich von 50,3° Schnee)
    await page.evaluate(() => { const s = document.querySelector('.tl'); s.value = 0; s.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => { const i = document.querySelector('.model-overlay'); return !!i && i.complete && i.naturalWidth > 32; }, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(300);
    const ms = await page.evaluate(() => {
      // nur der sichtbare Teil des Modellbildes
      const i = document.querySelector('.model-overlay'); if (!i) return null;
      const ir = i.getBoundingClientRect(), mr = document.querySelector('#map').getBoundingClientRect(), sc = i.naturalWidth / ir.width;
      const x0 = Math.max(0, Math.round((mr.left - ir.left) * sc)), y0 = Math.max(0, Math.round((mr.top - ir.top) * sc));
      const w = Math.min(i.naturalWidth - x0, Math.round(mr.width * sc)), h = Math.min(i.naturalHeight - y0, Math.round(mr.height * sc));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, x0, y0, w, h, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data; let snow = 0, rain = 0;
      for (let k = 0; k < d.length; k += 4) { if (d[k + 3] < 100) continue; if (d[k + 2] > 150 && d[k] > d[k + 1] + 15) snow++; else rain++; }
      return { snow, rain };
    });
    check(`${label}: Morgen-Modus zeigt Regen und Schnee`, ms && ms.snow > 500 && ms.rain > 500, JSON.stringify(ms));
    await page.screenshot({ path: path.join(OUT, `44${tag}b-radar-morgen-schnee.png`) });
    check(`${label}: Modellraster mit wenigen Abrufen`, api.grid >= 1 && api.grid <= 3, String(api.grid));

    // Ebenen: Wolken zuschalten, Regen ausschalten (Auswahl bleibt gespeichert)
    await page.click('label:has(input[name="map-mode"][value="radar"])');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 });
    const gridBefore = api.grid;
    await page.click('[data-layer="cloud"]');
    await page.waitForFunction(() => { const i = document.querySelector('.cloud-overlay'); return !!i && i.src.startsWith('blob:') && i.complete && i.naturalWidth > 32; }, null, { timeout: 20000 }).catch(() => {});
    const cl = await page.evaluate(() => {
      const i = document.querySelector('.cloud-overlay');
      if (!i) return null;
      const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(i, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data; let on = 0;
      for (let k = 3; k < d.length; k += 4) if (d[k] > 20) on++;
      const n = document.querySelector('.layer-note');
      return { share: on / (d.length / 4), note: n.hidden ? '' : n.textContent, saved: localStorage.getItem('rr:v1:mapLayers'),
        attr: document.querySelector('.leaflet-control-attribution')?.textContent || '' };
    });
    check(`${label}: Wolkenebene sichtbar`, !!cl && cl.share > 0.1 && cl.share < 0.95, JSON.stringify(cl));
    check(`${label}: Wolken aus dem Satellitenbild, mit Uhrzeit gekennzeichnet, Quelle genannt`, /^Wolken: Satellit \d\d:\d\d$/.test(cl?.note || '') && /Deutscher Wetterdienst, EUMETSAT\s20\d\d, RainViewer, Open-Meteo$/.test(cl?.attr || ''), JSON.stringify({ note: cl?.note, attr: cl?.attr }));
    check(`${label}: Tagsüber Satellit allein: kein Modellraster, Höhenwind auf bis zu 3 × 3 Punkten in einem Abruf`, api.grid === gridBefore && api.sat >= 1 && api.wind >= 1 && api.windPoints >= 1 && api.windPoints <= 9, JSON.stringify({ grid: api.grid - gridBefore, sat: api.sat, wind: api.wind, points: api.windPoints }));
    check(`${label}: Ebenenwahl gespeichert`, /"cloud":true/.test(cl?.saved || ''), cl?.saved);
    await page.screenshot({ path: path.join(OUT, `45${tag}-radar-wolken.png`) });
    await page.evaluate(() => { const r = document.querySelector('.tl'); r.value = r.max; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => document.querySelector('.cloud-overlay')?.src.startsWith('blob:'), null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    const clFut = await page.evaluate(() => ({ kind: document.querySelector('.tl-kind').textContent, src: document.querySelector('.cloud-overlay')?.src.slice(0, 15) || '' }));
    check(`${label}: Wolken auch in der Hochrechnung`, clFut.kind === 'Prognose · unsicher' && clFut.src.startsWith('blob:'), JSON.stringify(clFut));
    // mit dem Höhenwind (aus West) liegt das Bild bei +90 min weiter östlich als jetzt
    const east = await page.evaluate(async () => {
      const r = document.querySelector('.tl'), img = () => document.querySelector('.cloud-overlay').getBoundingClientRect().left;
      const a = img(); r.value = 18; r.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((ok) => setTimeout(ok, 600));
      const b = img(); r.value = r.max; r.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((ok) => setTimeout(ok, 600));
      return { future: a, now: b };
    });
    check(`${label}: Satellitenbild zieht mit dem Höhenwind (+90 min weiter östlich)`, east.future > east.now + 5, JSON.stringify(east));
    await page.click('[data-layer="rain"]');
    await page.waitForTimeout(300);
    const noRain = await page.evaluate(() => ({ pane: getComputedStyle(document.querySelector('.leaflet-wx-pane')).display, scale: document.querySelector('.scale').hidden,
      kind: document.querySelector('.tl-kind').textContent, note: document.querySelector('.layer-note').hidden, pressed: document.querySelector('[data-layer="rain"]').getAttribute('aria-pressed') }));
    check(`${label}: Regen ausschaltbar`, noRain.pane === 'none' && noRain.scale && noRain.kind === 'Wolken · Satellit' && noRain.note && noRain.pressed === 'false', JSON.stringify(noRain));
    await page.click('[data-layer="rain"]');
    await page.click('[data-layer="cloud"]');
    await page.waitForTimeout(300);

    // Wischen auf der Karte verschiebt nur die Karte; auf dem Bedienfeld wechselt die Ansicht
    const mapY = await page.$eval('#map', (e) => e.getBoundingClientRect().top + 200);
    const pts0 = api.gridPoints, req0 = api.grid;
    await swipe(page, 330, 90, mapY - 20); // auf den Knöpfen der Karte begonnen
    await page.waitForTimeout(400);
    check(`${label}: Wischen über die Kartenknöpfe wechselt die Ansicht nicht`, location(await page.url()) === 'radar');
    await swipe(page, 280, 40, mapY);
    await page.waitForTimeout(500);
    check(`${label}: Wischen auf der Karte bleibt im Radar`, location(await page.url()) === 'radar');
    // Radar ohne Wolken braucht kein Modellraster: Verschieben fragt nichts ab. Dass sonst nur neue Punkte geladen werden, prüft
    // tests/radar-state.test.mjs. Gewartet wird jeweils länger als die Entprellung (RADAR_MAP.moveDebounceMs, 700 ms)
    await page.waitForTimeout(700);
    check(`${label}: Verschieben im Radar fragt das Modell nicht ab`, api.grid === req0 && api.gridPoints === pts0, `${api.gridPoints - pts0} neu, ${pts0} vorher`);
    await swipe(page, 60, 300, mapY);
    await page.waitForTimeout(1200);
    check(`${label}: Zurückschieben ohne neue Abfrage`, api.gridPoints === pts0, `${api.gridPoints - pts0} neu`);
    const panelY = await page.$eval('.tl-info', (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; });
    await swipe(page, 330, 60, panelY);
    await page.waitForTimeout(600);
    check(`${label}: Wischen auf dem Bedienfeld → Klima`, location(await page.url()) === 'klima');
    await swipe(page, 40, 320, 300);
    await page.waitForTimeout(600);
    check(`${label}: zurück zum Radar, Karte intakt`, location(await page.url()) === 'radar' &&
      await page.evaluate(() => { const r = document.querySelector('.radar').getBoundingClientRect(); return r.left === 0 && r.width === innerWidth && !document.querySelector('.radar').style.transform; }));

    // Warnungen: amtlich (DWD) + berechnet (Sturm)
    api.scenario = 'storm'; api.dwd = true;
    await page.click('.tabbar a[data-view="heute"]');
    await page.waitForSelector('.hero-temp');
    await pullToRefresh(page);
    await page.waitForSelector('.warn-banner');
    await page.waitForFunction(() => /GLÄTTE|Glätte/i.test(document.querySelector('.warn-banner')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const banner = await page.textContent('.warn-banner');
    check(`${label}: Warnbanner im Kopf`, /Glätte|Sturm/i.test(banner), banner);
    await page.screenshot({ path: path.join(OUT, `45${tag}-warnung-banner.png`) });
    await page.click('.warn-banner');
    await page.waitForSelector('.sheet.show .warn-item');
    const items = await page.$$eval('.warn-item', (els) => els.map((e) => e.textContent));
    check(`${label}: Amtliche Warnung (DWD, dedupliziert)`, items.filter((t) => t.includes('Deutscher Wetterdienst')).length === 1, String(items.length));
    check(`${label}: Berechnete Sturmwarnung, als nicht amtlich markiert`, items.some((t) => /Sturm/.test(t) && /nicht amtlich/.test(t)));
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `46${tag}-warnungen.png`) });
    await page.keyboard.press('Escape');
    api.scenario = 'normal'; api.dwd = false;

    allErrors.push(...errors.map((e) => `${label} (Etappe 2/3): ` + e));
    await ctx.close();
  }

  // ---------- 5b. Radar: neue Bilder kommen automatisch, gewählte Zeit bleibt; Hochrechnung ohne Web Worker ----------
  if (turn('5b', 11)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    // Uhr 2 min nach einem Radarbild starten: Sonst fällt mitten im Test zufällig ein weiteres an (10-min-Takt)
    const base = (((120 - Math.floor(Date.now() / 1000)) % 600) + 600) % 600;
    api.rvOffset = base;
    await ctx.addInitScript((dt) => {
      window.__dt = dt;
      localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' } }));
      // Uhr lässt sich vorstellen („10 min später“); kein Web Worker: Rückfall auf den Hauptthread
      const now = Date.now; Date.now = () => now() + (window.__dt || 0);
      window.Worker = undefined;
    }, api.rvOffset * 1000);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE + '#radar');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 });
    const setTl = (v) => page.evaluate((v) => { const r = document.querySelector('.tl'); r.value = v < 0 ? r.max : v; r.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    const tlState = () => page.evaluate(() => ({ time: document.querySelector('.tl-time').textContent, kind: document.querySelector('.tl-kind').textContent, val: +document.querySelector('.tl').value }));
    const later = (min) => { api.rvOffset = base + min * 60; return page.evaluate((ms) => { window.__dt = ms; document.dispatchEvent(new Event('visibilitychange')); }, api.rvOffset * 1000); };
    await setTl(-1);
    await page.waitForFunction(() => { const i = document.querySelector('.nowcast-overlay'); return !!i && i.src.startsWith('blob:') && i.complete; }, null, { timeout: 20000 }).catch(() => {});
    check('Ohne Web Worker: Hochrechnung trotzdem sichtbar', await page.evaluate(() => { const i = document.querySelector('.nowcast-overlay'); return !!i && i.src.startsWith('blob:') && i.naturalWidth >= 512; }));
    await setTl(24); // +30 min
    const a = await tlState();
    const k50 = await setTl(28).then(tlState), k55 = await setTl(29).then(tlState);
    check('Bis +50 min „Hochrechnung“, ab +55 min „Prognose · unsicher“', k50.kind === 'Hochrechnung' && k55.kind === 'Prognose · unsicher', `${k50.kind} / ${k55.kind}`);
    await setTl(24);
    // Auffrischen ohne neue Bilder (Rückkehr in die App): Auswahl bleibt – Abspielen geht von +30 min weiter
    // (vorher sprang die Auswahl intern auf „neuestes Bild“, das Abspielen begann dann dort)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(300);
    await page.click('.play-btn');
    await page.waitForTimeout(450);
    await page.click('.play-btn');
    const pl = await tlState();
    check('Auffrischen ohne neue Bilder: Abspielen geht vom gewählten Bild weiter', pl.val > 24 && pl.val <= 27 && pl.kind === 'Hochrechnung', `${JSON.stringify(a)} → ${JSON.stringify(pl)}`);
    await setTl(24);
    await later(10);
    await page.waitForFunction(() => +document.querySelector('.tl').value === 22, null, { timeout: 10000 }).catch(() => {});
    const b = await tlState();
    const hm = (x) => x.time.slice(-5); // ohne Wochentag: Um Mitternacht fällt er weg, sobald der neue Tag begonnen hat
    check('Neues Radarbild automatisch geladen, gewählte Uhrzeit bleibt', b.val === 22 && hm(b) === hm(a) && b.kind === 'Hochrechnung', `${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    await setTl(18);
    const c = await tlState();
    await later(20);
    await page.waitForFunction((t) => document.querySelector('.tl-time').textContent !== t, c.time, { timeout: 10000 }).catch(() => {});
    const d = await tlState();
    check('Beim neuesten Bild: springt zum neuen Radarbild', d.val === 18 && d.kind === 'Radar · neuestes Bild' && d.time !== c.time, `${JSON.stringify(c)} → ${JSON.stringify(d)}`);
    // Im Takt: Liste gerade erst geladen (5 s vor dem nächsten Bild), dann wird das Bild fällig –
    // ohne Rückkehr in die App muss es binnen ~10 s erscheinen (früher erst, wenn die Liste 5 min alt war)
    {
      const shift = (sec) => { api.rvOffset = sec; return page.evaluate((ms) => { window.__dt = ms; }, sec * 1000); };
      const real = Math.floor(Date.now() / 1000);
      const target = Math.ceil((real + api.rvOffset + 60) / 600) * 600 + 600 - 5; // 5 s vor einem Bild
      await shift(target - real);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForFunction(() => document.querySelector('.tl-kind').textContent === 'Radar · neuestes Bild', null, { timeout: 10000 }).catch(() => {});
      const e = await tlState();
      await shift(target - real + 60); // eine Minute später: neues Bild liegt bei RainViewer bereit
      const t1 = Date.now();
      await page.waitForFunction((t) => document.querySelector('.tl-time').textContent !== t, e.time, { timeout: 30000 }).catch(() => {});
      const f = await tlState(), waited = Math.round((Date.now() - t1) / 1000);
      check(`Radar im 10-min-Takt: fälliges Bild kommt ohne Neustart binnen 15 s (${waited} s)`, waited <= 15 && f.kind === 'Radar · neuestes Bild' && f.time !== e.time, `${JSON.stringify(e)} → ${JSON.stringify(f)}`);
    }
    api.rvOffset = 0;
    allErrors.push(...errors.map((e) => 'Radar nachladen: ' + e));
    await ctx.close();
  }

  // ---------- 5d5. Verwaltung bleibt erreichbar, wenn die App auf dem Gerät eingerichtet ist ----------
  if (turn('5d5', 3)) {
    const ctx = await browser.newContext({ locale: 'de-DE' });
    await routeApis(ctx);
    const page = await ctx.newPage();
    await page.goto(BASE);
    await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 20000 });
    await page.goto(BASE + 'verwaltung');
    const title = await page.textContent('h1').catch(() => ''), list = () => page.evaluate(() => fetch('verwaltung/liste').then((r) => r.text()));
    check('Verwaltung öffnet sich statt der App', title === 'Verwaltung', title);
    check('Verwaltung: Liste kommt immer frisch vom Server', await list() !== await list());
    await ctx.close();
  }

  // ---------- 5b0. Vorrat des Servers für Berlin: Regen und Vorhersage ohne eigenen Abruf, auch für einen Ort neben der Mitte ----------
  if (turn('5b0', 4)) {
    Object.assign(api, { dwdRadar: true, dwdRadarCalls: 0, packCalls: 0 });
    const { refill, packOf } = await import('../cloudflare/vorrat.js'), parts = new Map();
    const fetchMock = async (url) => {
      const { host, searchParams: q } = new URL(url), sec = (k) => Date.parse(q.get(k)) / 1000;
      if (host === 'api.brightsky.dev') return Response.json(mock.dwdRadar(q.get('bbox'), sec('date'), sec('last_date'), Math.floor(Date.now() / 1000)));
      if (host === 'api.rainviewer.com') return Response.json(mock.rainviewer(Math.floor(Date.now() / 1000)));
      if (host === 'tilecache.rainviewer.com') return new Response(fs.readFileSync(path.join(__dirname, '../icons/icon-192.png')));
      return Response.json(mock.forecast(+q.get('latitude'), +q.get('longitude'), 'normal', Math.floor(Date.now() / 1000)));
    };
    for (const back of [300000, 0]) await refill({ now: Date.now() - back, fetch: fetchMock, put: async (k, v) => { parts.set(k, v); } });
    api.pack = packOf(parts);
    for (const [name, lat, lon] of [['Berlin', 52.52437, 13.41053], ['Spandau', 52.535, 13.2]]) {
      const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
      await routeApis(ctx);
      await ctx.route('https://api.brightsky.dev/radar**', (route) => route.abort()); // ohne Vorrat bliebe nur RainViewer
      await ctx.addInitScript((place) => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place })), { id: 1, name, admin: '', country: '', cc: 'DE', lat, lon, tz: 'Europe/Berlin' });
      const page = await ctx.newPage(), errors = [], asked = []; watch(page, errors);
      page.on('request', (r) => asked.push(r.url()));
      const before = api.packCalls;
      await page.goto(BASE);
      const state = await page.waitForSelector('#rain-soon[data-state="rain"], #rain-soon[data-state="dry"]', { timeout: 20000 }).then((e) => e.getAttribute('data-state'), () => '');
      const src = await page.evaluate(async () => Object.values((await import('./js/state.js')).storage.read('rain', {}))[0]?.src);
      const own = asked.some((u) => u.includes('api.open-meteo.com/v1/forecast') && u.includes('daily=') && !u.includes('models='));
      check(`Vorrat: ${name} zeigt Regen ohne eigenen Radar-Abruf, ein Abruf beim Server`, !!state && src === 'dwd' && api.packCalls === before + 1, JSON.stringify({ state, src, packs: api.packCalls - before }));
      await page.waitForSelector('.hero-temp', { timeout: 20000 });
      check(`Vorrat: Vorhersage für ${name} ${name === 'Berlin' ? 'vom Server' : 'direkt von Open-Meteo'}`, own === (name !== 'Berlin'));
      allErrors.push(...errors.filter((e) => !/ERR_FAILED.*brightsky\.dev\/radar/.test(e)).map((e) => 'Vorrat: ' + e)); // der gesperrte Abruf oben
      await ctx.close();
    }
    Object.assign(api, { pack: null, dwdRadar: false });
  }

  // ---------- 5b1. DWD-Radar über Bright Sky (Deutschland): Karte im 5-min-Takt, Quellenangabe, Hochrechnung, Rückfall ----------
  if (turn('5b1', 4)) {
    api.dwdRadar = true; api.dwdRadarCalls = 0;
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    // Ort mit Regenband (Testdaten: Band bei 10,34° O), mitten im DWD-Gebiet
    await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 1, name: 'Testort', admin: '', country: '', cc: 'DE', lat: 52.52, lon: 10.34, tz: 'Europe/Berlin' } })));
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    const rain = await page.waitForSelector('#rain-soon[data-state="rain"]', { timeout: 20000 }).then(() => page.evaluate(async () => ({
      title: document.querySelector('#rain-soon strong')?.textContent || '',
      src: Object.values((await import('./js/state.js')).storage.read('rain', {}))[0]?.src })), () => null);
    check('DWD: „Regen in X Minuten“ aus dem DWD-Radar', rain && /Regen|Schauer/.test(rain.title) && rain.src === 'dwd' && api.dwdRadarCalls > 0, JSON.stringify(rain));
    const srcLine = await page.waitForFunction(() => { const t = document.querySelector('#view-heute .view-src')?.textContent || ''; return /Datenbasis: Deutscher Wetterdienst/.test(t) && t; }, null, { timeout: 10000 }).then((h) => h.jsonValue(), () => page.evaluate(() => document.querySelector('#view-heute .view-src')?.textContent || ''));
    check('DWD: Quellenzeile in Heute nennt das DWD-Radar', /Radar: Datenbasis: Deutscher Wetterdienst, Rasterdaten bildlich wiedergegeben \(über Bright Sky\), und RainViewer/.test(srcLine), srcLine.slice(0, 160));
    await page.goto(BASE + '#radar');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 });
    const attr = () => page.evaluate(() => document.querySelector('.leaflet-control-attribution')?.textContent || '');
    await page.waitForFunction(() => /Wetterdienst/.test(document.querySelector('.leaflet-control-attribution')?.textContent), null, { timeout: 10000 }).catch(() => {});
    const a1 = await attr(), links = await page.$$eval('.leaflet-control-attribution a', (as) => as.map((a) => new URL(a.href).hostname).join());
    check('DWD: Quellenvermerk auf der Karte ausgeschrieben, jeder Name mit Link', a1 === '© OpenStreetMap, Deutscher Wetterdienst, RainViewer, Open-Meteo' && links === 'www.openstreetmap.org,www.dwd.de,www.rainviewer.com,open-meteo.com', `${a1} | ${links}`);
    await page.click('.map-info');
    const full = await page.waitForSelector('.sheet.show .ri-src', { timeout: 3000 }).then((e) => e.textContent(), () => '');
    check('Ausgeschriebene Quellen im Infoblatt', /Datenbasis: Deutscher Wetterdienst, Rasterdaten bildlich wiedergegeben \(CC\sBY\s4\.0, über Bright Sky\)/.test(full) && /EUMETSAT/.test(full) && /Leaflet/.test(full), full.slice(0, 160));
    await page.click('.sheet-close');
    await page.waitForTimeout(400);
    const frames = await page.evaluate(async () => {
      const r = document.querySelector('.tl'), out = [];
      for (let v = 0; v <= +r.max; v++) {
        r.value = v; r.dispatchEvent(new Event('input', { bubbles: true }));
        out.push({ time: document.querySelector('.tl-time').textContent, kind: document.querySelector('.tl-kind').textContent });
      }
      return out;
    });
    const newest = frames.findIndex((f) => f.kind === 'Radar · neuestes Bild');
    const mins = (t) => { const [h, m] = t.slice(-5).split(':').map(Number); return h * 60 + m; }; // „Sa 23:55“ kurz nach Mitternacht
    const gap = newest > 0 ? (mins(frames[newest].time) - mins(frames[newest - 1].time) + 1440) % 1440 : -1;
    check('DWD: gemessene Bilder alle 5 min, ohne Zwischenbilder', gap === 5 && frames.slice(0, newest).every((f) => f.kind === 'Radar · gemessen'), `${gap} min, ${newest} Bilder`);
    await page.evaluate((v) => { const r = document.querySelector('.tl'); r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); }, newest);
    await page.waitForFunction(() => [...document.querySelectorAll('.radar-tiles canvas.leaflet-tile')].some((c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i]) return true;
      return false;
    }), null, { timeout: 15000 }).then(() => true, () => false).then((ok) => check('DWD: Radarkacheln mit Regen gezeichnet', ok));
    await page.evaluate((v) => { const r = document.querySelector('.tl'); r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); }, newest + 3);
    const nc = await page.waitForFunction(() => { const i = document.querySelector('.nowcast-overlay'); return !!i && i.src.startsWith('blob:') && i.complete && i.naturalWidth > 0; }, null, { timeout: 20000 }).then(() => true, () => false);
    const ncInfo = await page.evaluate(() => ({ kind: document.querySelector('.tl-kind').textContent, img: document.querySelector('.nowcast-overlay')?.src.slice(0, 10), status: document.querySelector('.map-status')?.textContent }));
    check('DWD: Hochrechnung (mit DWD-Vorhersage) sichtbar', nc && ncInfo.kind === 'Hochrechnung' && api.dwdRadarCalls >= 2, JSON.stringify({ ...ncInfo, calls: api.dwdRadarCalls }));
    // herauszoomen (unter DWD_RADAR.minZoom): RainViewer, Quellenangabe wechselt
    await page.click('[data-map="out"]');
    await page.waitForFunction(() => !/Wetterdienst/.test(document.querySelector('.leaflet-control-attribution')?.textContent), null, { timeout: 10000 }).catch(() => {});
    const a2 = await attr();
    check('DWD: herausgezoomt RainViewer', /RainViewer/.test(a2) && !/Wetterdienst/.test(a2), a2);
    allErrors.push(...errors.map((e) => 'DWD-Radar: ' + e));
    await ctx.close();
  }
  // DWD-Radar fällt aus: RainViewer, ohne Fehlermeldung
  if (turn('5b1', 4)) {
    api.dwdRadar = 'fail'; api.dwdRadarCalls = 0;
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 1, name: 'Testort', admin: '', country: '', cc: 'DE', lat: 52.52, lon: 10.34, tz: 'Europe/Berlin' } })));
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE + '#radar');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 }).catch(() => {});
    const st = await page.evaluate(() => ({ attr: document.querySelector('.leaflet-control-attribution')?.textContent || '', status: document.querySelector('.map-status')?.className || '' }));
    check('DWD ausgefallen: Radar von RainViewer, keine Fehlermeldung', /RainViewer/.test(st.attr) && !/Wetterdienst/.test(st.attr) && !/error/.test(st.status), JSON.stringify(st));
    const hint = await page.waitForFunction(() => { const n = document.querySelector('.layer-note'); return !n.hidden && n.textContent === 'DWD-Radar nicht erreichbar' && n.classList.contains('warn'); }, null, { timeout: 10000 }).then(() => true, () => false);
    check('DWD ausgefallen: Hinweis „DWD-Radar nicht erreichbar“, Quellenangabe kurz', hint && st.attr === '© OpenStreetMap, RainViewer, Open-Meteo', JSON.stringify(st.attr));
    await page.click('.map-info');
    const sheet = await page.waitForFunction(() => document.querySelector('.ri-notice')?.textContent || '', null, { timeout: 5000 }).then((h) => h.jsonValue(), () => '');
    check('DWD ausgefallen: Infoblatt nennt den Ersatz', /DWD-Radar gerade nicht erreichbar/.test(sheet) && /Radar von RainViewer \(gröber\)/.test(sheet), sheet);
    allErrors.push(...errors.filter((e) => !/503/.test(e)).map((e) => 'DWD-Ausfall: ' + e));
    api.dwdRadar = false;
    await ctx.close();
  }
  // Radarkacheln fallen aus und kommen wieder: der rote Hinweis verschwindet, sobald wieder Kacheln laden
  if (turn('5b1', 4)) {
    api.rvTiles = 'fail';
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 1, name: 'Testort', admin: '', country: '', cc: 'ES', lat: 40.4, lon: -3.7, tz: 'Europe/Madrid' } })));
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE + '#radar');
    const shown = await page.waitForFunction(() => /Radarbilder konnten nicht geladen/.test(document.querySelector('.map-status')?.textContent || ''),
      null, { timeout: 20000 }).then(() => true, () => false);
    api.rvTiles = false;
    await splashGone(page);
    // Karte verschieben: neue Kacheln laden (wie beim Wechsel an einen anderen Ort)
    const box = await page.locator('#map').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down();
    for (let k = 1; k <= 10; k++) await page.mouse.move(cx - 40 * k, cy, { steps: 2 });
    await page.mouse.up();
    const gone = await page.waitForFunction(() => !/Radarbilder konnten nicht geladen/.test(document.querySelector('.map-status')?.textContent || ''),
      null, { timeout: 20000 }).then(() => true, () => false);
    check('Radarkacheln wieder da: roter Hinweis verschwindet', shown && gone, JSON.stringify({ shown, gone }));
    allErrors.push(...errors.filter((e) => !/503/.test(e)).map((e) => 'Kachelausfall: ' + e));
    await ctx.close();
  }

  // ---------- 5c. Hängender Web Worker: erst Neustart, nach dem zweiten Zeitlimit rechnet der Hauptthread ----------
  if (turn('5c', 9)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    // Worker, der Bilder und Ortsverläufe nie liefert (z. B. vom Browser angehalten)
    await patchFile(ctx, 'js/nowcast-worker.js', '', /self\.onmessage\s*=\s*async\s*\(\{\s*data:\s*m\s*\}\)\s*=>\s*\{/,
      "if (m.type === 'frame' || m.type === 'inter' || m.type === 'series') return console.log('Worker hängt');");
    await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' } })));
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    // Erst vorspulen, wenn ein Worker den Auftrag wirklich hat – vorher läuft kein Zeitlimit
    let stuck = 0;
    page.on('console', (m) => { if (m.text() === 'Worker hängt') stuck++; });
    const stuckAgain = async (n) => { for (let k = 0; k < 150 && stuck <= n; k++) await page.waitForTimeout(100); };
    await page.clock.install();
    await page.goto(BASE + '#radar');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 });
    await page.evaluate(() => { const r = document.querySelector('.tl'); r.value = 24; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await stuckAgain(0);
    await page.waitForTimeout(1500);
    const hung = await page.evaluate(() => !!document.querySelector('.nowcast-overlay')?.src.startsWith('blob:'));
    // Zeitlimit (20 s) abgelaufen: Worker startet neu, hängt wieder; nach dem zweiten Ausfall rechnet der Hauptthread
    const before = stuck;
    await page.clock.fastForward(25000);
    await stuckAgain(before);
    await page.waitForTimeout(1500);
    const again = await page.evaluate(() => !!document.querySelector('.nowcast-overlay')?.src.startsWith('blob:'));
    await page.clock.fastForward(25000);
    await page.waitForFunction(() => { const i = document.querySelector('.nowcast-overlay'); return !!i && i.src.startsWith('blob:') && i.complete && i.naturalWidth > 0; }, null, { timeout: 20000 }).catch(() => {});
    const ok = await page.evaluate(() => ({ img: !!document.querySelector('.nowcast-overlay')?.src.startsWith('blob:'), kind: document.querySelector('.tl-kind').textContent }));
    check('Hängender Worker: nach zwei Zeitlimits erscheint die Hochrechnung trotzdem (Hauptthread)', !hung && !again && ok.img && ok.kind === 'Hochrechnung', JSON.stringify({ hung, again, ...ok }));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Hängender Worker: ' + e));
    await ctx.close();
  }

  // ---------- 5c1. Lückenhafte Vorhersage (fehlende Werte, kein „jetzt“, nur drei Tage): alle Ansichten bleiben bedienbar ----------
  if (turn('5c1', 3)) {
    api.scenario = 'gaps';
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 77, name: 'Lückenhausen', admin: '', country: 'Deutschland', cc: 'DE', lat: 51.1, lon: 9.2, tz: 'Europe/Berlin' } })));
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE + '#heute');
    await page.waitForSelector('#view-heute .hero', { timeout: 15000 });
    const heute = await page.evaluate(() => ({ err: !!document.querySelector('#view-heute .error-card'), nan: /NaN|undefined|null/.test(document.querySelector('#view-heute').textContent) }));
    await page.goto(BASE + '#vorschau');
    await page.waitForSelector('.day-row', { timeout: 15000 });
    const days = (await page.$$('.day-row')).length;
    await page.click('.day-row >> nth=1');
    await page.waitForTimeout(600);
    const vorschau = await page.evaluate(() => /NaN|undefined/.test(document.querySelector('#view-vorschau').textContent + (document.querySelector('.sheet')?.textContent || '')));
    await page.goto(BASE + '#orte');
    await page.waitForTimeout(800);
    check('Lückenhafte Vorhersage: Heute und Vorschau ohne Fehlerkarte und ohne „NaN“/„undefined“', !heute.err && !heute.nan && !vorschau && days === 3, JSON.stringify({ ...heute, vorschau, days }));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Lückenhaft: ' + e));
    await ctx.close();
    api.scenario = 'normal';
  }

  // ---------- 5d0. Messwert-Anpassung: aktuelle Temperatur der nächsten DWD-Station ----------
  if (turn('5d0', 12)) {
    // Der Abschnitt vergleicht „jetzt“ über mehrere Starts: Nicht über den Stundenwechsel laufen lassen (dann gilt der Wert der nächsten Stunde)
    const left = 3600 - (Date.now() / 1000) % 3600;
    if (left < 45) await new Promise((res) => setTimeout(res, (left + 1) * 1000));
    const heroTemp = async (station) => {
      api.station = station;
      const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
      await routeApis(ctx);
      await ctx.addInitScript(() => {
        const berlin = { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' };
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: berlin }));
        localStorage.setItem('rr:v1:favorites', JSON.stringify([berlin]));
      });
      const page = await ctx.newPage();
      const errors = []; watch(page, errors);
      await page.goto(BASE + '#heute');
      await page.waitForSelector('#view-heute .hero-temp', { timeout: 15000 });
      await page.waitForTimeout(800);
      const num = (e) => parseInt(e.textContent.replace('−', '-'), 10);
      const t = await page.$eval('#view-heute .hero-temp', num);
      // Favoritenliste: dieselbe angeglichene Temperatur wie der Hero
      await page.click('.tabbar a[data-view="orte"]');
      await page.waitForSelector('#fav-list .row-temp');
      const fav = await page.$eval('#fav-list .row-temp', num);
      allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Station: ' + e));
      await ctx.close();
      return { t, fav };
    };
    const { t: plain } = await heroTemp(null);
    // Station misst 30 °C (weit über der Vorhersage): Anpassung gedeckelt auf +5 °C
    const { t: warm, fav: warmFav } = await heroTemp(() => ({ weather: { timestamp: new Date().toISOString(), temperature: 30, source_id: 9 },
      sources: [{ id: 9, station_name: 'BERLIN-TEMPELHOF', distance: 4000, height: 48, observation_type: 'synop' }] }));
    // Station zu weit weg: keine Anpassung
    const { t: far } = await heroTemp(() => ({ weather: { timestamp: new Date().toISOString(), temperature: 30, source_id: 9 },
      sources: [{ id: 9, station_name: 'WEIT WEG', distance: 40000, height: 48, observation_type: 'synop' }] }));
    // Offene Favoritenliste: erst die Kurzwerte, nach dem Vorladen von selbst dasselbe wie in „Heute“
    const open = await (async () => {
      api.station = () => ({ weather: { timestamp: new Date().toISOString(), temperature: 30, source_id: 9 }, sources: [{ id: 9, station_name: 'BERLIN-TEMPELHOF', distance: 4000, height: 48, observation_type: 'synop' }] });
      const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
      await routeApis(ctx);
      await ctx.addInitScript(() => {
        const berlin = { id: 2950159, name: 'Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' };
        localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { ...berlin, id: 2, name: 'Tokio', cc: 'JP', lat: 35.69, lon: 139.69 } }));
        localStorage.setItem('rr:v1:favorites', JSON.stringify([berlin]));
      });
      const page = await ctx.newPage(), errors = []; watch(page, errors);
      await page.goto(BASE + '#orte');
      const temp = () => page.$eval('#fav-list .row-temp', (e) => parseInt(e.textContent.replace('−', '-'), 10));
      await page.waitForSelector('#fav-list .row-temp');
      const seen = [await temp()];
      for (let i = 0; i < 60 && seen.at(-1) !== warm; i++) { await page.waitForTimeout(250); const t = await temp(); if (t !== seen.at(-1)) seen.push(t); }
      allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Offene Liste: ' + e));
      await ctx.close();
      return seen;
    })();
    api.station = null;
    check('Orte: die offene Favoritenliste übernimmt nach dem Vorladen von selbst die Werte von „Heute“', open.at(-1) === warm, `${open.join(' → ')} / ${warm}`);
    check('Messwert-Anpassung: nahe Station hebt „jetzt“ (gedeckelt auf +5 °C), ferne Station zählt nicht', warm - plain === 5 && far === plain, `${plain} / ${warm} / ${far}`);
    check('Messwert-Anpassung: Favoritenliste zeigt dieselbe Temperatur wie der Hero', warmFav === warm, `${warmFav} / ${warm}`);
  }

  // ---------- 5d0b. Zweig „data“: Satellitenkacheln statt Geodienst, MOSMIX von dort, Messwert von dort, wenn Bright Sky ausfällt ----------
  if (turn('5d0b', 10)) {
    api.daten = true; api.datenCalls = []; api.sat = 0; api.satCaps = 0;
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    const bright = [];
    await ctx.route(/https:\/\/api\.brightsky\.dev\/(weather|current_weather)\?/, (route) => { bright.push(route.request().url()); return route.fulfill({ status: 503, contentType: 'application/json', headers: CORS, body: '{}' }); });
    await ctx.addInitScript(() => {
      localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: '', country: '', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' } }));
      localStorage.setItem('rr:v1:mapLayers', JSON.stringify({ rain: true, cloud: true }));
    });
    const page = await ctx.newPage(), errors = []; watch(page, errors);
    await page.goto(BASE + '#heute');
    await page.waitForSelector('#view-heute .hero-temp', { timeout: 15000 });
    // Messwert 30 °C, MOSMIX 30 °C: beide heben „jetzt“ über die Vorhersage (mock: rund 20 °C)
    for (let i = 0; i < 40 && !['mosmix/52_13.json', 'obs/52_13.json'].every((f) => api.datenCalls.includes(f)); i++) await page.waitForTimeout(250);
    check('Zweig „data“: MOSMIX und – Bright Sky ist weg – der Messwert von dort', api.datenCalls.includes('mosmix/52_13.json') && api.datenCalls.includes('obs/52_13.json')
      && !bright.some((u) => /\/weather\?/.test(u) && Date.parse(new URL(u).searchParams.get('last_date')) > Date.now() + 864e5), JSON.stringify([...new Set(api.datenCalls)].filter((f) => !/jpg/.test(f))));
    await page.click('.tabbar a[data-view="radar"]');
    const shown = await page.waitForFunction(() => /^Wolken: Satellit \d\d:\d\d/.test(document.querySelector('.layer-note')?.textContent || '')
      && document.querySelector('.cloud-overlay')?.naturalWidth > 1, null, { timeout: 20000 }).then(() => true, () => false);
    const tiles = api.datenCalls.filter((f) => /jpg$/.test(f));
    check('Zweig „data“: Wolken aus fertigen Kacheln einer Zoomstufe, kein Abruf beim Geodienst', shown && tiles.length >= 1 && tiles.length <= 25 && new Set(tiles).size === tiles.length
      && new Set(tiles.map((f) => f.split('/').slice(1, 3).join())).size === 1 && api.sat === 0 && api.satCaps === 0, JSON.stringify({ shown, tiles: tiles.length, wms: api.sat }));
    await page.screenshot({ path: path.join(OUT, '05d0b-wolken-kacheln.png') });
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked|503/.test(e)).map((e) => 'Zweig data: ' + e));
    await ctx.close();
    api.daten = false;
  }

  // ---------- 5d1. Info → Datenschutz: Daten auf diesem Gerät löschen ----------
  if (turn('5d1', 2)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    await ctx.addInitScript(() => {
      if (sessionStorage.getItem('seeded')) return; // nach dem Neustart nicht wieder befüllen
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('rr:v1:favorites', JSON.stringify([{ id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' }]));
      localStorage.setItem('rr:v1:settings', JSON.stringify({ theme: 'dark' }));
    });
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE + '#orte');
    await page.waitForSelector('[data-action="pick-fav"]');
    // Eine andere App unter derselben Adresse (…github.io/andere-app/) teilt sich mit dieser alle Speicher des Browsers
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      localStorage.setItem('andere-app', 'bleibt');
      await new Promise((ok, no) => { const q = indexedDB.open('andere-app'); q.onsuccess = () => { q.result.close(); ok(); }; q.onerror = no; });
      for (const c of ['andere-app-v1', 'rr-sat', 'rr-radar-tiles']) await (await caches.open(c)).put('./marke', new Response('x'));
      await navigator.serviceWorker.register('/andere-app/sw.js');
    });
    const stores = () => page.evaluate(async () => ({ ls: localStorage.getItem('andere-app'), idb: (await indexedDB.databases()).map((d) => d.name).sort(),
      marks: (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).match('./marke')) && k))).filter(Boolean).sort(),
      caches: (await caches.keys()).sort(), sw: (await navigator.serviceWorker.getRegistrations()).map((x) => new URL(x.scope).pathname).sort() }));
    const full = await stores();
    const favBefore = (await page.$$('[data-action="pick-fav"]')).length;
    await openSettings(page, 'daten');
    await page.click('[data-action="wipe-ask"]');
    const asking = await page.evaluate(() => !document.querySelector('.wipe-confirm').hidden && document.querySelector('.wipe-ask').hidden);
    await page.click('[data-action="wipe-cancel"]');
    const back = await page.evaluate(() => document.querySelector('.wipe-confirm').hidden && !document.querySelector('.wipe-ask').hidden);
    await page.click('[data-action="wipe-ask"]');
    await Promise.all([page.waitForNavigation(), page.click('[data-action="wipe"]')]);
    await page.waitForSelector('.start-sheet, #fav-list', { state: 'attached' });
    const after = await page.evaluate(() => ({ favs: document.querySelectorAll('[data-action="pick-fav"]').length,
      favKey: localStorage.getItem('rr:v1:favorites'), theme: (JSON.parse(localStorage.getItem('rr:v1:settings') || '{}').theme) || 'system' }));
    check('Datenschutz: „Daten auf diesem Gerät löschen“ fragt nach, Abbrechen geht zurück, Löschen leert Favoriten und Einstellungen',
      favBefore === 1 && asking && back && after.favs === 0 && !after.favKey && after.theme !== 'dark', JSON.stringify({ favBefore, asking, back, ...after }));
    const kept = await stores(); // nach dem Neustart legt die App ihre eigenen Speicher neu an
    // ohne Neustart: Was bleibt übrig?
    await page.evaluate(async () => { await navigator.serviceWorker.ready; await (await import('./js/state.js')).wipeDevice(); });
    const left = await stores();
    check('Datenschutz: Löschen entfernt nur Rainbow Radar, eine andere App unter derselben Adresse behält alles',
      full.marks.join() === 'andere-app-v1,rr-radar-tiles,rr-sat' && full.sw.join() === '/andere-app/,/rainbow-radar/' && full.idb.includes('rr:v1:daten')
      && kept.ls === 'bleibt' && kept.marks.join() === 'andere-app-v1' && kept.sw.includes('/andere-app/')
      && left.ls === 'bleibt' && left.idb.join() === 'andere-app' && left.caches.join() === 'andere-app-v1' && left.sw.join() === '/andere-app/', JSON.stringify({ full, kept, left }));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Löschen: ' + e));
    await ctx.close();
  }

  // ---------- 5d2. Ensemble (oberster Favorit): Symbol, Menge und Spanne der Menge ab 50 % Risiko, darunter 0 mm; eine Prozentzahl ----------
  if (turn('5d2', 4)) {
    api.ensemble = true; api.ensembleCalls = 0;
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await ctx.addInitScript(() => {
      const berlin = { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' };
      localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: berlin }));
      localStorage.setItem('rr:v1:favorites', JSON.stringify([berlin]));
    });
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    // solange das Ensemble unterwegs ist, steht ab übermorgen „wird abgeglichen“ – danach das Urteil
    let release;
    api.ensembleHold = new Promise((ok) => { release = ok; });
    await page.goto(BASE + '#vorschau');
    await page.waitForSelector('.day-row', { timeout: 15000 });
    const waiting = () => page.$$eval('.day-row', (rs) => rs.map((r, i) => (r.querySelector('.conf-wait') ? i : -1)).filter((i) => i >= 0));
    await page.waitForFunction(() => document.querySelector('.day-row .conf-wait'), null, { timeout: 5000 }).catch(() => {});
    const w0 = await waiting(), rows = await page.$$eval('.day-row', (r) => r.length);
    await page.screenshot({ path: path.join(OUT, '05d2-wird-abgeglichen.png') });
    api.ensembleHold = null; release();
    await page.waitForFunction(() => !document.querySelector('.day-row .conf-wait'), null, { timeout: 10000 }).catch(() => {});
    const w1 = await waiting();
    check('Vorschau: ab übermorgen „wird abgeglichen“, bis das Ensemble da ist', w0.length === rows - 2 && w0[0] === 2 && w1.length === 0, JSON.stringify({ w0, w1 }));
    await page.waitForTimeout(1500);
    await page.click('.day-row >> nth=2');
    await page.waitForSelector('.sheet.show .unc-note');
    const days = [];
    for (let k = 2; k < 8; k++) {
      await page.waitForTimeout(150);
      days.push(await page.evaluate(() => {
        const s = document.querySelector('.sheet');
        const spans = [...s.querySelectorAll('.unc-note > span')].map((e) => e.textContent.trim());
        const tile = [...s.querySelectorAll('.tile')].find((e) => e.querySelector('.tile-title').textContent === 'Niederschlag');
        return { title: s.querySelector('.sheet-title').textContent, cond: s.querySelector('.dh-cond').textContent,
          line: spans.at(-1), segs: [...s.querySelectorAll('.seg-cell .sc-rain')].map((e) => parseInt(e.textContent, 10) || 0), big: tile.querySelector('.tile-big').textContent.replace(/\s+/g, ' ').trim(),
          foot: tile.querySelector('.tile-foot')?.innerText.trim() || '', open: s.querySelector('.chart-note')?.textContent || '' };
      }));
      await page.click('.sheet [data-nav="1"]');
    }
    const wetWord = /regen|schnee|niesel|schauer|gewitter|graupel/i;
    const bad = days.filter((d) => {
      const wet = wetWord.test(d.cond), night = /^Nur nachts/.test(d.foot), pop = parseInt((/(\d+)\s%/.exec(d.foot) || [])[1], 10);
      if (/%/.test(d.line + d.big) || !(pop >= 0) || wet !== pop >= 50 || !/^0 mm/.test(d.big) !== (wet || night) || wet !== /Niederschlag/.test(d.line)) return true;
      if (!/^(0 mm|[\d,]+ mm \/ ~\d+ Std\.)$/.test(d.big) || (d.open && !/wahrscheinlich, Uhrzeit unsicher$/.test(d.open))) return true; // Dauer ab morgen immer ungefähr
      return d.segs.length !== 4 || Math.max(...d.segs.slice(1)) > pop; // Tag nie unter seinen Abschnitten (ohne Nacht)
    });
    check('Ensemble: ab Tag 3 Symbol, Menge und Spanne der Menge ab 50 % Risiko, darunter 0 mm; eine Prozentzahl, nie kleiner als die der Abschnitte',
      api.ensembleCalls >= 1 && days.length === 6 && !bad.length && days.some((d) => wetWord.test(d.cond)) && days.some((d) => !wetWord.test(d.cond)),
      JSON.stringify(bad.length ? bad : days.map((d) => `${d.cond} | ${d.big} | ${d.foot} | ${d.line}`)));
    await page.screenshot({ path: path.join(OUT, '45-ensemble-detail.png') });
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Ensemble: ' + e));
    await ctx.close();
    api.ensemble = false;
  }

  // ---------- 5d3. Heute ab jetzt: immer „noch“, darunter „Bisher“; ab morgen ungefähre Dauer; Böen weit voraus nur grob ----------
  if (turn('5d3', 11)) {
    const sim = Date.parse('2026-12-12T18:05:00Z'), errors = []; // die Testdaten rechnen an diesem Ort in UTC
    api.now = () => Math.floor(sim / 1000);
    // Heute 8 bis 11 Uhr je gone mm, dazu rest mm in der Stunde bis at Uhr, morgen 8 bis 11 Uhr je 3 mm (Open-Meteo stempelt das Ende der Stunde)
    const rainy = (rest, gone, at) => (raw) => raw.hourly.time.forEach((t, k) => {
      const h = (t - raw.daily.time[0]) / 3600, mm = h > 8 && h <= 11 ? gone : h === at ? rest : h > 32 && h <= 35 ? 3 : 0, H = raw.hourly;
      H.precipitation[k] = mm; H.snowfall[k] = 0; H.weather_code[k] = mm ? 63 : 3; H.cloud_cover[k] = 100; H.precipitation_probability[k] = mm ? 80 : 10; H.temperature_2m[k] = 8; H.wind_gusts_10m[k] = 47;
    });
    const look = async (rest, gone = 3, at = 22) => {
      const edit = rainy(rest, gone, at);
      api.edit = (raw) => { edit(raw); if (at === 19 && raw.current) Object.assign(raw.current, { precipitation: rest, weather_code: 63, cloud_cover: 100 }); }; // bis 19 Uhr: es regnet gerade
      const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
      await routeApis(ctx);
      await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 78, name: 'Regenhausen', admin: '', country: 'Deutschland', cc: 'DE', lat: 51.3, lon: 9.4, tz: 'Europe/Berlin' } })));
      const page = await ctx.newPage();
      watch(page, errors);
      await page.clock.install({ time: sim });
      await page.goto(BASE + '#vorschau');
      await page.waitForSelector('.day-row', { timeout: 15000 });
      await page.waitForTimeout(600);
      const aria = await page.$eval('.day-row', (e) => e.getAttribute('aria-label') || e.textContent);
      await page.click('.day-row >> nth=0');
      await page.waitForSelector('.sheet.show .tiles');
      const read = () => page.evaluate(() => {
        const s = document.querySelector('.sheet'), t = (name) => [...s.querySelectorAll('.tile')].find((e) => e.querySelector('.tile-title').textContent === name), text = (e) => e.innerText.replace(/\u00a0/g, ' ').replace(/[ ]+/g, ' ').trim();
        return { cond: s.querySelector('.dh-cond').textContent, big: text(t('Niederschlag').querySelector('.tile-big')), foot: text(t('Niederschlag').querySelector('.tile-foot')), wind: text(s.querySelector('.day-tiles .ws-n p:last-child')).replace(/\s+/g, ' '), gust: text(s.querySelector('.sc-gust')) };
      });
      const today = await read(), next = async () => { await page.click('.sheet [data-nav="1"]'); await page.waitForTimeout(60); };
      await next();
      const tomorrow = await read();
      for (let k = 1; k < 6; k++) await next();
      const late = await read();
      await ctx.close();
      return { aria, today, tomorrow, late };
    };
    const more = await look(0.6), over = await look(0), first = await look(0.6, 0), wetNow = await look(0.6, 0, 19);
    check('Heute 18 Uhr, noch Regen erwartet: groß der Rest, darunter das Gefallene', more.today.big === '0,6 mm noch' && more.today.foot === 'Risiko: 80 %\nBisher: 9,0 mm' && /Regen/.test(more.today.cond) && /noch 0,6 mm Niederschlag/.test(more.aria), JSON.stringify(more));
    check('Heute 18 Uhr, Regen vorbei: „0 mm noch“, Symbol und Risiko ohne den gefallenen Regen', over.today.big === '0 mm noch' && over.today.foot === 'Risiko: 10 %\nBisher: 9,0 mm' && over.today.cond === 'Bedeckt' && !/Niederschlag/.test(over.aria), JSON.stringify(over));
    check('Heute noch nichts gefallen: dieselbe Kachel mit „Bisher: 0 mm“, außer es regnet gerade; ab morgen Dauer mit „~“',
      first.today.big === '0,6 mm noch' && first.today.foot === 'Risiko: 80 %\nBisher: 0 mm' && /Regen/.test(wetNow.today.cond) && / mm noch$/.test(wetNow.today.big) && /^Risiko: \d+ %$/.test(wetNow.today.foot) && first.tomorrow.big === '9,0 mm / ~3 Std.' && first.tomorrow.foot === 'Risiko: 80 %',
      JSON.stringify([first.today, wetNow.today, first.tomorrow]));
    check('Böen ab Tag 6 gerundet mit „~“, vorher genau', more.today.wind === '47 km/h Böen' && more.late.wind === '~50 km/h Böen' && more.today.gust === 'Böen 47' && more.late.gust === 'Böen ~50', JSON.stringify([more.today.wind, more.late.wind, more.late.gust]));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Heute ab jetzt: ' + e));
    api.edit = null; api.now = null;
  }

  // ---------- 5d4. Open-Meteo fällt aus: vereinfachte Vorhersage des DWD, danach wieder die normale; Zusatzdaten überleben den Neustart ----------
  if (turn('5d4', 8)) {
    api.fail = '429'; api.bright = true; api.daten = true; api.datenCalls = [];
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: '', country: '', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' } })));
    const page = await ctx.newPage(), errors = []; watch(page, errors);
    await page.goto(BASE + '#heute');
    await page.waitForSelector('#view-heute .hero-temp', { timeout: 15000 });
    const note = await page.textContent('#view-heute .status-line') + ' ' + await page.textContent('#view-heute .status-msg');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, '05d4-vereinfacht-heute.png') });
    await page.click('.tabbar a[data-view="vorschau"]');
    await page.waitForSelector('.day-row');
    const fc = await page.evaluate(() => ({ h1: document.querySelector('#vorschau-title').textContent, rows: document.querySelectorAll('.day-row').length, wait: document.querySelectorAll('.conf-wait').length,
      badge: document.querySelector('#view-vorschau .badge')?.textContent.trim(), wide: document.documentElement.scrollWidth > innerWidth }));
    await page.screenshot({ path: path.join(OUT, '05d4-vereinfacht-vorschau.png') });
    check('Open-Meteo weg: vereinfachte Vorhersage des DWD, in Heute und Vorschau so beschriftet', /Vereinfacht/.test(note) && /BERLIN-ALEX\. \(1 km entfernt\), 11 Tage/.test(note)
      && fc.h1 === '11-Tage-Vorschau' && fc.rows === 11 && fc.wait === 0 && fc.badge === 'Vereinfacht' && !fc.wide, JSON.stringify({ note, ...fc }));
    await page.click('.day-row >> nth=1');
    await page.waitForSelector('.sheet.show .tile');
    check('Vereinfacht: Tagesdetail mit Sonnenzeiten, UV leer', (await page.$$eval('.sheet .sun-t b', (e) => e.map((x) => x.textContent).join())).match(/^\d\d:\d\d,\d\d:\d\d$/) && await page.textContent('.sheet [aria-labelledby="d-uv"] .tile-big') === '–' && !/NaN|undefined|null/.test(await page.textContent('.sheet')), (await page.innerText('.sheet .day-tiles')).replace(/\n+/g, ' | '));
    await page.evaluate(() => document.querySelector('.day-tiles').scrollIntoView());
    await page.screenshot({ path: path.join(OUT, '05d4-vereinfacht-tag.png') });
    await page.keyboard.press('Escape');
    // Orte: der gewählte Ort wie „Heute“; der zweite ohne junge Werte bleibt leer, statt drei Tage alte zu zeigen
    await page.evaluate(async () => {
      const S = await import('./js/state.js');
      const p = S.currentPlace(), q = { ...p, id: 2, name: 'Hamburg', lat: 53.55073, lon: 9.99302 };
      const old = { temp: 44, code: 95, isDay: true, cloud: 100 }, keys = [p, q].map(S.placeKey);
      S.addFavorite(p); S.addFavorite(q);
      S.storage.write('favcur', { ids: S.getFavorites().map(S.placeKey).join('|'), at: Date.now() - 3 * 864e5, map: Object.fromEntries(keys.map((k) => [k, old])) });
    });
    const heroNow = (await page.textContent('#view-heute .hero-temp')).trim();
    await page.click('.tabbar a[data-view="orte"]');
    await page.waitForTimeout(1500);
    const favTemps = Object.fromEntries(await page.$$eval('#fav-list .row-main', (l) => l.map((e) => [e.querySelector('.row-title').firstChild.textContent.trim(), e.querySelector('.row-temp')?.textContent.trim() ?? ''])));
    check('Ersatz-Vorhersage: Favorit wie „Heute“, alte Werte anderer Orte nicht als „jetzt“', favTemps.Berlin === heroNow && favTemps.Hamburg === '', JSON.stringify({ heroNow, favTemps }));
    api.fail = null;
    await page.click('.tabbar a[data-view="heute"]');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => !document.querySelector('#view-heute .badge-offline'), null, { timeout: 10000 }).catch(() => {});
    check('Open-Meteo wieder da: normale Vorhersage ohne Hinweis', !(await page.$('#view-heute .badge-offline')) && !!(await page.$('#view-heute .hero-temp')));
    // MOSMIX hebt „jetzt“ (Zweig „data“: 30 °C); nach einem Neustart ohne diese Quellen gilt der gespeicherte Stand
    await page.waitForTimeout(1500);
    const temp = () => page.textContent('#view-heute .hero-temp').then((t) => t.trim());
    const before = await temp();
    await page.evaluate(async () => { await (await import('./js/state.js')).storeFlush(); });
    api.daten = false; api.datenCalls = [];
    await ctx.route(/https:\/\/api\.brightsky\.dev\/(weather|current_weather)\?/, (route) => route.abort());
    await page.reload();
    await page.waitForSelector('#view-heute .hero-temp');
    const after = await temp();
    check('Neustart ohne Bright Sky und Zweig „data“: dieselbe Temperatur aus dem Speicher', before === after && !api.datenCalls.some((f) => /mosmix/.test(f)), `${before} / ${after}`);
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked|429|404|ERR_FAILED|Failed to load/.test(e)).map((e) => 'Ausfall: ' + e));
    await ctx.close();
    api.bright = false;
  }

  // ---------- 5e. Fehler beim Zeichnen einer Ansicht: Fehlerkarte statt eingefrorener App, die übrigen Ansichten laufen ----------
  if (turn('5e', 1)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await patchFile(ctx, 'js/ui-forecast.js', 'js/app.js', /function renderForecast\([^)]*\)\s*\{/, "throw new Error('Absichtlich kaputt');");
    await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' } })));
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE + '#vorschau');
    await page.waitForSelector('#view-vorschau .error-card', { timeout: 15000 });
    const msg = await page.textContent('#view-vorschau .error-card p');
    await page.click('.tabbar a[data-view="heute"]');
    await page.waitForSelector('#view-heute .hero', { timeout: 15000 });
    check('Fehler beim Zeichnen: Fehlerkarte in der Ansicht, Heute funktioniert weiter, Fehler in der Konsole gemeldet',
      msg.includes('nicht angezeigt') && errors.some((e) => /Absichtlich kaputt/.test(e)), msg);
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked|Absichtlich kaputt/.test(e)).map((e) => 'Zeichenfehler: ' + e));
    await ctx.close();
  }

  // ---------- 5f. App bleibt offen: gesteuerte Uhr über Mitternacht, erst ohne, dann mit Netz ----------
  if (turn('5f', 85)) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' } })));
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    let sim = Date.parse('2026-12-12T21:20:00+01:00');
    api.now = () => Math.floor(sim / 1000);
    await page.clock.install({ time: sim });
    // In Schritten von fünf Minuten vorspulen: Die Zeitgeber der App laufen weiter (je Schritt höchstens einmal). runFor spielt
    // dagegen jedes einzelne Bild (60 je Sekunde) nach – je Stunde rund 10 s Rechenzeit ohne zusätzliche Aussage
    const forward = async (ms) => { for (let m = 0; m < ms; m += 300e3) { sim += 300e3; await page.clock.fastForward(300e3); } await page.waitForTimeout(800); };
    const strip = () => page.$$eval('.hourly .hr-btn', (b) => b.slice(0, 2).map((x) => [+x.dataset.hour, x.querySelector('.hr-t').textContent]));
    const days = async () => { await page.waitForSelector('.day-row'); return page.$$eval('.day-row', (r) => r.slice(0, 2).map((x) => x.querySelector('.dr-name').textContent + ' ' + x.querySelector('.dr-date').textContent)); };
    await page.goto(BASE + '#heute');
    await page.waitForSelector('.hero-temp');
    const s0 = await strip();
    check('Uhr: Stundenleiste beginnt mit Jetzt, dann 22 Uhr', s0[0][1] === 'Jetzt' && s0[1][1] === '22 Uhr', JSON.stringify(s0));
    // ohne Netz eine Stunde weiter: dieselben Daten, die Leiste rückt trotzdem vor
    api.fail = 'net';
    await forward(3600e3);
    const s1 = await strip();
    check('Uhr: ohne Netz rückt die Stundenleiste nach einer Stunde vor', s1[0][0] === s0[0][0] + 1 && s1[1][1] === '23 Uhr', JSON.stringify(s1));
    // wieder mit Netz zwei Stunden weiter (00:20): neue Vorhersage, Leiste und Vorschau beim neuen Tag
    api.fail = null;
    const calls = api.forecast;
    await forward(2 * 3600e3);
    await page.waitForFunction(() => document.querySelectorAll('.hourly .hr-t')[1]?.textContent === '01 Uhr', null, { timeout: 5000 }).catch(() => {});
    const s2 = await strip();
    check('Uhr: bleibt die App offen, holt sie eine neue Vorhersage', api.forecast > calls, `${calls} → ${api.forecast}`);
    check('Uhr: nach Mitternacht Jetzt, dann 01 Uhr', s2[0][1] === 'Jetzt' && s2[1][1] === '01 Uhr', JSON.stringify(s2));
    await page.click('.tabbar a[data-view="vorschau"]');
    const d2 = await days();
    check('Uhr: nach Mitternacht beginnt die Vorschau mit Heute, 13. Dezember', d2[0] === 'Heute 13.' && d2[1] === 'Mo 14.', d2.join(' | '));
    // ohne neue Daten: nur die Uhr springt über Mitternacht, die erste Zeile bleibt trotzdem „Heute“ mit dem richtigen Datum
    api.fail = 'net';
    sim += 24 * 3600e3;
    await page.clock.fastForward(24 * 3600e3); // springen statt 24 Stunden Zeitgeber abspielen (sonst über 3 min)
    await page.waitForTimeout(800);
    await page.click('.tabbar a[data-view="heute"]');
    await page.click('.tabbar a[data-view="vorschau"]');
    const d3 = await days();
    check('Uhr: ohne Netz nach einem Tag: Vorschau nennt den 13. nicht mehr Heute', !/^Heute 13\./.test(d3[0]) && d3.some((t) => t === 'Heute 14.'), d3.join(' | '));
    api.fail = null; api.now = null;
    allErrors.push(...errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|net::|Service Worker registration blocked/.test(e)).map((e) => 'Uhr: ' + e));
    await ctx.close();
  }

  // ---------- 5g. Startbild, Ziehen zum Aktualisieren, Aufbau von Diagramm und Favoritenliste ----------
  if (turn('5g', 25)) {
    const place = (id, name, lat, lon, cc) => ({ id, name, admin: '', country: '', cc, lat, lon, tz: 'Europe/Berlin' });
    const favs = [place(2950159, 'Berlin', 52.52437, 13.41053, 'DE'), place(2, 'Madrid', 40.4, -3.7, 'ES'), place(3, 'Oslo', 59.91, 10.75, 'NO')];
    const open = async (opts = {}) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light', locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block', ...opts });
      await routeApis(ctx);
      await ctx.addInitScript((f) => {
        if (!localStorage.getItem('rr:v1:selection')) { localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: f[0] })); localStorage.setItem('rr:v1:favorites', JSON.stringify(f)); }
      }, favs);
      const page = await ctx.newPage();
      const errors = []; watch(page, errors);
      const requests = [];
      page.on('request', (r) => requests.push({ url: r.url(), at: Date.now() }));
      page.on('requestfinished', (r) => { const q = requests.find((x) => x.url === r.url() && !x.done); if (q) q.done = Date.now(); });
      await page.goto(BASE);
      return { ctx, page, errors, requests };
    };
    const tab = (page, v) => page.click(`.tabbar a[data-view="${v}"]`);
    const { ctx, page, errors, requests } = await open();
    const bar = () => page.$eval('meta[name="theme-color"]', (m) => m.content);
    const start = await page.evaluate(() => { const e = document.querySelector('#splash'); return { on: !!e && getComputedStyle(e).display !== 'none', t: performance.now() }; });
    check('Startbild: beim Öffnen zu sehen, Leiste im selben Blau', start.on && await bar() === '#0f1d3f', JSON.stringify(start));
    await splashGone(page);
    const goneAt = await page.evaluate(() => performance.now());
    check('Startbild: nach höchstens 3,25 s weg, darunter ist die App fertig, Leiste wieder in der Farbe der Seite', goneAt < 3250 && await page.isVisible('.hero-temp') && await bar() === '#eceef1', `${Math.round(goneAt)} ms, ${await bar()}`);
    // Favoriten: Sammelabfrage erst nach „Regen in X Minuten“
    const isBulk = (r) => /\/v1\/forecast\?latitude=[^&]*(,|%2C)/i.test(r.url); // nicht die Höhen rund um den Ort (/v1/elevation)
    for (let i = 0; i < 60 && !requests.some(isBulk); i++) await page.waitForTimeout(100);
    const bulk = requests.find(isBulk), radar = requests.find((r) => /brightsky\.dev\/radar|weather-maps\.json/.test(r.url));
    check('Favoriten: Werte kommen schon im Hintergrund, aber erst nach dem Radar für „Regen in X Minuten“', bulk && radar?.done && bulk.at >= radar.done, bulk && radar && `${radar.done - radar.at} ms Radar, Liste ${bulk.at - radar.done} ms danach`);
    // Favoritenliste: Himmel je Ort, nur beim ersten Mal von links nach rechts
    const rows = () => page.$$eval('#fav-list .row-wrap', (l) => l.map((e) => ({ sky: [...e.classList].filter((c) => /^(on|sky)-/.test(c)).join(' '), fill: e.classList.contains('filling'),
      bg: e.querySelector('.row-sky') && getComputedStyle(e.querySelector('.row-sky')).backgroundImage })));
    const hero = await page.$eval('.hero', (e) => ({ sky: [...e.classList].filter((c) => /^(on|sky)-/.test(c)).join(' '), bg: getComputedStyle(e).backgroundImage }));
    await tab(page, 'orte');
    await page.waitForSelector('#fav-list .row-temp');
    const r1 = await rows();
    check('Orte: beim ersten Mal füllt sich jede Zeile', r1.length === 3 && r1.every((r) => r.fill && r.sky), JSON.stringify(r1.map((r) => [r.sky, r.fill])));
    check('Orte: Himmel des gewählten Orts genau wie im Wetterkopf', r1[0].sky === hero.sky && r1[0].bg === hero.bg && /gradient/.test(hero.bg), `${r1[0].sky} / ${hero.sky}`);
    const swap = async () => { await tab(page, 'heute'); await tab(page, 'orte'); await page.waitForSelector('#fav-list .row-temp'); };
    await swap();
    const r2 = await rows();
    check('Orte: danach steht der Himmel einfach da', r2.every((r) => !r.fill && r.sky), JSON.stringify(r2.map((r) => r.fill)));
    await page.evaluate(async (p) => { (await import('./js/state.js')).addFavorite(p); }, place(4, 'Rom', 41.9, 12.5, 'IT'));
    await page.waitForFunction(() => document.querySelectorAll('#fav-list .has-sky').length === 4, null, { timeout: 8000 }).catch(() => {});
    const r3 = await rows();
    check('Orte: neuer Favorit – nur seine Zeile füllt sich', r3.length === 4 && r3.filter((r) => r.fill).length === 1, JSON.stringify(r3.map((r) => [r.sky, r.fill])));
    // Diagramm: baut sich nur beim ersten Mal auf, auch nach dem Aktualisieren nicht erneut
    const building = () => page.$eval('#daychart', (e) => !!e.querySelector('.dc-curves[clip-path]'));
    await tab(page, 'vorschau');
    const b1 = await building();
    await page.waitForTimeout(700);
    const mid = await page.$eval('#daychart', (e) => ({ w: +e.querySelector('clipPath rect').getAttribute('width'), all: e.clientWidth }));
    await page.waitForFunction(() => !document.querySelector('.dc-curves[clip-path]'), null, { timeout: 5000 }).catch(() => {});
    check('Vorschau: Diagramm baut sich von links nach rechts auf und steht dann', b1 && mid.w > 0 && mid.w < mid.all && !(await building()), JSON.stringify(mid));
    await tab(page, 'heute'); await tab(page, 'vorschau');
    check('Vorschau: beim zweiten Öffnen steht das Diagramm sofort', !(await building()));
    const calls = api.forecast, cdp = await ctx.newCDPSession(page), touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y == null ? [] : [{ x: 180, y }] });
    const state = () => page.evaluate(() => ({ y: new DOMMatrix(getComputedStyle(document.querySelector('#main')).transform).f, o: +document.querySelector('#ptr').style.opacity }));
    // was vom Finger ankommt und ob das Element darunter ersetzt wird: steht nur bei einem Fehler in der Ausgabe
    await page.evaluate(() => {
      const log = window.__touches = [], name = (e) => e.id || e.className?.baseVal || e.className || e.nodeName, under = document.elementFromPoint(180, 200);
      log.push(`darunter ${name(under)}`);
      for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(t, (e) => { if (!log.at(-1).startsWith(t)) log.push(`${t} ${name(e.target)} ${scrollY} ${document.documentElement.className}`); }, true);
      new MutationObserver(() => { if (!under.isConnected && !log.includes('ersetzt')) log.push('ersetzt'); }).observe(document.body, { childList: true, subtree: true });
    });
    await touch('touchStart', 200);
    for (let y = 210; y <= 260; y += 10) await touch('touchMove', y);
    await page.waitForTimeout(100);
    const small = await state();
    for (let y = 270; y <= 420; y += 10) await touch('touchMove', y);
    await page.waitForTimeout(100);
    const big = await state();
    await touch('touchEnd');
    await page.waitForTimeout(250);
    const during = await building();
    await page.waitForFunction(() => !document.querySelector('#main').style.transform, null, { timeout: 12000 }).catch(() => {});
    const after = await state();
    check('Ziehen: Inhalt folgt dem Finger, der Regenbogen steht darüber, danach alles wie vorher', small.y > 20 && big.y > small.y && big.o === 1 && after.y === 0 && after.o === 0, JSON.stringify({ small, big, after, ...(small.y ? {} : { log: await page.evaluate(() => window.__touches) }) }));
    check('Ziehen: neue Vorhersage geladen, das Diagramm baut sich nicht neu auf', api.forecast > calls && !during && !(await building()), `${calls} → ${api.forecast}`);
    // zweites Ziehen: folgt dem Finger wieder (früher blieb nach dem Zurückfedern ein Bild vorgemerkt, und nichts bewegte sich)
    await touch('touchStart', 200);
    for (let y = 210; y <= 260; y += 10) await touch('touchMove', y);
    await page.waitForTimeout(100);
    const again = await state();
    await touch('touchEnd');
    await page.waitForFunction(() => !document.querySelector('#main').style.transform, null, { timeout: 12000 }).catch(() => {});
    check('Ziehen: auch beim zweiten Mal folgt der Inhalt dem Finger', again.y > 20 && again.o === 1, JSON.stringify(again));
    // Ansicht mit neuen Daten öffnen: gleich in der richtigen Breite zeichnen. Ein zweites Zeichnen kurz danach ersetzte das
    // Element unter dem Finger, und das Ziehen kam nicht mehr an
    await tab(page, 'heute');
    const kept = await page.evaluate(async (p) => {
      (await import('./js/state.js')).removeFavorite(p); // zeichnet neu, die Vorschau erst beim Öffnen
      const before = document.querySelector('#daychart .dc-hit');
      document.querySelector('.tabbar a[data-view="vorschau"]').click();
      const hit = document.querySelector('#daychart .dc-hit');
      for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
      return { fresh: hit !== before, stays: hit.isConnected };
    }, place(4, 'Rom', 41.9, 12.5, 'IT'));
    check('Vorschau: neue Daten beim Öffnen nur einmal gezeichnet', kept.fresh && kept.stays, JSON.stringify(kept));
    // Ansicht verlassen und wieder öffnen, nichts ist neu: Das Diagramm steht noch, auch Bilder später
    const same = await page.evaluate(async () => {
      const frames = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r)); };
      const hit = document.querySelector('#daychart .dc-hit'), open = (v) => document.querySelector(`.tabbar a[data-view="${v}"]`).click();
      open('heute'); await frames();
      const away = hit.isConnected;
      open('vorschau'); await frames();
      return { away, back: hit.isConnected };
    });
    check('Vorschau: verlassen und zurück zeichnet das Diagramm nicht neu', same.away && same.back, JSON.stringify(same));
    // Neuladen (auch nach einem App-Update): kein Startbild, aber Aufbau wieder einmal
    await page.reload();
    check('Startbild: nicht beim Neuladen', await page.evaluate(() => !document.documentElement.classList.contains('splash-on')));
    // App schließen und wieder öffnen: Das Startbild gab es schon, das Wetter steht gleich da
    const next = await ctx.newPage();
    await next.addInitScript(() => new MutationObserver(() => { if (document.documentElement?.classList.contains('splash-on')) window.__splash = true; }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] }));
    await next.goto(BASE);
    await next.waitForSelector('.hero-temp');
    const twice = await next.evaluate(() => ({ on: !!window.__splash || document.documentElement.classList.contains('splash-on'), left: !!document.querySelector('#splash') }));
    check('Startbild: nur beim allerersten Öffnen, danach nie wieder', !twice.on && !twice.left, JSON.stringify(twice));
    await next.close();
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Bewegungen: ' + e));
    await ctx.close();
    // Antippen beendet das Startbild; ohne Netz geht es genauso weiter
    api.fail = 'net';
    const o = await open();
    await o.page.waitForSelector('#splash canvas');
    const t0 = Date.now();
    await o.page.mouse.click(200, 200);
    await splashGone(o.page);
    check('Startbild: Antippen beendet es sofort, ohne Netz startet die App trotzdem', Date.now() - t0 < 1200 && await o.page.isVisible('#view-heute'), `${Date.now() - t0} ms`);
    await o.ctx.close();
    api.fail = null;
    // Bewegung reduzieren: nichts davon
    const q = await open({ reducedMotion: 'reduce' });
    const still = await q.page.evaluate(() => !document.documentElement.classList.contains('splash-on'));
    await q.page.waitForSelector('.hero-temp');
    await tab(q.page, 'vorschau');
    const flat = !(await q.page.$('.dc-curves[clip-path]'));
    check('Bewegung reduzieren: kein Startbild, Diagramm steht sofort', still && flat, JSON.stringify({ still, flat }));
    await q.ctx.close();
  }

  // ---------- 6. Installieren-Knopf ----------
  if (turn('6', 14)) {
    const sel = () => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053 } }));
    // Android/Chrome: Knopf erst nach beforeinstallprompt, öffnet den nativen Dialog
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE' });
    await routeApis(ctx);
    await ctx.addInitScript(sel);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('.hero-temp');
    check('Android: ohne Installationsangebot kein Knopf', (await page.$('#view-heute [data-action="install"]')) == null);
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => { window.__prompted = true; };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
    });
    await page.waitForSelector('#view-heute [data-action="install"]');
    await page.screenshot({ path: path.join(OUT, '50-installieren-android.png') });
    check('Android im Browser: im Kopf Stern und Zahnrad, Installieren am Seitenende (kein Aktualisieren)',
      (await page.$$eval('#view-heute .hdr-actions > *', (els) => els.map((e) => e.dataset.action).join())) === 'toggle-fav,settings' && (await page.$$eval('#view-heute .tiles-edit-btn', (els) => els.map((e) => e.textContent).join())) === 'Kacheln anpassen,App installieren');
    const hint = await page.evaluate(() => { const h = document.querySelector('#view-heute .install-hint'), r = h?.getBoundingClientRect();
      return h && { above: r.bottom <= document.querySelector('.hero').getBoundingClientRect().top, fits: h.scrollWidth <= h.clientWidth, lines: Math.round(h.querySelector('b').offsetHeight / parseFloat(getComputedStyle(h.querySelector('b')).lineHeight)) }; });
    check('Android: Hinweis zum Installieren oben in Heute, passt in die Breite', hint?.above && hint.fits && hint.lines === 1, JSON.stringify(hint));
    await page.click('[data-action="install-hide"]');
    check('Hinweis geschlossen: weg und gemerkt, der Knopf am Seitenende bleibt', await page.evaluate(() => !document.querySelector('.install-hint') && !!document.querySelector('#view-heute .tiles-edit-btn[data-action="install"]') && localStorage.getItem('rr:v1:installHintOff') === 'true'));
    await openSettings(page);
    check('Android: Installieren auch in den Einstellungen', await page.isVisible('.sheet [data-action="install"]'));
    await closeSettings(page);
    await page.click('.tabbar a[data-view="heute"]');
    await page.click('#view-heute [data-action="install"]');
    await page.waitForTimeout(200);
    check('Android: Knopf öffnet den Installationsdialog', await page.evaluate(() => window.__prompted === true));
    check('Android: Knopf danach ausgeblendet', (await page.$('#view-heute [data-action="install"]')) == null);
    allErrors.push(...errors.map((e) => 'Installieren Android: ' + e));
    await ctx.close();

    // Breites Fenster: Hinweis in der Übersicht, nicht in Heute
    const ctxW = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'de-DE' });
    await routeApis(ctxW);
    await ctxW.addInitScript(sel);
    const pw = await ctxW.newPage();
    await pw.goto(BASE + '#uebersicht');
    await pw.waitForSelector('#radar-slot');
    await pw.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => {}; e.userChoice = Promise.resolve({}); window.dispatchEvent(e); });
    const inOver = await pw.waitForSelector('.install-hint', { timeout: 5000 }).then(() => true, () => false);
    await pw.click('[data-view="heute"] >> visible=true');
    await pw.waitForSelector('#view-heute .tiles-rows');
    check('Breites Fenster: Hinweis zum Installieren in der Übersicht, nicht in Heute', inOver && !(await pw.$('.install-hint')));
    await ctxW.close();

    // iPhone/Safari: Anleitung
    const ctx2 = await browser.newContext({ ...devices['iPhone 13'], locale: 'de-DE' });
    await routeApis(ctx2);
    await ctx2.addInitScript(sel);
    const p2 = await ctx2.newPage();
    const e2 = []; watch(p2, e2);
    await p2.goto(BASE);
    await p2.waitForSelector('#view-heute [data-action="install"]');
    await p2.click('#view-heute [data-action="install"]');
    await p2.waitForSelector('.sheet.show .install-steps');
    check('iPhone: Anleitung „Zum Home-Bildschirm“, mit Hinweis auf den Einladungscode', /Zum Home-Bildschirm[^]*Einladungscode bereit/.test(await p2.textContent('.sheet')));
    await p2.waitForTimeout(400);
    await p2.screenshot({ path: path.join(OUT, '51-installieren-iphone.png') });
    await p2.click('.install-ok');
    await p2.waitForTimeout(400);
    check('iPhone: Anleitung schließt', !(await p2.$('.sheet.show')));
    await p2.click('[data-action="install-hide"]');
    await p2.reload();
    await p2.waitForSelector('.hero-temp');
    check('iPhone: geschlossener Hinweis kommt nach dem Neuladen nicht wieder', !(await p2.$('.install-hint')) && !!(await p2.$('#view-heute [data-action="install"]')));
    allErrors.push(...e2.map((e) => 'Installieren iPhone: ' + e));
    await ctx2.close();

    // Bereits installiert (Standalone): kein Knopf
    const ctx3 = await browser.newContext({ ...devices['iPhone 13'], locale: 'de-DE' });
    await routeApis(ctx3);
    await ctx3.addInitScript(sel);
    await ctx3.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
    const p3 = await ctx3.newPage();
    await p3.goto(BASE);
    await p3.waitForSelector('.hero-temp');
    check('Installierte App: kein Installieren-Knopf', (await p3.$('#view-heute [data-action="install"]')) == null && (await openSettings(p3), await p3.$('.sheet [data-action="install"]')) == null);
    check('Installierte App: im Kopf Stern und Zahnrad', (await p3.$$eval('#view-heute .hdr-actions > *', (els) => els.map((e) => e.dataset.action).join())) === 'toggle-fav,settings');
    await p3.keyboard.press('Escape');
    await p3.waitForFunction(() => !document.querySelector('.sheet.show') && !history.state?.sheet);
    // Vorschau und Klima: Stern und Zahnrad wie in Heute, Titel bleibt daneben in einer Zeile
    const e3 = []; watch(p3, e3);
    for (const [name, h1] of [['vorschau', '#vorschau-title'], ['klima', '#klima-title']]) {
      const size = p3.viewportSize(), v = `#view-${name}`, star = `${v} [data-action="toggle-fav"]`;
      await p3.click(`.tabbar a[data-view="${name}"]`);
      await p3.waitForSelector(star);
      const was = await p3.getAttribute(star, 'aria-pressed');
      await p3.click(star);
      await p3.waitForFunction(([q, x]) => document.querySelector(q).getAttribute('aria-pressed') !== x, [star, was]);
      const focus = await p3.evaluate((q) => document.activeElement === document.querySelector(q), star);
      await p3.click(star);
      await p3.waitForFunction(([q, x]) => document.querySelector(q).getAttribute('aria-pressed') === x, [star, was]);
      const lines = [];
      for (const width of [320, 360, 390, 430]) {
        await p3.setViewportSize({ width, height: size.height });
        lines.push(await p3.evaluate(([v, h1]) => { const t = document.querySelector(h1), b = document.querySelector(`${v} .hdr-actions`).getBoundingClientRect();
          return Math.round(t.offsetHeight / parseFloat(getComputedStyle(t).lineHeight)) + (b.right > innerWidth ? '!' : ''); }, [v, h1]));
      }
      await p3.setViewportSize(size);
      await p3.click(`${v} [data-action="settings"]`);
      const open = (await p3.waitForSelector('.sheet.show .set').then(() => p3.textContent('.sheet-title'))) === 'Einstellungen';
      await p3.keyboard.press('Escape');
      await p3.waitForFunction(() => !document.querySelector('.sheet.show') && !history.state?.sheet);
      // Blatt geschlossen, bevor es ganz da ist: Der Fokus darf danach nicht auf seinen Schließen-Knopf springen
      const jump = await p3.evaluate(async (q) => {
        const seen = [], note = (e) => seen.push(e.target.classList.contains('sheet-close')), frame = () => new Promise((r) => { requestAnimationFrame(r); });
        document.querySelector(`${q} [data-action="settings"]`).click();
        await frame(); await frame();
        history.back();
        while (document.querySelector('.sheet.show')) await frame();
        document.addEventListener('focusin', note);
        await new Promise((r) => { setTimeout(r, 700); });
        document.removeEventListener('focusin', note);
        return seen.includes(true);
      }, v);
      check(`${name}: schnell geschlossenes Blatt holt den Fokus nicht zurück`, !jump);
      check(`${name}: Stern schaltet um und behält den Fokus, Zahnrad öffnet die Einstellungen, Titel einzeilig`, focus && open && lines.join() === '1,1,1,1', JSON.stringify({ focus, open, lines }));
    }
    allErrors.push(...e3.map((e) => 'Stern und Zahnrad: ' + e));
    await ctx3.close();
  }

  // ---------- 7. Klima: Normalwerte 1991–2020, letztes Jahr, Meer, Schnee, Fehler, Cache ----------
  if (turn('7', 8)) {
    const berlin = { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053 };
    const sydney = { id: 2147714, name: 'Sydney', admin: 'New South Wales', country: 'Australien', cc: 'AU', lat: -33.86785, lon: 151.20732, tz: 'Australia/Sydney' };
    // Jahr und Monat in der Zeitzone der App (Berlin), nicht der des Testrechners (GitHub: UTC)
    const berlinNow = (o) => +new Intl.DateTimeFormat('en', { ...o, timeZone: 'Europe/Berlin' }).format(new Date());
    const year = String(berlinNow({ year: 'numeric' }) - 1);
    const climState = () => ({
      title: document.querySelector('#klima-title')?.textContent,
      hero: document.querySelector('.clim-hero .card-title')?.textContent,
      tiles: [...document.querySelectorAll('.clim-tile-l span')].map((e) => e.textContent).join(),
      line: document.querySelector('.clim-line')?.textContent || '',
      rows: document.querySelectorAll('.clim-table tbody tr').length,
      cols: document.querySelectorAll('.clim-table tbody tr:first-child td').length,
      cur: document.querySelectorAll('.clim-table .clim-cur-row').length,
      group: [...document.querySelectorAll('.clim-table .clim-g')].map((e) => e.textContent.trim()).join(),
      foot: document.querySelector('.clim-year .clim-m')?.textContent,
      bars: document.querySelectorAll('.clim-svg .clim-bar-rain').length,
      snowBars: document.querySelectorAll('.clim-svg .clim-bar-snow').length,
      water: document.querySelectorAll('.clim-svg .clim-water').length,
      legend: document.querySelector('.clim-leg')?.textContent.replace(/\s+/g, ' ').trim(),
      src: [...document.querySelectorAll('.clim-src, .view-src')].map((e) => e.textContent).join(' '),
      overflow: document.documentElement.scrollWidth > innerWidth,
    });

    // Berlin, Android hell: Tab zwischen Radar und Orte, Schnee statt Meer
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin' });
    await routeApis(ctx);
    await ctx.addInitScript((p) => { if (!localStorage.getItem('rr:v1:selection')) localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p })); }, berlin);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('.hero-temp');
    const tabs = await page.$$eval('.tabbar a', (as) => as.map((a) => a.dataset.view).join());
    check('Klima: Tab zwischen Radar und Orte', tabs === 'heute,vorschau,radar,klima,orte', tabs);
    const calls0 = api.climate;
    let climGo; const climHeld = new Promise((ok) => { climGo = ok; });
    await page.route(/archive-api|marine-api/, async (route) => { await climHeld; await route.fallback(); });
    await page.click('.tabbar a[data-view="klima"]');
    const wait = await page.waitForSelector('#view-klima .sk-note[role="status"]', { timeout: 5000 }).then((e) => e.innerText(), () => '');
    climGo();
    await page.waitForSelector('.clim-table tbody tr', { timeout: 15000 });
    check('Klima: beim Laden steht da, worauf man wartet, danach nicht mehr', /^30 Jahre Wetterdaten werden geladen\s+Beim ersten Mal/.test(wait) && !(await page.$('.sk-note')), wait);
    const b = await page.evaluate(climState);
    check('Klima Berlin: Kopf mit Ort und Zeitraum-Schalter', b.title === 'Klima' && (await page.textContent('#view-klima .lt-sub')).includes('Berlin') &&
      (await page.textContent('.clim-seg')).includes('1991–2020') && (await page.textContent('.clim-seg')).includes(year), JSON.stringify(b));
    check('Klima Berlin: Monatskachel „üblicherweise“ mit Regen, Schnee, Sonne (kein Meer)', /^\S+ üblicherweise$/.test(b.hero) && b.tiles === 'Regen,Schnee,Sonne', `${b.hero} | ${b.tiles}`);
    check('Klima Berlin: Vergleich mit den nächsten 7 Tagen', /^Nächste 7 Tage: /.test(b.line), b.line);
    check('Klima Berlin: Diagramm mit 12 Monaten, Regen und Schnee gestapelt, ohne Wasser', b.bars === 12 && b.snowBars > 0 && b.water === 0, JSON.stringify(b));
    check('Klima Berlin: Legende „Temperatur“ und „Tage mit Regen / Schnee“', /Temperatur(?! \()/.test(b.legend) && /Tage mit Regen \/ Schnee/.test(b.legend) && !/Wasser/.test(b.legend), b.legend);
    check('Klima Berlin: Tabelle 12 Monate + Jahr, Spalten ohne Meer', b.rows === 12 && b.cols === 5 && b.foot === 'Jahr' && b.cur === 1, JSON.stringify(b));
    check('Klima Berlin: Gruppe „Niederschlag“ bei Schnee', b.group === 'Temperatur,Niederschlag,Sonne', b.group);
    check('Klima Berlin: aktueller Monat markiert', await page.$eval('.clim-cur-row .clim-m', (e) => e.textContent) === ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'][berlinNow({ month: 'numeric' }) - 1]);
    check('Klima Berlin: Quelle genannt', /Open-Meteo/.test(b.src) && /ERA5/.test(b.src), b.src);
    const ln = await page.$eval('.clim-line span', (e) => ({ fits: e.scrollWidth <= e.clientWidth + 1, size: getComputedStyle(e).fontSize }));
    check('Klima Berlin (360 px): nichts ragt seitlich heraus, Vergleichszeile in einer Zeile', !b.overflow && ln.fits, JSON.stringify(ln));
    check('Klima Berlin: Normalwerte und letztes Jahr geladen (Archiv)', api.climate - calls0 >= 1, String(api.climate - calls0));
    await page.screenshot({ path: path.join(OUT, '60-klima-berlin.png'), fullPage: true });

    // Diagramm: Monat antippen → Blase mit Werten; Blase antippen → zu
    await page.tap('.clim-hit[data-m="1"]');
    await page.waitForSelector('.clim-tip');
    const tip = await page.evaluate(() => { const t = document.querySelector('.clim-tip'), c = document.querySelector('#clim-chart').getBoundingClientRect(), r = t.getBoundingClientRect();
      return { txt: t.textContent.replace(/\s+/g, ' ').trim(), icons: t.querySelectorAll('.clim-ic').length, dots: document.querySelectorAll('.clim-dot').length,
        sel: document.querySelector('.clim-ax-sel')?.textContent, inside: r.left >= c.left - 1 && r.right <= c.right + 1 }; });
    check('Klima Diagramm: Antippen zeigt Februar mit Temperaturen, Tagen und Sonne, Blase im Diagramm', /^Februar .*° \/ .*° Tage: .* Std\.\/Tag$/.test(tip.txt) && tip.icons >= 3 && tip.dots === 2 && tip.sel === 'F' && tip.inside, JSON.stringify(tip));
    await page.tap('.clim-hit[data-m="6"]');
    const tip2 = await page.textContent('.clim-tip').catch((e) => 'FEHLT ' + e.message.slice(0, 80));
    check('Klima Diagramm: anderer Monat wechselt die Blase', /^\s*Juli\s/.test(tip2), tip2);
    await page.screenshot({ path: path.join(OUT, '60b-klima-berlin-blase.png') });
    await page.tap('.clim-tip');
    check('Klima Diagramm: Blase antippen schließt sie (Tab bleibt)', (await page.$('.clim-tip')) == null && (await page.$$('.clim-dot')).length === 0 && location(await page.url()) === 'klima');

    // Umschalten auf das letzte Jahr
    await page.click(`.clim-seg label:has-text("${year}")`);
    await page.waitForFunction((y) => document.querySelector('.clim-hero .card-title')?.textContent.endsWith(y), year);
    const y = await page.evaluate(climState);
    check(`Klima Berlin ${year}: Überschriften mit Jahr`, y.hero.endsWith(year) && (await page.textContent('#clim-table-t')).endsWith(year), y.hero);
    check(`Klima Berlin ${year}: Vergleich mit 1991–2020`, new RegExp(`^${year} war Ø .*(wärmer|kälter|so warm).*1991–2020`).test(y.line), y.line);
    check(`Klima Berlin ${year}: keine Vergleichslinien im Diagramm`, (await page.$$('.clim-svg .clim-ref')).length === 0);
    await page.screenshot({ path: path.join(OUT, '61-klima-berlin-jahr.png'), fullPage: true });

    // Zurück zu Heute und wieder Klima: aus dem Speicher, keine neue Abfrage
    const calls1 = api.climate;
    await page.click('.tabbar a[data-view="heute"]');
    await page.click('.tabbar a[data-view="klima"]');
    await page.waitForSelector('.clim-table tbody tr');
    await page.reload();
    await page.waitForSelector('.hero-temp, .clim-table');
    await page.click('.tabbar a[data-view="klima"]');
    await page.waitForSelector('.clim-table tbody tr');
    check('Klima: zweiter Besuch und Neustart ohne neue Archiv-Abfrage', api.climate === calls1, String(api.climate - calls1));
    // Wischen von Klima: rechts → Radar, links → Orte
    await swipe(page, 330, 40, 400);
    await page.waitForTimeout(600);
    check('Klima: Wischen nach links → Orte', location(await page.url()) === 'orte');
    allErrors.push(...errors.map((e) => 'Klima Berlin: ' + e));
    await ctx.close();

    // Sydney, iPhone dunkel: Küstenort mit Meer, ohne Schnee
    const c2 = await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'dark', locale: 'de-DE', timezoneId: 'Australia/Sydney' });
    await routeApis(c2);
    await c2.addInitScript((p) => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p })), sydney);
    const p2 = await c2.newPage();
    const e2 = []; watch(p2, e2);
    await p2.goto(BASE + '#klima');
    await p2.waitForSelector('.clim-table tbody tr', { timeout: 15000 });
    const s = await p2.evaluate(climState);
    check('Klima Sydney: Kacheln Regen, Sonne, Wasser (kein Schnee)', s.tiles === 'Regen,Sonne,Wasser', s.tiles);
    check('Klima Sydney: Meer-Spalte und Wasserlinie', s.cols === 6 && s.water === 1 && /Wasser/.test(s.legend), JSON.stringify(s));
    check('Klima Sydney: Legende nur „Tage mit Regen“', /Tage mit Regen$/.test(s.legend), s.legend);
    check('Klima Sydney: Gruppe „Regen“ ohne Schnee', s.group === 'Temperatur,Regen,Sonne' && s.snowBars === 0, s.group);
    check('Klima Sydney: Quelle nennt Meerestemperatur', /Meer/.test(s.src) && /2023/.test(s.src), s.src);
    await p2.screenshot({ path: path.join(OUT, '62-klima-sydney-dunkel.png'), fullPage: true });
    await p2.tap('.clim-hit[data-m="0"]');
    check('Klima Sydney: Blase mit Wassertemperatur', /Januar/.test(await p2.textContent('.clim-tip')) && (await p2.$$('.clim-tip .clim-ic')).length === 3);
    allErrors.push(...e2.map((e) => 'Klima Sydney: ' + e));
    await c2.close();

    // Fehler (Stundenlimit des Archivs): Hinweis mit „Erneut versuchen“, danach klappt es
    api.climateFail = 'Hourly';
    const c3 = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE' });
    await routeApis(c3);
    await c3.addInitScript((p) => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p })), { ...berlin, id: 1, name: 'Potsdam', lat: 52.39886, lon: 13.06566 });
    const p3 = await c3.newPage();
    const e3 = []; watch(p3, e3);
    await p3.goto(BASE + '#klima');
    await p3.waitForSelector('#view-klima .error-card', { timeout: 15000 });
    check('Klima Fehler: Hinweis mit „Erneut versuchen“', await p3.isVisible('[data-climate="retry"]'));
    const clMsg = await p3.textContent('.error-card p');
    check('Klima Fehler: nennt das Stundenlimit', clMsg.includes('Stundenlimit'), clMsg);
    await p3.screenshot({ path: path.join(OUT, '63-klima-fehler.png') });
    const calls2 = api.climate;
    await p3.waitForTimeout(800);
    check('Klima Fehler: keine Endlosschleife', api.climate === calls2, String(api.climate - calls2));
    api.climateFail = false;
    await p3.click('[data-climate="retry"]');
    await p3.waitForSelector('.clim-table tbody tr', { timeout: 15000 });
    check('Klima Fehler: „Erneut versuchen“ lädt die Daten', (await p3.$$('.clim-table tbody tr')).length === 12);
    allErrors.push(...e3.filter((e) => !/status of 429/.test(e)).map((e) => 'Klima Fehler: ' + e));
    await c3.close();

    // Nur das Vorjahr fehlt: Mittelwerte zeigen, das Jahr benennen und nicht in einer Schleife weiterfragen
    api.climateYearFail = true;
    const c5 = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE' });
    await routeApis(c5);
    await c5.addInitScript((p) => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p })), { ...berlin, id: 1, name: 'Potsdam', lat: 52.39886, lon: 13.06566 });
    const p5 = await c5.newPage(), calls3 = api.climate;
    await p5.goto(BASE + '#klima');
    await p5.waitForSelector('.clim-table tbody tr', { timeout: 15000 });
    await p5.waitForTimeout(1500);
    const asked = api.climate - calls3, tab = await p5.$eval('.clim-seg label:last-child', (l) => `${l.textContent.trim()}|${l.querySelector('input').disabled}`);
    check('Klima ohne Vorjahr: Mittelwerte da, Jahr benannt und gesperrt', /^20\d\d\|true$/.test(tab), tab);
    check('Klima ohne Vorjahr: keine Endlosschleife', asked <= 6, `${asked} Anfragen`);
    api.climateYearFail = false;
    await c5.close();

    // Tageslimit: Neu versuchen hilft nicht, also Uhrzeit und Radar statt des Knopfs
    api.climateFail = 'Daily';
    const c4 = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE' });
    await routeApis(c4);
    await c4.addInitScript((p) => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p })), { ...berlin, id: 1, name: 'Potsdam', lat: 52.39886, lon: 13.06566 });
    const p4 = await c4.newPage();
    await p4.goto(BASE + '#klima');
    await p4.waitForSelector('#view-klima .error-card', { timeout: 15000 });
    const day = await p4.textContent('#view-klima .error-card');
    check('Klima Tageslimit: Uhrzeit und Radar, kein „Erneut versuchen“', /Klimadaten wieder ab \d\d:00\sUhr/.test(day) && /Regenradar ansehen/.test(day) && !/Erneut/.test(day), day.replace(/\s+/g, ' '));
    api.climateFail = false;
    await c4.close();
  }

  // ---------- 8. Handy: Hinweis, Kacheln sortieren, Favoritenmenü, Mond, Ort auf der Radarkarte antippen ----------
  const favPlaces = [
    { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' },
    { id: 2911298, name: 'Hamburg', admin: 'Hamburg', country: 'Deutschland', cc: 'DE', lat: 53.55073, lon: 9.99302, tz: 'Europe/Berlin' },
  ];
  const seedFavs = (ctx) => ctx.addInitScript((favs) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: favs[0] }));
    localStorage.setItem('rr:v1:favorites', JSON.stringify(favs));
  }, favPlaces);
  if (turn('8', 25)) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx, { hint: true });
    await ctx.addInitScript(() => { try { localStorage.getItem('rr:v1:tileHint') || localStorage.setItem('rr:v1:tileHint', '{"test":true,"release":true}'); } catch { /* fremder Rahmen */ } }); // alte Fassung gesehen
    // Speicherstand in dem Moment, in dem das Startbild verschwindet
    await ctx.addInitScript(() => {
      let on = false;
      new MutationObserver(() => {
        const now = document.documentElement?.classList.contains('splash-on');
        if (on && !now) window.__atSplashEnd ??= localStorage.getItem('rr:v1:tileHint');
        on = now;
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
    });
    await seedFavs(ctx);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForFunction(() => window.__atSplashEnd && document.querySelector('#tb-precip .flip-btn'), null, { timeout: 15000 }).catch(() => {});
    const early = await page.evaluate(() => window.__atSplashEnd);
    // Der Tipp kommt erst, wenn mindestens vier der kleinen Kacheln zu sehen sind, die man umdrehen kann
    const small = () => page.evaluate(() => {
      const end = document.querySelector('.tabbar').getBoundingClientRect().top;
      return [...document.querySelectorAll('#view-heute .tb:not(.tb-all)')].filter((e) => e.querySelector('.flip-btn')).filter((e) => { const r = e.getBoundingClientRect(); return r.top >= -r.height * 0.1 && r.bottom <= end + r.height * 0.1; }).length;
    });
    const atTop = !!(await page.$('.tile-hint'));
    let before = 0, hinted = false;
    for (let k = 0; k < 60 && !hinted; k++) {
      before = await small();
      if (before < 4) await page.evaluate(() => window.scrollBy({ top: 60, behavior: 'instant' }));
      await page.waitForTimeout(80);
      hinted = !!(await page.$('.tile-hint'));
    }
    const count = await small(), hint = hinted ? await page.textContent('.tile-hint p') : '';
    check('Kachel-Tipp: beim Start noch nicht, erst mit vier kleinen Kacheln im Bild', !atTop && hinted && count >= 4, JSON.stringify({ atTop, hinted, before, count }));
    check('Tipp gilt hinter dem Startbild noch nicht als gesehen', !!early && !/:2/.test(early), String(early));
    await page.screenshot({ path: path.join(OUT, '80-hinweis.png') });
    await page.waitForFunction(() => /:2/.test(localStorage.getItem('rr:v1:tileHint')), null, { timeout: 8000 }).catch(() => {});
    await page.reload();
    await page.waitForSelector('.hero-temp');
    await page.waitForFunction(() => !document.documentElement.classList.contains('splash-on'));
    await page.waitForTimeout(400);
    const seen = await page.evaluate(() => localStorage.getItem('rr:v1:tileHint'));
    check('Hinweis zum Sortieren: neue Fassung genau einmal je Kanal', /Tippe eine kleine Kachel an.*Halte sie gedrückt/.test(hint) && !(await page.$('.tile-hint')) && Object.values(JSON.parse(seen || '{}')).sort().join() === '2,true', `${hint} | ${seen}`);
    // Kopf und Kacheln
    const h = await page.evaluate(() => ({ hero: document.querySelector('.hero').offsetHeight, text: document.querySelector('.hero-text').textContent.trim(), lines: Math.round(document.querySelector('.hero-text > span').offsetHeight / parseFloat(getComputedStyle(document.querySelector('.hero-text')).lineHeight)),
      moon: document.querySelector('.moon-tile').offsetHeight, next: document.querySelector('#pollen-tile').offsetHeight }));
    check('Tagesfazit: höchstens zwei Zeilen, Kopf bleibt 189 px hoch; Mondkachel so hoch wie die Nachbarin', h.hero === 189 && h.lines <= 2 && h.text.length > 10 && h.moon === h.next, JSON.stringify(h));
    // Lange Wetterwörter: Umbruch nur zwischen den Wörtern, nichts ragt aus dem Kopf (auch 320 px mit zweistelligen Minusgraden)
    {
      const size = page.viewportSize(), bad = [];
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: size.height });
        for (const word of ['Leichter Schneefall', 'Gefrierender Nieselregen', 'Vereinzelt Schneefall']) {
          bad.push(...await page.evaluate(async ([word, width]) => {
            const { fitHero } = await import('./js/hero.js'), root = document.querySelector('#view-heute'), q = (s) => root.querySelector(s);
            q('.hero-cond').textContent = word; q('.hero-temp').textContent = '−12°';
            q('.hero-range').innerHTML = '<span>↑ −8°</span> <span>↓ −14°</span>';
            fitHero(root);
            const c = q('.hero-cond'), r = document.createRange(), out = [], n = c.firstChild;
            for (const m of word.matchAll(/\S+/g)) { r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); if (r.getClientRects().length !== 1) out.push(`${m[0]} getrennt`); }
            const side = q('.hero-side').getBoundingClientRect(), row = q('.hero-main').getBoundingClientRect();
            if (c.scrollWidth > c.clientWidth) out.push('zu breit');
            if (side.top < row.top - 1 || side.bottom > row.bottom + 1) out.push(`ragt hinaus (${Math.round(side.height)} > ${Math.round(row.height)})`);
            return out.map((x) => `${width} ${word}: ${x}`);
          }, [word, width]));
        }
      }
      check('Wetterkopf: lange Wetterwörter ungetrennt und ganz im Kopf (320 bis 390 px)', !bad.length, bad.join(' | '));
      await page.setViewportSize(size);
      await page.reload();
      await page.waitForSelector('[data-action="edit-tiles"]');
      await page.waitForFunction(() => !document.documentElement.classList.contains('splash-on'));
    }
    // Einstellungen im Kopf von „Heute“
    await page.click('#view-heute [data-action="settings"]');
    await page.waitForSelector('.sheet.show .set');
    const setTitle = await page.textContent('.sheet-title');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.sheet.show') && !history.state?.sheet);
    check('Heute: Einstellungen im Kopf, Schließen führt zurück; eigenes Symbol, nicht das der Kacheln', setTitle === 'Einstellungen' && (await page.evaluate(() => { const i = (q) => document.querySelector(q).innerHTML; return location.hash !== '#orte' && i('#view-heute [data-action="settings"] svg') === i('#settings-btn svg') && i('#settings-btn svg') !== i('[data-action="edit-tiles"] svg'); })), setTitle);
    // Mond
    await page.locator('[data-moon]').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 160));
    await page.click('[data-moon]');
    await page.waitForSelector('.moon-date');
    const m0 = await page.textContent('.moon-date');
    const m1 = await page.waitForFunction((a) => { const t = document.querySelector('.moon-date')?.textContent; return t && t !== a && t; }, m0, { timeout: 5000 }).then((x) => x.jsonValue(), () => m0);
    await page.screenshot({ path: path.join(OUT, '81-mond.png') });
    await page.mouse.click(195, 30);
    await page.waitForFunction(() => !document.querySelector('.layer'), null, { timeout: 3000 }).catch(() => {});
    check('Mond: Antippen vergrößert, der Film läuft von allein, daneben tippen schließt', m0 !== m1 && !(await page.$('.layer')), `${m0} → ${m1}`);
    await page.click('[data-moon]');
    await page.waitForSelector('.moon-range');
    await page.waitForFunction(() => +document.querySelector('.moon-range').value > 20, null, { timeout: 5000 }).catch(() => {}); // läuft mit dem Film
    const rail = await page.locator('.moon-range').boundingBox(), moonAt = () => page.evaluate(() => [document.querySelector('.moon-date').textContent, +document.querySelector('.moon-range').value, document.querySelector('.moon-big .moon-now').textContent.trim()]);
    const film = await moonAt(), drag = [];
    for (const x of [0.75, 0.25]) {
      await page.touchscreen.tap(rail.x + rail.width * x, rail.y + rail.height / 2);
      await page.waitForTimeout(100);
      drag.push(await moonAt());
    }
    await page.waitForTimeout(700);
    const rest = await moonAt();
    await page.screenshot({ path: path.join(OUT, '81-mond-regler.png') });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.layer'), null, { timeout: 3000 }).catch(() => {});
    check('Mond: Regler läuft mit dem Film, lässt sich vor und zurück schieben und hält ihn an', film[1] > 20 && drag[0][1] > 450 && drag[1][1] < 250 && drag[1][0] !== drag[0][0] && drag[1][2] !== drag[0][2] && rest.join() === drag[1].join(), JSON.stringify([film, drag, rest]));
    // Kacheln: gedrückt halten, ziehen, ausblenden, Fertig
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const p0 = await page.locator('#tb-pollen').boundingBox();
    await touch('touchStart', p0.x + 60, p0.y + 40);
    const edit = await page.waitForSelector('.te-grid', { timeout: 3000 }).then(() => true, () => false);
    await touch('touchEnd');
    await page.waitForTimeout(500);
    const a = await page.locator('.te-wind').boundingBox(), b = await page.locator('.te-hours').boundingBox();
    await touch('touchStart', a.x + 90, a.y + 25);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', a.x + 90, a.y + 25 + ((b.y - a.y) * i) / 10); await page.waitForTimeout(50); }
    await page.waitForTimeout(250);
    await touch('touchMove', a.x + 90, b.y + 24);
    await touch('touchEnd');
    await page.waitForTimeout(400);
    await page.click('[data-del="uv"]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, '82-kacheln.png') });
    await page.click('.te-done');
    await page.waitForSelector('.tiles-today');
    await page.reload();
    await page.waitForSelector('.tiles-today');
    const order = await page.$$eval('.tb', (e) => e.map((x) => x.dataset.tile));
    check('Kacheln: gedrückt halten, ziehen, ausblenden – bleibt nach dem Neustart', edit && order.indexOf('wind') < order.indexOf('hours') && !order.includes('uv') && order.length === 9, order.join());
    await page.click('[data-action="edit-tiles"]');
    await page.click('[data-add="uv"]');
    await page.click('.te-done');
    const back = !!(await page.waitForSelector('#tb-uv', { timeout: 3000 }).catch(() => null));
    check('Kacheln: Ausgeblendetes kommt mit Plus zurück', back, back ? '' : await page.evaluate(() => [document.documentElement.className, location.hash, localStorage.getItem('rr:v1:tiles'), document.querySelector('#view-heute').innerHTML.replace(/\s+/g, ' ').slice(0, 400)].join(' | ')) + errors.join(' | '));
    // in einem Zug: halten und mit demselben Finger ziehen
    await page.locator('#tb-pollen').scrollIntoViewIfNeeded();
    const q0 = await page.locator('#tb-pollen').boundingBox(), y1 = q0.y + 30;
    await touch('touchStart', q0.x + 60, y1);
    await page.waitForSelector('.te-grid', { timeout: 3000 });
    await page.waitForTimeout(450);
    const soon = await page.locator('.te-ghost').count(), z = await page.locator('.te-item').nth(1).boundingBox();
    for (let i = 1; i <= 10; i++) { await touch('touchMove', q0.x + 60, y1 + ((z.y + z.height / 2 - y1) * i) / 10); await page.waitForTimeout(30); }
    await page.waitForTimeout(250);
    await touch('touchMove', q0.x + 60, z.y + z.height / 2 + 1);
    const lifted = await page.locator('.te-ghost').count();
    await page.screenshot({ path: path.join(OUT, '82b-kachel-in-einem-zug.png') });
    await touch('touchEnd');
    await page.waitForTimeout(400);
    const one = await page.$$eval('.te-item', (e) => e.map((x) => x.dataset.tile)), kept = await page.evaluate(() => localStorage.getItem('rr:v1:tiles'));
    check('Kacheln: Halten und Ziehen in einem Zug', !soon && lifted === 1 && one.indexOf('pollen') === 1 && kept.includes('pollen') && await page.locator('.te-ghost').count() === 0, JSON.stringify([soon, lifted, one, kept]));
    await page.click('.te-done');
    await page.waitForSelector('.tiles-today');
    // Favoritenmenü
    await page.click('.loc-name');
    await page.waitForSelector('.fav-menu .fm-row >> nth=1');
    const rows = await page.$$eval('.fav-menu button', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(OUT, '83-favoritenmenue.png') });
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector('.layer'), null, { timeout: 3000 }).catch(() => {});
    const closed = !(await page.$('.layer')) && (await page.evaluate(() => location.hash)) === '#heute';
    await page.click('.loc-name');
    await page.click('.fav-menu .fm-row >> nth=1');
    const ham = await page.waitForFunction(() => document.querySelector('#today-title')?.textContent === 'Hamburg', null, { timeout: 5000 }).then(() => true, () => false);
    check('Favoritenmenü: Favoriten, Standort, Suche; Zurück schließt, Antippen wechselt', rows.length === 4 && /^Berlin/.test(rows[0]) && /Mein Standort/.test(rows[2]) && closed && ham, JSON.stringify({ rows, closed, ham }));
    // Radar: einmal tippen öffnet den Ort, doppelt tippen zoomt nur
    await page.click('.tabbar a[data-view="radar"]');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10 && document.querySelector('.loc-pill svg'), null, { timeout: 15000 });
    const pill = await page.textContent('.loc-pill');
    const mapHint = await page.waitForSelector('.hint-radar p', { timeout: 5000 }).then(() => page.evaluate(async () => {
      await Promise.all(document.querySelector('.hint-radar').getAnimations().map((x) => x.finished)); // erst messen, wenn er liegt
      const b = document.querySelector('.hint-radar').getBoundingClientRect(), dot = document.querySelector('.hint-radar i').getBoundingClientRect(), hits = (q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top; };
      return { text: document.querySelector('.hint-radar p').textContent, under: document.elementFromPoint(dot.left + dot.width / 2, dot.top + dot.height / 2)?.closest('.leaflet-container')?.id, over: ['.map-panel', '.map-info', '.map-top', '.leaflet-control-zoom', '.leaflet-control-attribution', '.map-side', '.loc-pill'].filter((q) => document.querySelector(q) && hits(q)).join(), credit: document.querySelector('.leaflet-control-attribution').textContent };
    }), () => ({}));
    await page.screenshot({ path: path.join(OUT, '84-radartipp.png') });
    const zoom = () => page.evaluate(() => +document.querySelector('.leaflet-proxy').style.transform.match(/scale\(([\d.]+)\)/)[1]);
    const box = await page.locator('#map').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const z0 = await zoom();
    await page.touchscreen.tap(cx - 70, cy - 90);
    await page.waitForTimeout(90);
    const tipGone = !(await page.$('.hint-radar'));
    const ring = !!(await page.$('.tap-ring'));
    await page.touchscreen.tap(cx - 70, cy - 90);
    await page.waitForTimeout(900);
    const z1 = await zoom(), none = !(await page.$('.rp-spot'));
    check('Radar: Tipp „Karte antippen“ verdeckt nichts, der Kreis liegt auf freier Karte und lässt Tippen durch; Open-Meteo genannt (Temperatur am Schild)', mapHint.text === 'Karte antippen: Wetter an diesem Ort' && !mapHint.over && mapHint.under === 'map' && /Open-Meteo$/.test(mapHint.credit), JSON.stringify(mapHint));
    check('Radar: doppelt tippen zoomt, ohne einen Ort zu öffnen; Ring unter dem Finger', ring && z1 === z0 * 2 && none, `${z0} → ${z1}, Ring ${ring}, ohne Ort ${none}`);
    await page.click('[data-map="out"]');
    await page.waitForTimeout(500);
    // Messwert weit über dem Modell: Die Blase zeigt trotzdem dieselbe Temperatur wie danach „Heute“
    api.station = () => ({ weather: { timestamp: new Date().toISOString(), temperature: 30, source_id: 9 }, sources: [{ id: 9, station_name: 'POTSDAM', distance: 4000, height: 48, observation_type: 'synop' }] });
    await page.touchscreen.tap(cx + 70, cy + 80);
    await page.waitForFunction(() => document.querySelector('.rp-bubble b')?.textContent === 'Potsdam' && document.querySelectorAll('.rp-bars i').length > 10 && !/berechnet/.test(document.querySelector('.rp-text').textContent), null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(500);
    const spot = await page.evaluate(() => {
      const v = (q) => document.querySelector(q), r = (e) => e.getBoundingClientRect(), bars = [...document.querySelectorAll('.rp-bars i')], mid = (e) => r(e).left + r(e).width / 2;
      return { name: v('.rp-bubble b')?.textContent, now: v('.rp-now')?.textContent, icon: v('.rp-wx use')?.getAttribute('href'), head: v('.rp-text')?.textContent, say: v('.rp-text b')?.textContent, n: bars.length, legend: r(v('.scale')).height > 10, panel: r(v('.map-panel')).height,
        // der Balken „jetzt“ steht genau über der Marke auf dem Regler
        off: bars.length ? Math.abs(mid(bars[+v('.tl').value]) - mid(v('.tl-now'))) : null, z: v('.leaflet-proxy').style.transform };
    });
    await page.screenshot({ path: path.join(OUT, '84-radar-ort.png') });
    check('Radar: Der Tipp verschwindet beim ersten Tippen auf die Karte', tipGone && !(await page.$('.hint-radar')) && (await page.evaluate(() => /"(test|release)":1/.test(localStorage.getItem('rr:v1:mapHint')))));
    check('Radar: Schild am gewählten Ort; einmal tippen öffnet Blase und Regenverlauf über dem Regler, die Legende bleibt', /Hamburg.*°/.test(pill) && spot.name === 'Potsdam' && /^[-−]?\d+° · [A-ZÄÖÜ]/.test(spot.now) && !!spot.icon && spot.head.length > 10 && !/Potsdam/.test(spot.head) && spot.n === 37 && spot.legend && spot.off < 1.5, JSON.stringify({ pill, ...spot }));
    await page.click('.rp-x');
    await page.waitForTimeout(500);
    const low = await page.evaluate(() => document.querySelector('.map-panel').getBoundingClientRect().height);
    await page.touchscreen.tap(cx + 70, cy + 80);
    await page.waitForFunction(() => document.querySelector('.rp-bubble b')?.textContent === 'Potsdam', null, { timeout: 5000 }).catch(() => {});
    await page.click('.rp-go');
    const to = await page.waitForFunction(() => location.hash === '#heute' && document.querySelector('#today-title')?.textContent === 'Potsdam', null, { timeout: 5000 }).then(() => true, () => false);
    check('Radar: X senkt die Leiste, der Pfeil wechselt zum Ort in „Heute“', low < spot.panel - 60 && to, `${spot.panel} → ${low}, ${to}`);
    const adj = await page.waitForFunction(() => /\d/.test(document.querySelector('.hero-temp')?.textContent || ''), null, { timeout: 8000 }).then(() => page.waitForTimeout(800)).then(() => page.evaluate(async () => {
      const { peekStation } = await import('./js/station.js'), p = (await import('./js/state.js')).currentPlace();
      return { hero: document.querySelector('.hero-temp').textContent.trim(), icon: document.querySelector('.hourly .hr use').getAttribute('href'), say: document.querySelector('#rain-soon strong').textContent, measured: peekStation(p.lat, p.lon)?.temp };
    }));
    check('Radar: Blase und „Heute“ zeigen dieselbe Temperatur, samt Messwert der Station', adj.measured === 30 && spot.now.split(' · ')[0] === adj.hero, `${spot.now} / ${JSON.stringify(adj)}`);
    const noTime = (t) => t.replace(/\d\d:\d\d/, ''); // ein neues Radarbild dazwischen verschiebt nur die Uhrzeit
    check('Radar: Angetippter Ort: Symbol und Regensatz stehen danach genauso in „Heute“', spot.icon === adj.icon && noTime(spot.say) === noTime(adj.say), JSON.stringify([spot.icon, spot.say, adj]));
    // Gewählter Ort selbst (Standort mit vielen Nachkommastellen): Der Wert von „Heute“ steht sofort in der Blase, ohne Abruf
    await page.evaluate(() => { const k = 'rr:v1:selection', s = JSON.parse(localStorage.getItem(k)); Object.assign(s.place, { lat: 52.39848, lon: 13.06548 }); localStorage.setItem(k, JSON.stringify(s)); location.hash = 'radar'; });
    await page.reload();
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10 && document.querySelector('.loc-pill svg'), null, { timeout: 15000 });
    await page.waitForTimeout(1500);
    const asked = [], ask = (r) => { if (/api\.open-meteo\.com.*(&|\?)current=|current_weather|mosmix/i.test(r.url())) asked.push(r.url()); };
    page.on('request', ask);
    const at = await page.evaluate(() => {
      window.firstNow = null;
      new MutationObserver((_, o) => { const e = document.querySelector('.rp-now'); if (e) { window.firstNow = e.textContent; o.disconnect(); } }).observe(document.querySelector('#map'), { subtree: true, childList: true });
      const r = document.querySelector('.loc-dot').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, temp: document.querySelector('.loc-pill').textContent.match(/[-−]?\d+°/)[0] };
    });
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForSelector('.rp-spot', { timeout: 5000 });
    await page.waitForTimeout(1200);
    page.off('request', ask);
    const own = await page.evaluate(() => ({ first: window.firstNow, later: document.querySelector('.rp-now').textContent }));
    // Regler verschieben: Beschriftung nennt den Abstand, Schild und Blase gehen gemeinsam mit; am neuesten Bild wieder der Wert von jetzt
    const slide = async (v) => {
      await page.evaluate((x) => { const r = document.querySelector('.tl'); r.value = x; r.dispatchEvent(new Event('input', { bubbles: true })); }, v);
      await page.waitForTimeout(v ? 300 : 2000); // ganz links lädt das Schild erst die Messungen am Ort
      return page.evaluate(() => ({ in: document.querySelector('.tl-in').textContent, said: document.querySelector('.tl').getAttribute('aria-valuetext'), bubble: document.querySelector('.rp-now').textContent,
        pill: document.querySelector('.loc-pill').textContent.match(/[-−]?\d+°/)?.[0], wet: /rain|drizzle|snow|sleet|few|thunder/.test(document.querySelector('.loc-pill use')?.getAttribute('href') || '') }));
    };
    const mid = await page.evaluate(() => { const t = document.querySelector('.tl'); return +t.value; }), slid = [];
    for (const v of [0, 8, mid + 7, mid + 18, mid]) slid.push(await slide(v));
    const [s0, s1, s2, s3, sNow] = slid;
    check('Radar: Regler nennt den Abstand zu jetzt („in 35 min“), auch für Bildschirmleser', /^vor \d+ min$/.test(s0.in) && /^vor \d+ min$/.test(s1.in) && /^in (25|30|35) min$/.test(s2.in) && /^in (80|85|90) min$/.test(s3.in) && sNow.in === '' && s2.said.includes(s2.in), JSON.stringify(slid.map((x) => x.in)));
    check('Radar: Ortsschild geht mit dem Regler mit und sagt dasselbe wie die Blase', slid.every((x) => x.bubble.startsWith(`${x.pill} · `) && x.wet === /regen|schnee|niesel|gewitter|schauer/i.test(x.bubble)) && sNow.pill === at.temp && new Set(slid.map((x) => x.pill)).size > 1, JSON.stringify(slid));
    check('Radar: Blase am gewählten Ort zeigt sofort den Wert von „Heute“, ohne ihn abzurufen', own.first?.startsWith(at.temp) && own.later.startsWith(at.temp) && asked.length === 0, JSON.stringify({ ...at, ...own, asked }));
    // Regensatz in der Leiste = Regensatz in „Heute“; Modus „Bis morgen“: Das Schild sagt zu jeder Stunde, was die Stundenleiste sagt
    const say = await page.evaluate(() => [...document.querySelectorAll('.rp-text b, .rp-text span:last-child')].map((e) => e.textContent).join(' | '));
    await page.click('.rp-x');
    await page.click('.map-seg label:has([value="tomorrow"])');
    await page.waitForFunction(() => /00$/.test(document.querySelector('.tl-time').textContent) && +document.querySelector('.tl').max > 12, null, { timeout: 8000 }).catch(() => {});
    const byHour = await page.evaluate(async () => {
      const tl = document.querySelector('.tl'), out = {}, wait = () => new Promise((ok) => { setTimeout(ok, 60); });
      for (let v = 0; v <= 14; v++) {
        tl.value = v; tl.dispatchEvent(new Event('input', { bubbles: true })); await wait();
        out[document.querySelector('.tl-time').textContent.match(/(\d\d):00/)?.[1]] = `${document.querySelector('.loc-pill').textContent.match(/[-−]?\d+°/)?.[0]} ${document.querySelector('.loc-pill use')?.getAttribute('href')}`;
      }
      return out;
    });
    await page.click('.tabbar a[data-view="heute"]');
    await page.waitForSelector('#rain-soon strong');
    const strip = await page.evaluate(() => ({ say: [...document.querySelectorAll('#rain-soon .nc-txt > *')].map((e) => e.textContent).join(' | '),
      hours: Object.fromEntries([...document.querySelectorAll('.hourly .hr:not(.hr-now)')].map((e) => [e.querySelector('.hr-t').textContent.match(/\d\d/)?.[0], `${e.querySelector('.hr-temp').textContent.trim()} ${e.querySelector('use').getAttribute('href')}`])) }));
    check('Radar: Regensatz am gewählten Ort steht wortgleich in „Heute“', say.length > 10 && say === strip.say, JSON.stringify([say, strip.say]));
    const off = Object.entries(byHour).filter(([h, x]) => strip.hours[h] !== x);
    check('Radar „Bis morgen“: Ortsschild zeigt zu jeder Stunde Temperatur und Symbol der Stundenleiste', Object.keys(byHour).length === 15 && !off.length, JSON.stringify([off, byHour, strip.hours]));
    api.station = null;
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Neues: ' + e));
    await ctx.close();
  }

  // ---------- 10. Heute: die ersten vier Kacheln breit, kleine drehen sich um, Wischen im Kopf, Zählwerk ----------
  if (turn('10', 14)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await seedFavs(ctx);
    const tiles = ['hours', 'pressure', 'uv', 'aqi', 'wind', 'sun', 'chart', 'humidity', 'precip', 'moon', 'vis', 'pollen'];
    await ctx.addInitScript((order) => localStorage.setItem('rr:v1:tiles', JSON.stringify({ order, hidden: [] })), tiles);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('#aqi-tile .cv-line', { timeout: 15000 }).catch(() => {});
    await splashGone(page);
    await page.waitForTimeout(500);
    const g = await page.evaluate(() => {
      const w = document.querySelector('.tiles-today').offsetWidth, all = [...document.querySelectorAll('.tb')], lines = (e) => Math.round(e.offsetHeight / parseFloat(getComputedStyle(e).lineHeight));
      return { big: all.filter((e) => e.offsetWidth === w).map((e) => e.dataset.tile).join(), curves: [...document.querySelectorAll('.tile-w .cv-line')].length, h24: document.querySelector('.h24-card .hourly').offsetHeight,
        wind: [...document.querySelectorAll('.ws-n p')].map((e) => `${e.innerText.replace(/\s+/g, ' ')} ${lines(e.querySelector('b'))}`).join(), sun: document.querySelectorAll('#tb-sun .sun-mark').length,
        press: document.querySelectorAll('[data-tile="pressure"] .cv').length,
        out: [...document.querySelectorAll('.tb .tile, .tb .tile-back')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.closest('.tb').dataset.tile).join() };
    });
    check('Kacheln: die ersten vier, Stunden und Diagramm breit (und die letzte, die allein steht); breite mit Verlauf, nur der Luftdruck nicht', g.big === 'hours,pressure,uv,aqi,chart,pollen' && g.curves === 2 && !g.press && g.h24 <= 110, JSON.stringify(g));
    check('Wind klein: Wind und Böen je mit Einheit; Sonne klein mit Auf- und Untergang, nichts ragt hinaus', /^\d+ km\/h Wind 1,\d+ km\/h Böen 1$/.test(g.wind) && g.sun === 2 && !g.out, JSON.stringify(g));
    // Achsen: der ganze Tag in 6-Stunden-Schritten, runde Werte links, bei Kurven ein Punkt auf jetzt (nicht beim Niederschlag und nicht, wenn der UV-Index abends schon den nächsten Tag zeigt)
    const axes = await page.evaluate(() => [...document.querySelectorAll('.tiles-today .cv')].map((e) => {
      const xs = [...e.querySelectorAll('.cv-ax span:not(.cv-uhr)')], ys = [...e.querySelectorAll('.cv-y span')], num = ys.map((x) => +x.textContent.replace('.', '').replace(',', '.')), d = e.querySelector('.cv-dot');
      const scale = { uv: '0,6,11', aqi: '0,50,100' }[e.closest('.tb').dataset.tile]; // UV und Luftqualität: immer die ganze Skala
      return { x: xs.map((x) => x.textContent).join(), at: xs.map((x) => Math.round(parseFloat(x.style.left))).join(), y: scale ? num.join() === scale && ys.at(-1).style.top === '0%' : num.length > 1 && num.length < 5 && num.every((v, i) => !i || Math.abs(v - num[i - 1] - (num[1] - num[0])) < 0.01 && v > num[i - 1]), dot: d ? parseFloat(d.style.left) : null, bars: e.closest('.tb').dataset.tile === 'precip', tomorrow: /morgen/.test(e.closest('.tb').querySelector('.tile-title').textContent) };
    }));
    const dayShare = await page.evaluate(() => { const [h, m] = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date()).split(':').map(Number); return ((h * 60 + m) / 1440) * 100; });
    check('Verlauf: 0 bis 24 Uhr mit Marken bei 0, 6, 12, 18, gleichmäßige Werte-Achse (UV 0–11, Luftqualität 0–100), Punkt auf jetzt', axes.length >= 5 && axes.every((a) => a.x === '0,6,12,18' && a.at === '0,25,50,75' && a.y && (a.bars || (a.tomorrow ? a.dot === null : Math.abs(a.dot - dayShare) < 1))), JSON.stringify([dayShare, axes]));
    // Umdrehen
    const flips = await page.$$eval('.flip', (e) => e.map((x) => x.dataset.flip).join());
    const face = () => page.evaluate(() => { const f = document.querySelector('[data-flip="humidity"]'); return [f.querySelector('.flip-btn').getAttribute('aria-pressed'), f.querySelector('.tile').getAttribute('aria-hidden'), f.querySelector('.tile-back').getAttribute('aria-hidden'), new DOMMatrix(getComputedStyle(f.querySelector('.tile-back')).transform).m11.toFixed(0)].join(); });
    const f0 = await face();
    await page.locator('[data-flip="humidity"]').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 160));
    await page.tap('[data-flip="humidity"] .flip-btn');
    await page.waitForTimeout(750);
    const f1 = await face();
    await page.screenshot({ path: path.join(OUT, '100-umgedreht.png') });
    await page.tap('[data-flip="humidity"] .flip-btn');
    await page.waitForTimeout(750);
    const f2 = await face();
    check('Kleine Kachel dreht sich um und zurück', f0 === 'false,false,true,-1' && f1 === 'true,true,false,1' && f2 === f0 && flips === 'wind,humidity,precip,vis', `${flips} | ${f0} | ${f1} | ${f2}`);
    // Wischen im Kopf
    await page.evaluate(() => window.scrollTo(0, 0));
    const cdp = await ctx.newCDPSession(page), hb = await page.locator('.hero-now').boundingBox(), y = hb.y + 60;
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y }] });
    const head = () => page.evaluate(() => ({ text: document.querySelector('.hero-text').innerText, temp: document.querySelector('.hero-temp').textContent, h: document.querySelector('.hero').offsetHeight, hash: location.hash }));
    const strip = await page.$$eval('.hr', (e) => e.map((x) => x.querySelector('.hr-temp').textContent.trim()));
    const h0 = await head();
    // nach rechts: später, danach ohne loszulassen zurück und über jetzt hinaus nach links: früher am Tag
    await touch('touchStart', 60);
    for (let x = 65; x <= 189; x += 4) await touch('touchMove', x);
    await page.waitForTimeout(150);
    const h1 = await head();
    await page.screenshot({ path: path.join(OUT, '101-kopf-wischen.png') });
    for (let x = 185; x >= 39; x -= 4) await touch('touchMove', x);
    await page.waitForTimeout(150);
    const before = await head();
    await touch('touchEnd');
    await page.waitForTimeout(1200);
    // gleich als Erstes nach links
    await touch('touchStart', 300);
    for (let x = 295; x >= 251; x -= 4) await touch('touchMove', x);
    await page.waitForTimeout(150);
    const left = await head();
    await touch('touchEnd');
    await page.waitForTimeout(1200);
    const h2 = await head();
    const hr = (x) => +(x.text.match(/^Heute, (\d\d) Uhr\n/)?.[1] ?? NaN), hNow = await page.evaluate(() => +new Intl.DateTimeFormat('de-DE', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Berlin' }).format(Date.now()).replace(/\D/g, ''));
    check('Kopf: nach links wischen geht zurück bis zum Anfang des Tages – als Erstes und nach dem Wischen nach rechts', hNow < 1 || (hr(before) < hNow && hr(left) < hNow), JSON.stringify([hNow, before.text, left.text]));
    check('Kopf: Wischen nach rechts zeigt die Stunden wie in der Leiste, Loslassen läuft zurück auf jetzt; die Ansicht bleibt', /^(Heute|Morgen), \d\d Uhr\n/.test(h1.text) && h1.temp === strip[12] && h2.text === h0.text && h2.temp === h0.temp && h1.h === h0.h && h2.hash === '#heute', JSON.stringify([h0, h1, strip[12], h2]));
    // Stunde antippen: Der Kopf geht mit, bleibt beim Neuzeichnen dort und läuft nach dem Wischen dorthin zurück
    const hrAt = (t) => page.evaluate((x) => [...document.querySelectorAll('.hr')].findIndex((e) => e.querySelector('.hr-temp').textContent.trim() !== x), t);
    const pick = Math.max(3, await hrAt(h0.temp)), hour = (n) => page.locator('.hr-btn').nth(n).evaluate((e) => e.click());
    const label = await page.locator('.hr .hr-t').nth(pick).textContent();
    await hour(pick);
    await page.waitForTimeout(1000);
    const p1 = await head();
    await page.screenshot({ path: path.join(OUT, '102-stunde-angetippt.png') });
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.waitForTimeout(300);
    const p2 = await head();
    await touch('touchStart', 60);
    for (let x = 65; x <= 129; x += 4) await touch('touchMove', x);
    await page.waitForTimeout(150);
    const p3 = await head();
    await touch('touchEnd');
    await page.waitForTimeout(1200);
    const p4 = await head();
    check('Stunde antippen: Wetterkopf zeigt sie, auch nach dem Neuzeichnen; Wischen läuft dorthin zurück', new RegExp(`^(Heute|Morgen), ${label}\n`).test(p1.text) && p1.temp === strip[pick] && p1.h === h0.h
      && p2.text === p1.text && p3.text !== p1.text && p4.text === p1.text && p4.temp === p1.temp, JSON.stringify([label, strip[pick], p1, p2, p3, p4]));
    // mitten im Lauf den Kopf nur berühren: Er bleibt nicht unterwegs stehen
    await hour(20);
    await page.waitForTimeout(150);
    await touch('touchStart', 60);
    await touch('touchEnd');
    await page.waitForTimeout(1000);
    const p5 = await head();
    await hour(20);
    await page.waitForTimeout(1000);
    const p6 = await head();
    check('Stunde antippen: Berühren hält den Kopf nicht an, erneutes Antippen führt zurück auf jetzt', p5.temp === strip[20] && p6.text === h0.text && p6.temp === h0.temp, JSON.stringify([strip[20], p5, p6]));
    await hour(pick);
    await page.evaluate(() => { location.hash = '#vorschau'; });
    await page.waitForTimeout(400);
    await page.evaluate(() => { location.hash = '#heute'; });
    await page.waitForTimeout(600);
    const p7 = await head();
    check('Stunde antippen: Ansicht gewechselt, danach wieder jetzt', p7.text === h0.text && await page.isHidden('#hour-detail'), JSON.stringify(p7));
    // Zählwerk: alter Stand 11° mehr (jede Ziffer anders), dann neu gezeichnet (Fenster breiter: drei Spalten)
    const real = h2.temp;
    await page.evaluate((old) => { document.querySelector('.hero-temp').textContent = old; }, `${parseInt(real, 10) + 11}°`);
    await page.setViewportSize({ width: 760, height: 900 });
    const roll = await page.waitForFunction(() => { const e = document.querySelector('.hero-temp'), r = [...e.querySelectorAll('.roll')]; return r.length && { text: e.textContent, rows: r.map((x) => x.dataset.r.split('\n').join('')).join() }; }, null, { timeout: 3000 }).then((x) => x.jsonValue(), () => ({}));
    await page.waitForTimeout(1100);
    const calm = await page.evaluate(() => ({ html: document.querySelector('.hero-temp').innerHTML, cols: getComputedStyle(document.querySelector('.tiles-today')).gridTemplateColumns.split(' ').length }));
    check('Zählwerk: Ziffern rollen auf den neuen Wert, im Text steht er sofort; ab 720 px drei Spalten', roll.text === real && roll.rows.length > 1 && calm.html === real && calm.cols === 3, JSON.stringify([real, roll, calm]));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Kacheln: ' + e));
    await ctx.close();
  }

  // ---------- 11. Tagesdetail: Kacheln mit Bild, Mond über dem Blatt; Radar: Uhrzeit des angetippten Orts, Quellen als Streifen ----------
  if (turn('11', 12)) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    // Zwei Orte auf derselben Karte, zwischen denen in den Testdaten die Zeitzone wechselt (tests/mock.cjs: tzFor, 3° um Tokio)
    const tokio = { id: 4, name: 'Grenzort', admin: '', country: 'Japan', cc: 'JP', lat: 35.69, lon: 136.9, tz: 'Asia/Tokyo' };
    const near = { ...tokio, id: 5, name: 'Nachbarort', lat: 35.99, lon: 136.5, tz: undefined }; // seine Zeitzone (UTC) kommt erst mit dem Wetter
    await ctx.addInitScript(([p, f]) => {
      localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p }));
      localStorage.setItem('rr:v1:favorites', JSON.stringify([p, f]));
      localStorage.setItem('rr:v1:mapHint', JSON.stringify({ test: 1, release: 1 }));
    }, [tokio, near]);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE + '#vorschau');
    await page.waitForSelector('[data-day-row="1"]', { timeout: 15000 });
    await splashGone(page);
    await page.click('[data-day-row="1"]');
    await page.waitForSelector('.sheet.show .day-tiles');
    await page.waitForTimeout(500);
    // Umdrehen zeigt den Verlauf genau dieses Tages (morgen: ohne Punkt für jetzt)
    const turned = async () => page.evaluate(() => { const e = document.querySelector('[data-flip="d-wind"]'); return { on: e.classList.contains('on'), x: [...e.querySelectorAll('.cv-ax span:not(.cv-uhr)')].map((x) => x.textContent).join(), dot: !!e.querySelector('.cv-dot'), y: e.querySelectorAll('.cv-y span').length > 1, text: e.querySelector('.bk-f').textContent }; });
    await page.tap('[data-flip="d-wind"] .flip-btn');
    await page.waitForTimeout(700);
    const t1 = await turned();
    await page.screenshot({ path: path.join(OUT, '110b-tagesdetail-verlauf.png') });
    await page.tap('[data-flip="d-wind"] .flip-btn');
    await page.waitForTimeout(700);
    const t2 = await turned();
    check('Tagesdetail: Windkachel dreht sich um, 24 Stunden dieses Tages mit Achsen, und zurück', t1.on && t1.x === '0,6,12,18' && !t1.dot && t1.y && /^Böen \d+\skm\/h\sum\s\d+\sUhr$/.test(t1.text) && !t2.on, JSON.stringify([t1, t2]));
    const t = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.day-tiles > *')], box = (e) => e.getBoundingClientRect(), q = (s) => document.querySelector(`.day-tiles ${s}`);
      return { names: all.map((e) => e.querySelector('.tile-title').textContent).join(), pairs: all.every((e, i) => i % 2 || (Math.abs(box(e).top - box(all[i + 1]).top) < 1 && box(e).left < box(all[i + 1]).left)),
        sun: q('.sun-h span').textContent, weight: +getComputedStyle(q('.sun-h')).fontWeight < +getComputedStyle(q('.sun-t b')).fontWeight, inArc: box(q('.sun-h')).bottom < box(q('.sun-arc')).bottom,
        temps: [...document.querySelectorAll('[aria-labelledby="d-temp"] .tile-big > span[style]')].map((e) => getComputedStyle(e).color), flips: [...document.querySelectorAll('.day-tiles .flip')].map((e) => e.dataset.flip).join(), press: !!q('[aria-labelledby="d-pressure"] .cv'), bars: document.querySelectorAll('.day-bars i').length,
        word: q('[aria-labelledby="d-vis"] .vis-line b')?.textContent || '', baro: q('[aria-labelledby="d-druck"]').innerText.replace(/\s+/g, ' '), dew: q('[aria-labelledby="d-rh"] .tile-foot').textContent, sky: getComputedStyle(q('.cloud-tile')).backgroundImage.startsWith('linear-gradient'), hills: !!q('.vis-card .scene'), out: all.filter((e) => e.scrollWidth > e.clientWidth + 1).length,
        high: all.map((e) => Math.round(box(e).height)), stars: [...new Set([...document.querySelectorAll('.day-tiles .moon-stars circle')].map((e) => getComputedStyle(e).animationName + getComputedStyle(e).animationDuration))].join() };
    });
    check('Tagesdetail: Luftfeuchtigkeit und Luftdruck nicht höher als die höchste Kachel darüber, Sterne beim Mond funkeln', t.high.at(-1) === t.high.at(-2) && t.high.at(-1) <= Math.max(...t.high.slice(0, 8)) && t.stars === 'fx-twinkle3.6s', JSON.stringify([t.high, t.stars]));
    await page.evaluate(() => document.querySelector('.day-tiles').scrollIntoView());
    await page.screenshot({ path: path.join(OUT, '110-tagesdetail.png') });
    // Vergleich der Höchstwerte: morgen mit heute, übermorgen mit dem Vortag, heute mit morgen
    const look = () => page.evaluate(() => { const e = document.querySelector('[aria-labelledby="d-temp"]'); return { max: +e.querySelector('.tile-big span').textContent.replace('−', '-').replace('°', ''), vs: e.querySelector('.temp-vs').textContent, foot: e.querySelector('.temp-than').textContent, flush: Math.abs(e.querySelector('.temp-vs b').getBoundingClientRect().left - e.querySelector('.temp-than').getBoundingClientRect().left) < 1 }; });
    const go = async (k) => { await page.click(`.sheet [data-nav="${k}"]`); await page.waitForTimeout(400); return look(); };
    const d1 = await look(), d2 = await go(1);
    await go(-1);
    const d0 = await go(-1);
    await go(1);
    const say = (a, b) => (a === b ? 'Gleich' : `${Math.abs(b - a)}° ${b > a ? 'wärmer' : 'kälter'}`);
    check('Tagesdetail: Temperatur gegen den Vortag, heute gegen morgen – passend zu den gezeigten Werten, zweite Zeile bündig mit der Zahl', d1.vs === say(d0.max, d1.max) && d2.vs === say(d1.max, d2.max) && d0.vs === d1.vs
      && /^(als|wie) heute$/.test(d1.foot) && /^(als|wie) am Vortag$/.test(d2.foot) && /^(wird|bleibt) es morgen$/.test(d0.foot) && [d0, d1, d2].every((x) => x.flush), JSON.stringify([d0, d1, d2]));
    check('Tagesdetail: Kacheln in der gewünschten Ordnung, je zwei nebeneinander, nichts ragt hinaus', t.names === 'Temperatur,Niederschlag,Wind max.,UV-Index,Sonne,Mond,Bewölkung,Sichtweite,Luftfeuchtigkeit,Luftdruck im Mittel' && t.pairs && !t.out, JSON.stringify(t));
    check('Tagesdetail: Temperaturen in ihren Farben, Sonnenstunden („4 Std. 18 Min.“) im Bogen und schlanker als die Uhrzeiten, Himmel, Landschaft, Barometer, Verläufe, Balken',
      t.temps.length === 2 && t.temps[0] !== t.temps[1] && /^(\d+ Std\.)?( ?\d+ Min\.)?$/.test(t.sun) && t.weight && t.inArc && t.sky && t.hills && t.word && /^Taupunkt −?\d+°$/.test(t.dew) && t.flips === 'd-wind,d-uv,d-cloud,d-vis,d-rh' && !t.press && /^Luftdruck im Mittel \d+ hPa (Tiefdruck|Normal|Hochdruck), (steigt|fällt|konstant)$/i.test(t.baro) && t.bars === 4, JSON.stringify(t));
    const layers = () => page.evaluate(() => `${!!document.querySelector('.layer')},${!!document.querySelector('.sheet.show')}`);
    const seen = [];
    for (const shut of [() => page.keyboard.press('Escape'), () => page.goBack()]) {
      await page.click('.day-tiles [data-moon]');
      await page.waitForSelector('.moon-date');
      seen.push(await layers());
      await shut();
      await page.waitForFunction(() => !document.querySelector('.layer'), null, { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(150);
      seen.push(await layers());
    }
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector('.sheet.show'), null, { timeout: 3000 }).catch(() => {});
    seen.push(await layers());
    check('Tagesdetail: großer Mond liegt über dem Blatt; Escape und Zurück schließen erst ihn, dann das Blatt', seen.join(' ') === 'true,true false,true true,true false,true false,false', seen.join(' '));
    // Radar
    await page.click('.tabbar a[data-view="radar"]');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10 && document.querySelector('.loc-pill svg'), null, { timeout: 15000 });
    const clock = () => page.evaluate(() => [document.querySelector('.tl-time').textContent, document.querySelector('.tl-in').textContent, [...document.querySelectorAll('.tl-end')].map((e) => e.textContent).join(' ')]);
    const strip = await page.evaluate(() => { const a = document.querySelector('.leaflet-control-attribution').getBoundingClientRect(), m = document.querySelector('#map').getBoundingClientRect(); return [a.left - m.left, m.right - a.right, m.bottom - a.bottom, a.height].map(Math.round); });
    check('Quellen: Streifen über die ganze Breite, bündig am unteren Kartenrand, eine Zeile', strip.join() === '0,0,0,19', strip.join());
    const c0 = await clock();
    const at = await page.evaluate(([p, q]) => {
      // Lage aus dem Schild des gewählten Orts und dem Maßstab der Karte (Mercator)
      const pin = document.querySelector('.loc-pin').getBoundingClientRect(), k = +document.querySelector('.leaflet-proxy').style.transform.match(/scale\(([\d.]+)\)/)[1] * 512;
      const y = (lat) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
      return [pin.left + pin.width / 2 + ((q.lon - p.lon) / 360) * k, pin.top + pin.height / 2 + (y(q.lat) - y(p.lat)) * k];
    }, [tokio, near]);
    // Sein Wetter (mit der Zeitzone) kommt erst nach dem Radar: Die Ansage muss trotzdem in seiner Ortszeit stehen
    let weatherGo; const radarFirst = new Promise((ok) => { weatherGo = ok; });
    await page.route((u) => u.hostname === 'api.open-meteo.com' && /35\.99/.test(u.href), async (route) => { await radarFirst; await route.fallback(); });
    await page.touchscreen.tap(at[0], at[1]);
    await page.waitForFunction(() => document.querySelector('.rp-bars').children.length > 10, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500); // das Radar ist da, seine Vorhersage noch nicht
    weatherGo();
    await page.waitForFunction(() => document.querySelector('.tl-in').textContent && document.querySelector('.rp-bubble svg'), null, { timeout: 8000 }).catch(() => {});
    await page.waitForFunction(() => /\d\d:\d\d/.test(document.querySelector('.rp-text').textContent), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500); // auch nachdem sein Wetter (mit eigener Zeitzone) da ist
    const c1 = await clock(), name = await page.textContent('.rp-bubble b').catch(() => '');
    const told = await page.evaluate(() => [document.querySelector('.rp-text').textContent, document.querySelector('.rp-bars').getAttribute('aria-label') || '']);
    const times = told.join(' ').match(/\d\d:\d\d/g) || [], nowUtc = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
    check('Radar: Ansage und Balken in der Ortszeit des angetippten Orts, auch wenn sein Wetter erst nach dem Radar kommt', times.length > 0 && times.every((x) => { const [h, m] = x.split(':').map(Number), d = (h * 60 + m - nowUtc + 36 * 60) % (24 * 60) - 12 * 60; return Math.abs(d) <= 150; }), JSON.stringify([told, nowUtc]));
    await page.screenshot({ path: path.join(OUT, '111-radar-ortszeit.png') });
    await page.click('.rp-x');
    await page.waitForTimeout(200);
    const c2 = await clock(), min = (x) => { const [h, m] = x[0].slice(-5).split(':').map(Number); return h * 60 + m; };
    check('Radar: Uhrzeit springt auf den angetippten Ort um („in Nachbarort“) und beim Schließen zurück', name === 'Nachbarort' && c1[1] === 'in Nachbarort' && c0[1] === '' && c2[1] === '' && c2[0] === c0[0] && (min(c0) - min(c1) + 24 * 60) % (24 * 60) === 9 * 60, JSON.stringify([c0, c1, c2, name, at]));
    // kleine Uhrzeiten unter den Enden der Zeitleiste: dieselbe Zeitzone wie die Uhrzeit darüber, unter dem Balken und innerhalb der Leiste
    const ends = (x) => (x[2].match(/\d\d:\d\d/g) || []).map((t) => min([t])), lag = (a, b) => (b - a + 24 * 60) % (24 * 60);
    const fits = await page.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), t = r('.tl-track'), p = r('.map-panel'); return [...document.querySelectorAll('.tl-end')].map((e) => e.getBoundingClientRect()).every((b) => b.width > 10 && b.top >= t.top + 21 && b.bottom <= p.bottom && b.left >= t.left && b.right <= t.right); });
    check('Radar: Uhrzeiten an beiden Enden der Zeitleiste, in der Ortszeit', fits && ends(c0).length === 2 && ends(c1).length === 2 && lag(ends(c0)[0], min(c0)) === 90 && lag(min(c0), ends(c0)[1]) === 90 && lag(ends(c1)[1], ends(c0)[1]) === 9 * 60 && c2[2] === c0[2], JSON.stringify([c0, c1, c2, fits]));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Tagesdetail: ' + e));
    await ctx.close();
  }

  // ---------- 9. Tablet quer und Computer: Seitenleiste, Übersicht, wachsende Radarkarte, Einstellungen; Drehen ----------
  for (const [label, w, dark] of [['Tablet', { width: 1180, height: 820 }, false], ['Computer dunkel', { width: 1440, height: 900 }, true]]) {
    if (!turn('9: ' + label, 14)) continue;
    const ctx = await browser.newContext({ viewport: w, hasTouch: !dark, colorScheme: dark ? 'dark' : 'light', locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await seedFavs(ctx);
    const page = await ctx.newPage(), tag = dark ? 'computer' : 'tablet';
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForFunction(() => document.querySelector('#over-chart svg') && +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 }).catch(() => {});
    await splashGone(page);
    await page.waitForTimeout(600);
    const rect = (q) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }, q);
    const hero = await rect('.hero'), slot = await rect('#radar-slot'), card = await rect('.radar'), strip = await rect('.h24-card');
    await page.screenshot({ path: path.join(OUT, `90-${tag}-uebersicht.png`) });
    check(`${label}: Übersicht mit Radarkarte auf ihrem Platz, unten bündig mit den Stunden`, await page.evaluate(() => location.hash) === '#uebersicht' && slot.join() === card.join() && Math.abs(card[1] + card[3] - strip[1] - strip[3]) <= 1 && !(await page.isVisible('.tabbar')) && await page.isVisible('.side'), JSON.stringify({ hero, slot, card, strip }));
    await page.click('.radar .map-info');
    const info = await page.waitForSelector('.sheet.show', { timeout: 3000 }).then(() => page.textContent('.sheet-title'), () => '');
    await page.waitForTimeout(400);
    await page.click('.sheet-close');
    await page.waitForTimeout(400);
    await page.click('.map-grow');
    await page.waitForTimeout(700);
    const full = await rect('.radar');
    await page.screenshot({ path: path.join(OUT, `91-${tag}-radar.png`) });
    await page.click('.map-shrink');
    await page.waitForTimeout(700);
    const small = await rect('.radar');
    check(`${label}: Infoknopf in der Radarkarte; sie wächst auf die ganze Fläche und schrumpft zurück`, info === 'Was zeigt die Karte?' && full.join() === [230, 0, w.width - 230, w.height].join() && small.join() === card.join(), JSON.stringify({ info, full, small }));
    await page.click('.side a[data-view="heute"]');
    await page.waitForSelector('#tb-wind');
    const hero2 = await rect('.hero'), strip2 = await rect('.h24-card');
    await page.screenshot({ path: path.join(OUT, `92-${tag}-heute.png`) });
    check(`${label}: „Heute“ – der Wetterkopf beginnt an derselben Stelle, die Stunden stehen gleich hoch daneben, die Karte ist weg`, hero2.slice(0, 2).join() === hero.slice(0, 2).join() && strip2[1] === hero2[1] && strip2.slice(2).join() === hero2.slice(2).join() && !(await page.isVisible('#map')), JSON.stringify({ hero2, strip2 }));
    await page.click('[data-moon]');
    const moon = !!(await page.waitForSelector('.moon-big', { timeout: 3000 }).catch(() => null));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.layer'), null, { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
    await page.click('.side [data-side="settings"]');
    await page.waitForSelector('.sheet.show .set');
    await page.waitForTimeout(400);
    const set = await page.evaluate(() => [document.querySelector('.sheet-title').textContent, document.querySelector('.sheet').offsetHeight <= innerHeight, location.hash].join());
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.sheet.show') && !history.state?.sheet);
    await page.click('.side a[data-view="klima"]');
    await page.waitForSelector('.clim-table');
    const kl = await page.evaluate(() => document.querySelector('#clim-table').getBoundingClientRect().left > document.querySelector('.clim-hero').getBoundingClientRect().right);
    await page.screenshot({ path: path.join(OUT, `93-${tag}-klima.png`) });
    await page.click('.side-favs .fm-row >> nth=1');
    const stays = await page.waitForFunction(() => location.hash === '#klima' && /Hamburg/.test(document.querySelector('#view-klima .lt-sub')?.textContent), null, { timeout: 5000 }).then(() => true, () => false);
    check(`${label}: großer Mond, Einstellungen, Klima zweispaltig, Favorit wechselt in der offenen Ansicht`, moon && set === 'Einstellungen,true,#heute' && kl && stays, JSON.stringify({ moon, set, kl, stays }));
    await page.click('.side a[data-view="uebersicht"]');
    await page.waitForSelector('#over-chart svg');
    await page.setViewportSize({ width: 820, height: 1180 });
    const up = await page.waitForFunction(() => location.hash === '#heute' && document.querySelector('.tabbar').offsetHeight > 40 && !document.querySelector('.side').offsetHeight && !document.querySelector('#map').offsetHeight, null, { timeout: 5000 }).then(() => true, () => false);
    check(`${label}: ins Hochformat gedreht – wieder Tableiste und „Heute“, nichts ragt hinaus`, up && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => `${label}: ` + e));
    await ctx.close();
  }

  // ---------- 12. Zeitleiste im Kopf, Regler im Radar, große Schrift ----------
  if (turn('12', 14)) {
    api.dwdRadar = true;
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    const long = { id: 5, name: 'Neustadt an der Weinstraße', admin: 'Rheinland-Pfalz', country: 'Deutschland', cc: 'DE', lat: 52.52, lon: 13.4, tz: 'Europe/Berlin' };
    await ctx.addInitScript((p) => { localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p })); localStorage.setItem('rr:v1:favorites', JSON.stringify([p])); }, long);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('.hero-temp');
    await page.waitForSelector('#rain-soon');
    const way = await page.evaluate(() => {
      const box = (e) => e.getBoundingClientRect(), marks = [...document.querySelectorAll('.hero-way .hw-t')].filter((e) => e.checkVisibility()).map((e) => [e.textContent, box(e).left, box(e).right]).sort((a, b) => a[1] - b[1]);
      const h1 = document.querySelector('#today-title');
      const chart = [...document.querySelectorAll('#chart24 .xt')].sort((a, b) => a.getAttribute('x') - b.getAttribute('x')).map((e) => e.textContent);
      const jetzt = [...document.querySelectorAll('#chart24 .xt')].find((e) => e.textContent === 'Jetzt'), nowX = +document.querySelector('#chart24 .now-mark line').getAttribute('x1');
      const line = Math.abs(nowX - jetzt.getAttribute('x')) < 1;
      return { marks, chart, line, hero: document.querySelector('.hero-now').offsetHeight, weight: getComputedStyle(document.querySelector('.hw-t')).fontWeight, h1: [h1.scrollHeight <= h1.clientHeight + 1, h1.scrollWidth <= h1.clientWidth + 1].join() };
    });
    check('Kopf: Zeitleiste mit „Jetzt“, nicht fett, nichts überlappt, Kopf bleibt 189 px hoch', way.marks.some((m) => m[0] === 'Jetzt') && way.marks.length >= 3 && way.marks.every((m, i, a) => !i || m[1] > a[i - 1][2]) && way.weight === '400' && way.hero === 189, JSON.stringify(way));
    check('Diagramm: dieselbe Zeitachse wie im Kopf (bis zur selben Stunde), der Strich steht auf „Jetzt“', way.chart.includes('Jetzt') && way.chart.at(-1) === way.marks.at(-1)[0] && way.chart.length >= 3 && way.line, JSON.stringify([way.chart, way.line]));
    check('Langer Ortsname steht ganz da (zwei Zeilen)', way.h1 === 'true,true', way.h1);
    await page.click('.tabbar a[data-view="radar"]');
    await page.waitForFunction(() => +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 });
    const now = () => page.evaluate(() => document.querySelector('.tl-track').style.getPropertyValue('--now'));
    const bar = await page.evaluate(() => { const t = document.querySelector('.tl-track').getBoundingClientRect(), n = document.querySelector('.tl-now').getBoundingClientRect(), g = getComputedStyle(document.querySelector('.tl-track'), '::before').backgroundImage; return { at: (n.left + n.width / 2 - t.left) / t.width, solid: /linear-gradient/.test(g), hatch: /repeating-linear-gradient/.test(g) }; });
    check('Radar: Regler links voll, rechts schraffiert, der Strich dazwischen auf „jetzt“', bar.solid && bar.hatch && bar.at > 0.3 && bar.at < 0.7 && /\* 0\.\d+/.test(await now()), JSON.stringify([bar, await now()]));
    check('Radar: Regenbalken haben auch ohne gewählten Ort einen Namen', !!(await page.getAttribute('.rp-bars', 'aria-label')));
    const label = await page.$eval('.loc-pill i', (e) => ({ text: e.textContent.replace(/\s+/g, ' '), cut: e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1 }));
    check('Radar: langer Ortsname steht ganz auf der Karte', label.text === 'Neustadt an der Weinstraße' && !label.cut, JSON.stringify(label));
    for (const pct of [130, 150, 200]) {
      await page.evaluate((p) => document.documentElement.style.setProperty('font-size', `${p}%`, 'important'), pct);
      const bad = [];
      for (const v of ['heute', 'klima']) {
        await page.evaluate((x) => { location.hash = `#${x}`; }, v);
        await page.waitForSelector(v === 'heute' ? '#view-heute .moon-tile' : '#view-klima .clim-table tbody tr', { timeout: 20000 });
        await page.waitForTimeout(400);
        // Abgeschnitten, aus der Karte ragend oder übereinander: gemessen am Text selbst
        bad.push(...await page.evaluate((x) => {
          const box = document.querySelector(x === 'heute' ? '#view-heute .moon-tile' : '#view-klima .clim-col'), out = [], seen = [], edge = box.getBoundingClientRect().right;
          for (const e of box.querySelectorAll('.tile-label, .moon-now b, .moon-now span, .moon-next dt, .moon-next dd, .clim-tile-l span, .clim-tile-v, .clim-tile-s, .clim-line span, .clim-table :is(tbody, tfoot) :is(th, td)')) {
            if (!e.textContent.trim()) continue;
            const r = document.createRange(); r.selectNodeContents(e);
            const b = r.getBoundingClientRect(), t = e.textContent.trim();
            if (b.right > edge || e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') out.push(`${x}: ${t} abgeschnitten`);
            for (const [o, name] of seen) if (Math.min(b.right, o.right) - Math.max(b.left, o.left) > 1 && Math.min(b.bottom, o.bottom) - Math.max(b.top, o.top) > 4) out.push(`${x}: ${t} über ${name}`);
            seen.push([b, t]);
          }
          return out;
        }, v));
      }
      check(`Schrift ${pct} %: Mondkachel und Klima ganz lesbar, nichts übereinander`, !bad.length, [...new Set(bad)].slice(0, 6).join(', '));
    }
    for (const pct of [150, 200]) {
      await page.evaluate((p) => document.documentElement.style.setProperty('font-size', `${p}%`, 'important'), pct);
      await page.waitForFunction(() => document.documentElement.classList.contains('big-text'));
      const bad = [];
      for (const v of ['heute', 'vorschau', 'orte']) {
        await page.evaluate((x) => { location.hash = `#${x}`; }, v);
        await page.waitForSelector(`#view-${v}:not([hidden])`);
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(OUT, `12-schrift-${pct}-${v}.png`), fullPage: true });
        bad.push(...await page.evaluate((x) => [...document.querySelectorAll(`#view-${x} :is(h1, .loc-sub, .hero-now *, .nc *, .day-row, .day-row *, .row-title, .row-sub, .group-head *)`)]
          .filter((e) => e.checkVisibility() && !e.closest('.sr-only, .fx, svg') && (e.getBoundingClientRect().right > innerWidth + 1 || (getComputedStyle(e).overflow !== 'visible' && e.scrollWidth > e.clientWidth + 1))).map((e) => `${x}: ${e.className || e.localName}`), v));
        if (v === 'heute') bad.push(...await page.evaluate(() => {
          const r = (q) => document.querySelector(q).getBoundingClientRect(), out = [];
          const says = document.querySelector('.hero-text');
          if (!says.checkVisibility() || says.textContent.trim().length < 10) out.push('Fazit fehlt');
          if (r('.hero-text').top < r('.hero-side').bottom || r('.hero-text').bottom > r('.hero-way').top) out.push('Fazit liegt nicht zwischen Werten und Zeitleiste');
          if (r('.hero-side').top < r('.hero-temp').bottom - 8) out.push('Angaben neben der Temperatur');
          if (r('.hero-way').bottom > r('.hero-now').bottom) out.push('Zeitleiste ragt hinaus');
          return out;
        }));
      }
      check(`Schrift ${pct} %: Kopf untereinander mit Fazit, nichts abgeschnitten`, !bad.length, [...new Set(bad)].join(', '));
    }
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Große Schrift: ' + e));
    await ctx.close();
    api.dwdRadar = false;
  }

  // ---------- Auswertung ----------
  if (only) await shortTest(browser, BASE, allErrors);
  // ---------- 13. Radar auf flachen und breiten Bildschirmen: nichts liegt übereinander ----------
  if (turn('13', 12)) {
    const place = { id: 2950159, name: 'Berlin', admin: 'Land Berlin', country: 'Deutschland', cc: 'DE', lat: 52.52437, lon: 13.41053, tz: 'Europe/Berlin' };
    for (const [w, h] of [[844, 390], [568, 320], [375, 553], [1440, 900], [1100, 420]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, reducedMotion: 'reduce', locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
      await routeApis(ctx, { hint: true });
      await ctx.addInitScript((p) => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: p })), place);
      const page = await ctx.newPage();
      const errors = []; watch(page, errors);
      await page.goto(BASE + '#radar');
      await page.waitForSelector('.hint-radar p', { timeout: 15000 });
      await page.evaluate(() => Promise.all(document.querySelector('.hint-radar').getAnimations().map((x) => x.finished))); // erst messen, wenn er liegt
      const clash = () => page.evaluate(() => {
        const boxes = ['.map-seg', '[data-map="in"]', '[data-map="out"]', '[data-map="center"]', '.map-info', '.map-shrink', '.radar:not(.place-open) .loc-pill', '.hint-radar', '.map-panel', '.leaflet-control-attribution']
          .map((q) => [q, document.querySelector(q)]).filter(([, e]) => e && getComputedStyle(e).visibility !== 'hidden').map(([q, e]) => [q, e.getBoundingClientRect()]).filter(([, r]) => r.width);
        const out = boxes.filter(([, r]) => r.top < 0 || r.left < 0 || r.right > innerWidth).map(([q]) => `${q} außerhalb`);
        boxes.forEach(([a, r], i) => boxes.slice(i + 1).forEach(([b, s]) => { if (r.left < s.right - 1 && r.right > s.left + 1 && r.top < s.bottom - 1 && r.bottom > s.top + 1) out.push(`${a} über ${b}`); }));
        return out.join();
      });
      const hint = await page.evaluate(() => Math.round(document.querySelector('.hint-radar').getBoundingClientRect().height)), idle = await clash();
      await page.screenshot({ path: path.join(OUT, `130-radar-${w}x${h}.png`) });
      const m = await page.locator('#map').boundingBox();
      await page.mouse.click(m.x + m.width * 0.3, m.y + Math.min(m.height * 0.6, m.height - 40));
      await page.waitForSelector('.place-open');
      await page.waitForTimeout(600);
      const open = await clash();
      check(`Radar ${w}×${h}: Knöpfe, Tipp und Leiste liegen nicht übereinander, auch mit offenem Ort`, !idle && !open && hint < 130, JSON.stringify({ hint, idle, open }));
      allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => `Radar ${w}×${h}: ${e}`));
      await ctx.close();
    }
  }

  // ---------- 14. „Weitere Werte“, Tageslimit, gleiche Ortsnamen, Vorlesetext der Tage ----------
  if (turn('14', 14)) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await seedFavs(ctx);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('#aqi-tile', { timeout: 15000 });
    await splashGone(page);
    const tiles = await page.$$eval('.tb', (e) => e.map((x) => x.dataset.tile).join());
    const shut = await page.isHidden('#more-list');
    await page.click('#more-btn');
    const rows = await page.$$eval('#more-list > div', (e) => e.map((x) => [...x.children].map((c) => c.textContent).join(': ')));
    await page.evaluate(() => window.dispatchEvent(new Event('offline'))); // zeichnet neu
    check('Weitere Werte: Grundordnung, zugeklappt, Luftfeuchtigkeit und Luftdruck als Zeilen, bleibt beim Neuzeichnen offen',
      tiles === 'hours,chart,sun,wind,precip,uv,aqi,vis,pollen,moon' && shut && rows.length === 2 && /^Luftfeuchtigkeit: \d+\s?%$/.test(rows[0]) && /^Luftdruck: \d+ hPa, (konstant|steigt|fällt)\s\(3\sStd\.\)$/.test(rows[1]) && await page.isVisible('#more-list'), JSON.stringify({ tiles, shut, rows }));
    const arc = await page.evaluate(() => { const t = document.querySelector('#tb-sun .sa-txt'); return { text: t?.textContent, w: t?.getBBox().width }; });
    check('Sonnendauer ausgeschrieben und im Bogen', /^(\d+ Std\.)?( ?\d+ Min\.)? Sonne$/.test(arc.text) && arc.w < 128, JSON.stringify(arc));
    await page.screenshot({ path: path.join(OUT, '140-heute.png'), fullPage: true });
    // alles ausblenden, was sich ausblenden lässt: Jeder Wert steht als Zeile da
    await page.evaluate(() => { const t = document.querySelectorAll('.tb'); localStorage.setItem('rr:v1:tiles', JSON.stringify({ order: [...t].map((x) => x.dataset.tile), hidden: ['chart', 'sun', 'wind', 'precip', 'uv', 'aqi', 'vis', 'pollen', 'moon', 'humidity', 'pressure'] })); });
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#more-list > div').length === 10, null, { timeout: 15000 }).catch(() => {});
    await page.click('#more-btn');
    const every = await page.$$eval('#more-list > div', (e) => e.map((x) => [...x.children].map((c) => c.textContent).join(': ')));
    await page.screenshot({ path: path.join(OUT, '141-weitere-werte.png'), fullPage: true });
    check('Weitere Werte: alles Ausgeblendete mit seinem Wert', every.length === 10 && every.every((t) => /: \S/.test(t) && !/NaN|undefined|null/.test(t)), JSON.stringify(every));
    await page.evaluate(() => localStorage.removeItem('rr:v1:tiles'));
    // Vorschau: Wochentag nur einmal vorgelesen
    await page.click('.tabbar a[data-view="vorschau"]');
    await page.waitForSelector('.day-row');
    const said = await page.$$eval('.day-row', (e) => e.map((x) => x.getAttribute('aria-label').split(':')[0]));
    check('Vorschau: Wochentag nur einmal, heute und morgen mit Datum', /^Heute, \S+tag|^Heute, Mittwoch/.test(said[0]) && /^Morgen, /.test(said[1]) && said.slice(2).every((t) => /^(Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag), \d+\. \S+$/.test(t)), said.slice(0, 4).join(' | '));
    // Suche: zweimal München
    await page.click('.tabbar a[data-view="orte"]');
    await page.fill('#q', 'München');
    await page.waitForFunction(() => document.querySelectorAll('#search-results .row-main').length === 2);
    const found = await page.$$eval('#search-results .row-text', (e) => e.map((x) => [...x.children].map((c) => c.textContent).join(' | ')));
    await page.screenshot({ path: path.join(OUT, '142-suche.png') });
    check('Suche: Gleiche Namen mit Gemeinde und Landkreis', found.join(' / ') === 'München | Bayern, Deutschland / München | Hutthurm, Landkreis Passau | Bayern, Deutschland', found.join(' / '));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Weitere Werte: ' + e));
    await ctx.close();

    // Tageslimit an einem Ort ohne gespeicherte Daten (außerhalb Deutschlands, dort gibt es keinen Ersatz)
    const c2 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(c2);
    await seedFavs(c2);
    await c2.addInitScript(() => localStorage.setItem('rr:v1:splash', '1')); // die Uhr steht: Das Startbild bliebe liegen
    const p2 = await c2.newPage(), e2 = []; watch(p2, e2);
    const start = Date.UTC(2026, 11, 12, 23, 40);
    let sim = start;
    api.now = () => Math.floor(sim / 1000);
    await p2.clock.install({ time: sim });
    const pass = async (ms) => { sim += ms; await p2.clock.runFor(ms); };
    await p2.goto(BASE);
    for (let i = 0; i < 40 && !(await p2.$('#aqi-tile')); i++) { await pass(500); await new Promise((r) => setTimeout(r, 100)); }
    api.fail = 'tag';
    await p2.evaluate(async () => { const S = await import('./js/state.js'); S.selectPlace({ id: 1850147, name: 'Tokio', admin: 'Tokio', country: 'Japan', cc: 'JP', lat: 35.6895, lon: 139.69171, tz: 'Asia/Tokyo' }); });
    for (let i = 0; i < 40 && !(await p2.$('#view-heute .error-card')); i++) { await pass(500); await new Promise((r) => setTimeout(r, 100)); }
    const card = (await p2.textContent('#view-heute')).replace(/\s+/g, ' '), saved = await p2.$$eval('[data-action="pick-saved"]', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
    await p2.screenshot({ path: path.join(OUT, '143-tageslimit.png') });
    check('Tageslimit: Uhrzeit (Gerätezeit), Radar und gespeicherte Orte, kein „Erneut versuchen“', /Wetterdaten wieder ab 01:00 Uhr/.test(card) && /Regenradar ansehen/.test(card) && !/Erneut/.test(card) && saved.length > 0 && saved.every((t) => /Stand: .*°/.test(t)), JSON.stringify({ card: card.slice(0, 260), saved }));
    api.fail = null;
    await pass(10 * 60000);
    const early = !!(await p2.$('#view-heute .error-card'));
    for (let i = 0; i < 30 && !(await p2.$('#view-heute .hero-temp')); i++) { await pass(60000); await new Promise((r) => setTimeout(r, 150)); }
    check('Tageslimit: lädt nach Mitternacht (UTC) von selbst neu, nicht vorher', early && !!(await p2.$('#view-heute .hero-temp')) && sim >= Date.UTC(2026, 11, 13) && sim < Date.UTC(2026, 11, 13, 0, 8), new Date(sim).toISOString());
    api.fail = 'tag';
    await p2.evaluate(async () => { const S = await import('./js/state.js'); S.selectPlace({ id: 2147714, name: 'Sydney', admin: 'New South Wales', country: 'Australien', cc: 'AU', lat: -33.86785, lon: 151.20732, tz: 'Australia/Sydney' }); });
    for (let i = 0; i < 40 && !(await p2.$('[data-action="pick-saved"]')); i++) { await pass(500); await new Promise((r) => setTimeout(r, 100)); }
    const first = await p2.textContent('[data-action="pick-saved"] .row-title');
    await p2.click('[data-action="pick-saved"]');
    await pass(1000);
    const picked = await p2.textContent('#today-title'), opened = !!(await p2.$('#view-heute .hero-temp'));
    await p2.evaluate(async () => { const S = await import('./js/state.js'); S.selectPlace({ id: 2147714, name: 'Sydney', admin: 'New South Wales', country: 'Australien', cc: 'AU', lat: -33.86785, lon: 151.20732, tz: 'Australia/Sydney' }); });
    for (let i = 0; i < 40 && !(await p2.$('.error-card a')); i++) { await pass(500); await new Promise((r) => setTimeout(r, 100)); }
    await p2.click('.error-card a');
    check('Tageslimit: Gespeicherter Ort öffnet sein Wetter, der Knopf das Radar', picked === first && opened && (await p2.evaluate(() => location.hash)) === '#radar', JSON.stringify({ first, picked, opened }));
    api.fail = null; api.now = null;
    allErrors.push(...e2.filter((e) => !/status of 429|Service Worker registration blocked/.test(e)).map((e) => 'Tageslimit: ' + e));
    await c2.close();
  }

  // ---------- 15. „Gesten ausprobieren“ in den Einstellungen ----------
  if (turn('15', 12)) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await seedFavs(ctx);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('#aqi-tile', { timeout: 15000 });
    await splashGone(page);
    const today = () => page.evaluate(() => [document.querySelector('#view-heute .hero-text').textContent, [...document.querySelectorAll('#view-heute .tb')].map((e) => e.dataset.tile).join(), document.querySelectorAll('#view-heute .flip.on').length, localStorage.getItem('rr:v1:tiles')].join(' | '));
    const before = await today();
    await openSettings(page, 'howto');
    await page.waitForSelector('.ue-map .loc-pill');
    const state = () => page.evaluate(() => ({ said: document.querySelector('.ue-said').textContent, ok: [...document.querySelectorAll('.ue-task.ok')].map((e) => e.dataset.task).join() }));
    const start = await page.evaluate(() => ({ title: document.querySelector('.sheet-title').textContent, tasks: document.querySelectorAll('.ue-task').length, pill: document.querySelector('.ue-map .loc-pill').textContent.trim(), name: document.querySelector('#today-title').textContent,
      twice: [...document.querySelectorAll('[id]')].map((e) => e.id).filter((x, k, a) => a.indexOf(x) !== k).join(), wide: document.querySelector('.sheet-body').scrollWidth <= innerWidth }));
    const s0 = await state();
    check('Ausprobieren: vier Übungen, nichts erledigt; der gewählte Ort steht schon auf der Karte; keine doppelten Kennungen', start.title === 'Gesten ausprobieren' && start.tasks === 4 && s0.ok === '' && start.pill.startsWith(start.name) && /°$/.test(start.pill) && !start.twice && start.wide, JSON.stringify([start, s0]));
    await page.screenshot({ path: path.join(OUT, '150-ausprobieren.png') });
    // 1: Stunde
    const want = await page.locator('.ue .hr-temp').nth(4).textContent();
    await page.locator('.ue .hr-btn').nth(4).tap();
    await page.waitForTimeout(600);
    const h = await page.evaluate(() => [document.querySelector('.ue .hero-temp').textContent, document.querySelector('.ue .hero-text').innerText.split('\n')[0], document.querySelector('.ue .hr-btn[aria-pressed="true"] .hr-t').textContent]);
    const s1 = await state();
    check('Ausprobieren: Stunde antippen stellt den Wetterkopf der Übung', h[0] === want && h[1].endsWith(h[2]) && s1.ok === 'hour' && s1.said === '1 von 4 ausprobiert', JSON.stringify([want, h, s1]));
    // 2: Kachel umdrehen
    await page.locator('.ue .flip-btn').first().tap();
    const s2 = await state();
    check('Ausprobieren: Kachel antippen dreht sie um', s2.ok === 'hour,flip' && await page.locator('.ue .flip.on').count() === 1, JSON.stringify(s2));
    // 3: gedrückt halten, dann ziehen
    const cdp = await ctx.newCDPSession(page), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y }] });
    await page.evaluate(() => document.querySelector('.ue-move').scrollIntoView({ block: 'center' }));
    const box = async (sel) => page.locator(sel).first().boundingBox();
    const order = () => page.$$eval('.ue-move [data-tile]', (e) => e.map((x) => x.dataset.tile).join());
    const o0 = await order(), b0 = await box('.ue-move .tb'), high = (await box('.ue-move')).height;
    const look = (sel) => page.evaluate((q) => { const e = document.querySelector(q), r = e.getBoundingClientRect(); return { html: e.querySelector('.tile').innerHTML, at: [r.left, r.top, r.width, r.height].map(Math.round), font: getComputedStyle(e.querySelector('.tile-title')).fontSize, shown: e.querySelector('.tile').checkVisibility() }; }, sel);
    const l0 = await look('.ue-move .tb');
    await touch('touchStart', b0.x + 50, b0.y + 50);
    await page.waitForSelector('.te-ghost', { timeout: 3000 });
    const l1 = await look('.te-ghost'), hint = await page.textContent('[data-task="move"] .ue-txt span'), s3a = await state();
    check('Ausprobieren: Gedrückthalten hebt die Kachel an Ort und Stelle ab, mit Bild und allem', l1.shown && l1.html === l0.html && l1.font === l0.font && l1.at.every((v, k) => Math.abs(v - l0.at[k]) < 10) && hint.startsWith('Zieh sie jetzt') && !s3a.ok.includes('move'), JSON.stringify([l0.at, l1.at, l0.font, l1.font, l1.html === l0.html, hint, s3a]));
    for (let k = 1; k <= 12; k++) { await touch('touchMove', b0.x + 50 + k * 15, b0.y + 50); await page.waitForTimeout(16); }
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT, '151-kachel-ziehen.png') });
    await touch('touchEnd');
    await page.waitForTimeout(400);
    const o1 = await order(), s3 = await state(), l2 = await look(`.ue-move [data-tile="${o0.split(',')[0]}"]`);
    check('Ausprobieren: derselbe Finger zieht sie gleich auf die andere Seite, die Höhe bleibt', o1 === o0.split(',').reverse().join() && s3.ok.includes('move') && l2.html === l0.html && Math.abs((await box('.ue-move')).height - high) < 2
      && await page.locator('.te-ghost').count() === 0, JSON.stringify([o0, o1, s3, high]));
    // 4: Karte
    await page.evaluate(() => document.querySelector('.ue-map').scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(200);
    const m = await box('.ue-canvas');
    await page.touchscreen.tap(m.x + 100, m.y + 170);
    await page.waitForFunction(() => /°/.test(document.querySelector('.ue-map .rp-now')?.textContent || ''), null, { timeout: 5000 });
    const spot = await page.evaluate(() => { const r = (e) => e.getBoundingClientRect(), c = r(document.querySelector('.ue-canvas')), b = r(document.querySelector('.ue-map .rp-bubble')); return { inside: b.left >= c.left && b.right <= c.right && b.top >= c.top, pill: document.querySelector('.ue-map .loc-pill').checkVisibility(), text: document.querySelector('.ue-map .rp-bubble').innerText, go: document.querySelector('.ue-map .rp-go').localName }; });
    const s4 = await state();
    check('Ausprobieren: Karte antippen zeigt das Wetter dort, der gewählte Ort bleibt; alles geschafft', spot.inside && spot.pill && spot.go === 'span' && s4.ok === 'hour,flip,move,map' && s4.said === 'Alles ausprobiert', JSON.stringify([spot, s4]));
    await page.screenshot({ path: path.join(OUT, '152-alles-ausprobiert.png') });
    // zurück und noch einmal: von vorn, diesmal mit der Tastatur; „Heute“ blieb, wie es war
    await page.click('.sheet-back');
    await page.waitForFunction(() => document.querySelector('.sheet-title').textContent === 'Einstellungen' && !document.querySelector('.sheet-still'));
    await page.click('.sheet [data-go="howto"]');
    await page.waitForFunction(() => !document.querySelector('.sheet-still'));
    const s5 = await state();
    await page.focus('.ue-move');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    const s6 = await state(), focus = await page.evaluate(() => document.activeElement.dataset.tile);
    check('Ausprobieren: erneut geöffnet beginnt es von vorn; Verschieben geht mit der Tastatur', s5.ok === '' && s6.ok === 'move' && focus === o0.split(',')[0], JSON.stringify([s5, s6, focus]));
    // statt zu tippen über den Wetterkopf wischen: Das Blatt bleibt stehen
    await page.evaluate(() => { document.querySelector('.sheet-body').scrollTop = 0; });
    const w = await box('.ue .hero-now');
    await touch('touchStart', w.x + 80, w.y + 60);
    for (let k = 1; k <= 8; k++) { await touch('touchMove', w.x + 80 + k * 12, w.y + 60); await page.waitForTimeout(16); }
    const mid = await page.textContent('.ue .hero-text');
    await touch('touchEnd');
    await page.waitForTimeout(700);
    const s7 = await state(), back = await page.textContent('.ue .hero-text');
    check('Ausprobieren: Wischen über den Wetterkopf zählt auch, er läuft auf jetzt zurück', /Uhr/.test(mid) && mid !== back && s7.ok === 'hour,move' && await page.isVisible('.sheet.show'), JSON.stringify([mid, back, s7]));
    await closeSettings(page);
    await page.click('.tabbar a[data-view="heute"]');
    await page.waitForTimeout(300);
    const after = await today();
    check('Ausprobieren: verstellt in „Heute“ nichts', after === before, JSON.stringify([before, after]));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Ausprobieren: ' + e));
    // ohne Wetter: kurzer Hinweis statt leerer Übungen
    await page.evaluate(() => localStorage.removeItem('rr:v1:selection'));
    await page.reload();
    await splashGone(page);
    await openSettings(page, 'howto');
    check('Ausprobieren: ohne gewählten Ort ein Hinweis', /Sobald die App das Wetter/.test(await page.textContent('.sheet-body')) && await page.locator('.ue').count() === 0);
    await ctx.close();
  }

  // ---------- 16. Umdrehen: jede Kachel mit Verlauf reagiert auf jedes Antippen, auch ohne UV und Niederschlag ----------
  if (turn('16', 25)) {
    api.edit = (raw) => {
      for (const part of [raw.hourly, raw.daily, raw.minutely_15]) for (const k of Object.keys(part || {})) if (/^(uv_|precipitation|rain|showers|snowfall)/.test(k)) part[k] = part[k].map(() => 0);
      if (raw.current) raw.current.precipitation = 0;
    };
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await seedFavs(ctx);
    const page = await ctx.newPage();
    const errors = []; watch(page, errors);
    await page.goto(BASE);
    await page.waitForSelector('#aqi-tile', { timeout: 15000 });
    await splashGone(page);
    const state = (id) => page.evaluate((k) => { const f = document.querySelector(`#view-heute [data-flip="${k}"]`); return f && `${f.classList.contains('on')},${f.querySelector('.flip-btn').getAttribute('aria-pressed')}`; }, id);
    const ids = () => page.$$eval('#view-heute .flip', (e) => e.map((x) => x.dataset.flip));
    const zero = async (id) => page.evaluate((k) => { const f = document.querySelector(`#view-heute [data-flip="${k}"]`); return f && [f.querySelector('.bk-f').textContent, f.querySelectorAll('.cv-ax span').length, f.querySelector('.tile-back').scrollWidth <= f.querySelector('.tile-back').clientWidth].join(); }, id);
    const z = [await zero('uv'), await zero('precip')];
    check('Umdrehen: UV und Niederschlag haben auch bei 0 eine Rückseite', /^Bleibt bei 0,5,true\|Heute 0\smm,5,true$/.test(z.join('|')), JSON.stringify(z));
    /** jede Kachel viermal, an verschiedenen Stellen */
    const tapAll = async () => {
      const bad = [], list = await ids();
      for (const id of list) {
        await page.evaluate((k) => document.querySelector(`#view-heute [data-flip="${k}"]`).scrollIntoView({ block: 'center' }), id);
        await page.waitForTimeout(120);
        const b = await page.locator(`#view-heute [data-flip="${id}"]`).boundingBox();
        for (const [k, [x, y]] of [[0.5, 0.5], [0.15, 0.2], [0.85, 0.8], [0.3, 0.7]].entries()) {
          await page.touchscreen.tap(b.x + b.width * x, b.y + b.height * y);
          await page.waitForTimeout(k % 2 ? 700 : 80);
          const is = await state(id), want = String(k % 2 === 0);
          if (is !== `${want},${want}`) bad.push(`${id} ${k}: ${is}`);
        }
      }
      return { list: list.join(), bad };
    };
    const one = await tapAll();
    await page.locator('#view-heute [data-flip="uv"] .flip-btn').tap();
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT, '160-uv-null.png') });
    await page.click('.loc-name');
    await page.locator('.fav-menu .fm-row >> nth=1').click();
    await page.waitForFunction(() => !document.querySelector('.fav-menu') && document.querySelector('#aqi-tile'), null, { timeout: 8000 });
    await page.waitForTimeout(900);
    const kept = await state('uv'), two = await tapAll();
    // trocken: Die Stärke steht im Diagramm trotzdem rechts, in „Heute“ und im Tagesdetail
    const axis = (root) => page.evaluate((q) => { const e = document.querySelector(`${q} svg.chart-svg:has(.paxis)`), r = e.getBoundingClientRect(); return [[...e.querySelectorAll('.paxis text')].map((t) => t.textContent).join(), e.querySelectorAll('.b-rain, .b-snow').length, [...e.querySelectorAll('.paxis text')].every((t) => t.getBoundingClientRect().right <= r.right + 0.5)].join('|'); }, root);
    const dry = [await axis('#chart24')];
    await page.locator('#chart24').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, '161-trocken-diagramm.png') });
    await page.click('.tabbar a[data-view="vorschau"]');
    await page.locator('.day-row').nth(1).click();
    await page.waitForSelector('.sheet.show svg.chart-svg .paxis', { state: 'attached', timeout: 5000 });
    dry.push(await axis('.sheet'));
    check('Diagramm ohne Niederschlag: Stärke steht trotzdem rechts, auch im Tagesdetail', dry.every((x) => x === 'leicht,mittel,stark|0|true'), JSON.stringify(dry));
    check('Umdrehen: jedes Antippen dreht, an jeder Stelle, auch beim nächsten Favoriten', !one.bad.length && !two.bad.length && ['uv', 'precip', 'vis', 'aqi'].every((k) => one.list.includes(k) && two.list.includes(k)) && kept === 'false,false', JSON.stringify([one, kept, two]));
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Umdrehen: ' + e));
    api.edit = null;
    await ctx.close();
  }

  // ---------- 17. iPad: Knöpfe wie auf iOS (eigener Innenabstand), Radar hält beim Verkleinern an, Vorschau, Startbild, Seitenbreite ----------
  if (turn('17', 40)) {
    // iOS gibt Knöpfen seitlich 1em Innenabstand mit
    const iosButtons = () => { const add = () => { const e = document.createElement('style'); e.textContent = ':where(button){padding:1px 17px}'; document.head.prepend(e); }; if (document.head) add(); else new MutationObserver((m, o) => { if (document.head) { o.disconnect(); add(); } }).observe(document, { childList: true, subtree: true }); };
    const open = async (o, seed = true) => {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 1024 }, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block', ...o });
      await routeApis(ctx);
      if (seed) await seedFavs(ctx);
      await ctx.addInitScript(iosButtons);
      const page = await ctx.newPage(), errors = []; watch(page, errors);
      return { ctx, page, done: async () => { allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'iPad: ' + e)); await ctx.close(); } };
    };
    api.dwdRadar = true;
    const { page, done } = await open({});
    await page.goto(BASE + '#uebersicht');
    await page.waitForFunction(() => document.querySelector('#over-chart svg') && +document.querySelector('.tl')?.max > 10, null, { timeout: 15000 }).catch(() => {});
    await splashGone(page);
    await page.waitForTimeout(500);
    const now = () => page.evaluate(() => [document.querySelector('.tl').value, document.querySelector('.play-btn').getAttribute('aria-pressed')].join());
    const film = async () => { await page.click('.play-btn'); await page.waitForFunction((v) => document.querySelector('.tl').value !== v, (await now()).split(',')[0], { timeout: 8000 }).catch(() => {}); };
    const at0 = await now();
    await page.click('.map-grow');
    await page.waitForTimeout(700);
    const off = await page.$$eval('#view-radar button', (l) => l.filter((b) => b.offsetWidth && !b.textContent.trim() && b.querySelector('svg')).map((b) => { const a = b.getBoundingClientRect(), c = b.querySelector('svg').getBoundingClientRect(); return [b.className, Math.abs(a.left + a.right - c.left - c.right) / 2, Math.abs(a.top + a.bottom - c.top - c.bottom) / 2]; }));
    check('iPad: Symbole sitzen mitten in den Radarknöpfen', off.length >= 5 && off.every((x) => x[1] < 0.6 && x[2] < 0.6), JSON.stringify(off));
    const plus = await page.locator('[data-map="in"]').boundingBox(), info = await page.locator('.map-info').boundingBox();
    await page.touchscreen.tap(plus.x - 6, plus.y + 20);
    await page.touchscreen.tap(plus.x + 22, plus.y + plus.height + 3);
    await page.waitForTimeout(500);
    const missed = await page.$('.rp-bubble');
    await page.touchscreen.tap(info.x - 6, info.y + 20);
    const sheet = !!(await page.waitForSelector('.sheet.show', { timeout: 3000 }).catch(() => null));
    check('iPad: knapp neben einen Radarknopf getippt trifft den Knopf, nicht die Karte', !missed && sheet, JSON.stringify({ missed: !!missed, sheet }));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.sheet.show') && !history.state?.sheet);
    await film();
    const run1 = await now();
    await page.click('.map-shrink');
    await page.waitForTimeout(700);
    const at1 = await now();
    await film();
    const run2 = await now();
    await page.click('.side a[data-view="heute"]');
    await page.waitForTimeout(300);
    const at2 = await now();
    check('Radar verkleinert oder verlassen: Der Film hält an und steht wieder auf jetzt', /true$/.test(run1) && /true$/.test(run2) && run1 !== at0 && at1 === at0 && at2 === at0, JSON.stringify([at0, run1, at1, run2, at2]));

    await page.click('.side a[data-view="vorschau"]');
    await page.waitForSelector('#daychart svg');
    await page.waitForTimeout(400);
    const fc = await page.evaluate(() => { const b = (e) => e.getBoundingClientRect(), c = b(document.querySelector('#view-vorschau .daychart-card')), l = b(document.querySelector('.daylist-card')), r = [...document.querySelectorAll('.day-row')].map(b);
      return { hash: location.hash, on: document.querySelector('.side [aria-current="page"]').textContent, full: c.width === l.width && c.width > 1000, below: l.top > c.bottom, days: r.length, cols: new Set(r.map((x) => Math.round(x.left))).size, rows: r[0].top === r[7].top && r[6].bottom === r[13].bottom, fits: l.bottom < innerHeight }; });
    await page.screenshot({ path: path.join(OUT, '170-tablet-vorschau.png') });
    check('iPad: „Vorschau“ in der Seitenleiste – Diagramm über die ganze Breite, darunter alle Tage in zwei Spalten', fc.hash === '#vorschau' && fc.on === 'Vorschau' && fc.full && fc.below && fc.days === 14 && fc.cols === 2 && fc.rows && fc.fits, JSON.stringify(fc));
    await page.click('.day-row >> nth=2');
    await page.waitForSelector('.sheet.show .day-tiles');
    await page.waitForTimeout(400);
    const high = await page.$$eval('.day-tiles > *', (l) => l.map((e) => Math.round(e.getBoundingClientRect().height)));
    check('iPad: Bewölkung und Sichtweite im Tagesdetail nicht höher als die Kacheln darum', high.length === 10 && high[6] === high[7] && high[6] <= high[8] + 4, high.join());
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.sheet.show') && !history.state?.sheet);
    await page.click('.side a[data-view="heute"]');
    await page.waitForFunction(() => document.querySelector('#tb-pollen') && document.querySelectorAll('.tiles-rows > *').length === 12, null, { timeout: 8000 }).catch(() => {});
    // Reihen: [Kacheln, unterschiedliche Höhen der sichtbaren Kästen, linker und rechter Rand]
    const rowsOf = () => page.evaluate(() => {
      const rows = {}, g = document.querySelector('.tiles-rows').getBoundingClientRect();
      for (const e of document.querySelectorAll('.tiles-rows > *')) { const r = e.firstElementChild.getBoundingClientRect(); (rows[Math.round(r.top)] ??= []).push({ id: e.dataset.tile || 'hero', r }); }
      return Object.values(rows).map((l) => ({ ids: l.map((x) => x.id).join(), flush: new Set(l.map((x) => Math.round(x.r.bottom))).size === 1 && Math.abs(l[0].r.left - g.left) < 1 && Math.abs(l.at(-1).r.right - g.right) < 1 }));
    });
    const grid0 = await rowsOf();
    await page.screenshot({ path: path.join(OUT, '172-tablet-heute.png') });
    check('iPad: Heute in vier bündigen Reihen, zwei zu zweit und zwei zu viert', grid0.map((x) => x.ids).join(' | ') === 'hero,hours | chart,sun | wind,precip,uv,aqi | vis,pollen,moon,humidity' && grid0.every((x) => x.flush), JSON.stringify(grid0));
    await page.click('[data-action="edit-tiles"]');
    const inEdit = await page.evaluate(() => [document.querySelectorAll('.te-item').length, document.querySelectorAll('.te-wide').length, document.querySelector('.te-off').innerText.replace(/\s+/g, ' ')].join('|'));
    check('iPad: „Heute anpassen“ zeigt dieselben Kacheln, drei davon breit', /^11\|3\|.*Luftdruck/.test(inEdit) && !/feucht/.test(inEdit), inEdit);
    await page.click('[data-del="uv"]');
    await page.click('.te-done');
    await page.waitForSelector('.tiles-rows');
    await page.waitForTimeout(600);
    const grid1 = await rowsOf();
    check('iPad: Kachel ausgeblendet – die Reihen bleiben voll und bündig', grid1.length === 4 && !/uv/.test(JSON.stringify(grid1)) && grid1.every((x) => x.flush), JSON.stringify(grid1));
    await page.click('[data-action="edit-tiles"]');
    const te = await page.evaluate(() => { const o = document.querySelector('.te-off'), s = o.querySelector('span').getBoundingClientRect(); return [...o.querySelectorAll('button')].every((b) => b.getBoundingClientRect().top >= s.bottom); });
    check('Heute anpassen: „Ausgeblendet …“ steht allein, die Kacheln darunter', te);
    await done();

    // Einstellungen: Name und Auswahl immer in einer Zeile; Legende der Vorschau vollständig in einer Zeile
    for (const w of [1366, 375, 320]) {
      const s = await open({ viewport: { width: w, height: 800 } });
      await s.page.goto(BASE + (w > 1000 ? '#uebersicht' : '#vorschau'));
      await splashGone(s.page);
      if (w < 1000) {
        await s.page.waitForSelector('.conf-key', { timeout: 15000 });
        const key = await s.page.evaluate(() => { const k = document.querySelector('.conf-key'), r = [...k.children].map((e) => e.getBoundingClientRect()); return { text: k.innerText.replace(/\s+/g, ' ').trim(), line: r.every((x) => Math.abs(x.top + x.bottom - r[0].top - r[0].bottom) < 4), fits: r.at(-1).right <= k.getBoundingClientRect().right - 8 && k.scrollWidth <= k.clientWidth }; });
        check(`Vorschau bei ${w} px: Legende ganz und in einer Zeile`, key.text === 'Vorhersage sicher recht sicher unsicher' && key.line && key.fits, JSON.stringify(key));
        await s.page.click('.tabbar a[data-view="orte"]');
        await s.page.click('#view-orte [aria-label="Einstellungen"]');
      } else await s.page.click('.side [data-side="settings"]');
      await s.page.waitForSelector('.sheet.show .seg-row');
      await s.page.waitForTimeout(300);
      const rows = await s.page.$$eval('.sheet .seg-row', (l) => l.map((e) => { const b = (q) => e.querySelector(q).getBoundingClientRect(), t = b('.row-title'), g = b('.seg'); return t.top < g.bottom && t.bottom > g.top && t.right <= g.left && g.right <= e.getBoundingClientRect().right - 8 && [...e.querySelectorAll('.seg-opt span')].every((x) => x.scrollWidth <= x.clientWidth) && e.offsetHeight < 64; }));
      check(`Einstellungen bei ${w} px: Modus und Einheiten je in einer Zeile`, rows.length === 5 && rows.every(Boolean), rows.join());
      await s.done();
    }

    // Kein Regenradar: Die linke Spalte ist niedriger, die Karte geht mit. Keine Sichtweite: Die Kachel bleibt
    api.edit = (raw) => { for (const part of [raw.current, raw.hourly]) if (part?.visibility !== undefined) part.visibility = Array.isArray(part.visibility) ? part.visibility.map(() => null) : null; };
    api.dwdRadar = false;
    const v = await open({}, false);
    await v.ctx.addInitScript(() => localStorage.setItem('rr:v1:selection', JSON.stringify({ type: 'place', place: { id: 9, name: 'Valparaíso', admin: 'Valparaíso', country: 'Chile', cc: 'CL', lat: -33.05, lon: -71.61, tz: 'America/Santiago' } })));
    await v.page.goto(BASE + '#uebersicht');
    await v.page.waitForSelector('#over-chart svg');
    await splashGone(v.page);
    await v.page.waitForTimeout(600);
    const flush = await v.page.evaluate(() => ['.h24-card', '#radar-slot', '.radar'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().bottom)));
    check('Übersicht ohne Regenradar: Stunden und Karte enden auf einer Höhe', flush.every((x) => Math.abs(x - flush[0]) <= 1), flush.join());
    await v.page.click('.side a[data-view="heute"]');
    const sight = await v.page.locator('#tb-vis').innerText().catch(() => '');
    check('Sichtweite ohne Wert: Die Kachel bleibt und sagt es', /Sichtweite\s+–\s+Gerade keine Angabe/i.test(sight), JSON.stringify(sight));
    api.edit = null;
    await v.done();

    // Erster Start: Quellen und Infoknopf rechts neben dem Blatt; die Karte fliegt, die Quellen wachsen zum Streifen
    const st = await open({ permissions: ['geolocation'], geolocation: { latitude: 52.39, longitude: 13.06 } }, false);
    await st.page.goto(BASE);
    await st.page.waitForSelector('.start-sheet');
    await st.page.waitForSelector('.leaflet-control-attribution a, .leaflet-control-attribution');
    await splashGone(st.page);
    await st.page.waitForTimeout(700);
    const box = () => st.page.evaluate(() => Object.fromEntries([['sheet', '.start-sheet'], ['src', '.radar .leaflet-control-attribution'], ['info', '.radar .map-info']].map(([k, q]) => { const r = document.querySelector(q).getBoundingClientRect(); return [k, { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width }]; })));
    const b0 = await box();
    await st.page.screenshot({ path: path.join(OUT, '171-tablet-start.png') });
    await st.page.evaluate(() => { const e = document.querySelector('#toast'); e.innerHTML = '<span>' + 'Ein langer Hinweis zum Standort. '.repeat(6) + '</span>'; e.classList.add('show'); });
    const toastH = await st.page.evaluate(() => { const e = document.querySelector('#toast'), h = e.offsetHeight; e.classList.remove('show'); return h; });
    check('Erster Start auf dem Tablet: Quellen unten rechts neben dem Blatt, Infoknopf darüber, Hinweise nur so hoch wie ihr Text', b0.src.l >= b0.sheet.r && b0.src.r === 1366 && b0.src.b === 1024 && b0.info.b <= b0.src.t && b0.info.t > b0.src.t - 70 && b0.info.r > 1340 && toastH < 160, JSON.stringify({ ...b0, toastH }));
    await st.page.click('[data-start="gps"]');
    const wide = await st.page.waitForFunction(() => document.documentElement.classList.contains('start-out') && document.querySelector('.radar .leaflet-control-attribution').getBoundingClientRect().width === innerWidth, null, { timeout: 8000, polling: 50 }).then(() => true, () => false);
    check('Erster Start auf dem Tablet: Beim Flug zum Standort wächst die Quellenzeile zum gewohnten Streifen', wide);
    await st.page.waitForFunction(() => location.hash === '#uebersicht', null, { timeout: 8000 });
    await st.done();

    // iPadOS hält manchmal an der Breite der alten Lage fest (Hochformatbreite im Querformat)
    const vp = await open({ viewport: { width: 1024, height: 1366 }, isMobile: true });
    await vp.ctx.addInitScript(() => { window.testAngle = 90; Object.defineProperty(window, 'orientation', { get: () => window.testAngle, configurable: true }); Object.defineProperty(navigator, 'standalone', { value: true }); Object.defineProperty(window, 'screen', { value: { width: 1024, height: 1366 } }); });
    await vp.page.goto(BASE);
    const width = (w) => vp.page.waitForFunction((x) => document.documentElement.clientWidth === x, w, { timeout: 5000 }).then(() => true, () => false);
    const across = await width(1366);
    await vp.page.evaluate(() => { window.testAngle = 0; window.dispatchEvent(new Event('orientationchange')); });
    const upright = await width(1024);
    check('iPad: Seite in Hochformatbreite auf dem Querformat – die App stellt die Breite richtig, nach dem Drehen gilt wieder die des Geräts', across && upright, JSON.stringify({ across, upright }));
    await vp.done();
  }

  // ---------- 18. Computer mit Maus: Fenster ganz gefüllt, durch den Tag ziehen, Stundenleiste rückt nur am Rand, Tagesdetail beginnt vorn ----------
  if (turn('18', 20)) {
    api.dwdRadar = true;
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
    await routeApis(ctx);
    await seedFavs(ctx);
    const page = await ctx.newPage(), errors = []; watch(page, errors);
    await page.goto(BASE + '#uebersicht');
    await page.waitForSelector('#over-chart svg');
    await splashGone(page);
    for (const view of ['uebersicht', 'heute']) {
      await page.click(`.side a[data-view="${view}"]`);
      await page.waitForTimeout(700);
      const size = await page.evaluate(() => { const v = document.querySelector('.view:not([hidden])').getBoundingClientRect(), c = document.querySelector('.view:not([hidden]) .view-src').getBoundingClientRect(); return { left: v.left, right: v.right, credits: c.width, bottom: Math.round(v.bottom + window.scrollY), sideways: document.documentElement.scrollWidth }; });
      check(`Computer ${view}: Inhalt so breit und mindestens so hoch wie das Fenster`, size.left === 230 && size.right === 1920 && size.credits > 1600 && size.bottom >= 1076 && size.sideways === 1920, JSON.stringify(size));
      const text = () => page.evaluate(() => document.querySelector('.hero-text').innerText.split('\n')[0]), at = () => page.$eval('.hero-way', (e) => +e.style.getPropertyValue('--at'));
      const hero = await page.locator('.hero-now').boundingBox(), way = await page.locator('.hero-way').boundingBox(), t0 = await text(), a0 = await at();
      const back = () => page.waitForFunction((t) => document.querySelector('.hero-text').innerText.split('\n')[0] === t, t0, { timeout: 4000 }).then(() => true, () => false);
      await page.mouse.move(hero.x + 300, hero.y + 60);
      await page.mouse.down();
      await page.mouse.move(hero.x + 420, hero.y + 62, { steps: 8 });
      const dragged = await text(), a1 = await at();
      await page.mouse.up();
      const home1 = await back();
      await page.mouse.move(way.x + way.width * 0.8, way.y + 6);
      await page.mouse.down();
      const a2 = await at();
      await page.mouse.up();
      const home2 = await back();
      await page.mouse.move(hero.x + 300, hero.y + 60);
      await page.mouse.wheel(-120, 0);
      await page.waitForTimeout(80);
      const a3 = await at(), home3 = await back();
      check(`Computer ${view}: Ziehen im Wetterkopf, Druck auf die Zeitleiste und Schieben auf dem Trackpad zeigen die Stunde, danach wieder jetzt`,
        / Uhr$/.test(dragged) && a1 > a0 && Math.abs(a2 - 0.8) < 0.03 && a3 > a0 && home1 && home2 && home3, JSON.stringify({ dragged, a0, a1, a2, a3, home1, home2, home3 }));
      const seen = () => page.evaluate(() => { const s = document.querySelector('.hourly').getBoundingClientRect(); return [...document.querySelectorAll('.hr')].flatMap((e, i) => { const r = e.getBoundingClientRect(); return r.left >= s.left - 1 && r.right <= s.right + 1 ? [i] : []; }); });
      const tap = async (i) => { await page.locator('.hr-btn').nth(i).click(); await page.waitForTimeout(700); return seen(); };
      const s0 = await seen(), mid = await tap(s0[s0.length >> 1]), right = await tap(s0.at(-1)), left = await tap(right[0]);
      check(`Computer ${view}: Stundenleiste bleibt in der Mitte stehen und rückt am Rand um höchstens vier Stunden`, mid[0] === s0[0] && right[0] > s0[0] && right[0] <= s0[0] + 4 && left[0] < right[0], JSON.stringify({ s0: [s0[0], s0.at(-1)], mid: mid[0], right: right[0], left: left[0] }));
    }
    const low = await page.evaluate(() => ['wind', 'pollen'].map((id) => document.querySelector('#tb-' + id).offsetHeight));
    check('Computer: unterste Kachelreihe nicht höher als die darüber', low[1] <= low[0] + 2, low.join());
    await page.screenshot({ path: path.join(OUT, '180-computer-heute.png') });
    await page.click('.side a[data-view="vorschau"]');
    await page.click('.day-row >> nth=2');
    await page.waitForSelector('.sheet.show [data-flip="d-uv"]');
    await page.waitForTimeout(400);
    const turned = () => page.$$eval('.sheet .flip.on', (l) => l.length);
    await page.click('.sheet [data-flip="d-uv"] .flip-btn');
    const f0 = await turned();
    await page.click('.sheet [data-nav="1"]');
    const f1 = await turned();
    await page.click('.sheet [data-nav="-1"]');
    check('Tagesdetail: anderer Tag zeigt wieder die Vorderseiten', f0 === 1 && f1 === 0 && await turned() === 0, `${f0} ${f1}`);
    allErrors.push(...errors.filter((e) => !/Service Worker registration blocked/.test(e)).map((e) => 'Computer: ' + e));
    await ctx.close();
  }

  // ---------- 19. Warnungen in allen Ansichten: Talwarnung zuerst, Name in der Tageszeile, Banner im Tagesdetail, Dreieck am Favoriten ----------
  if (turn('19', 20)) {
    const open = async (dwd, opts = {}, stored = {}) => {
      api.dwd = dwd;
      const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin', serviceWorkers: 'block', ...opts });
      await routeApis(ctx);
      await seedFavs(ctx);
      await ctx.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.getItem(k) || localStorage.setItem(k, JSON.stringify(v)); }, stored);
      const page = await ctx.newPage(), errors = []; watch(page, errors);
      await page.goto(BASE + '#heute');
      await page.waitForSelector('.warn-banner');
      await splashGone(page);
      return { ctx, page, done: async () => { allErrors.push(...errors.filter((e) => !/Service Worker registration blocked|429|Failed to load|ERR_FAILED/.test(e)).map((e) => `Warnungen (${dwd}): ` + e)); await ctx.close(); } };
    };
    const banner = (page) => page.$eval('#view-heute .warn-banner', (e) => ({ title: e.querySelector('strong').textContent, more: e.querySelector('.wb-more')?.textContent ?? '', cut: [...e.querySelectorAll('strong, .wb-text > span')].some((x) => x.scrollWidth > x.clientWidth) }));
    const { page, done } = await open('wind');
    const top = await banner(page);
    check('Warnung am Ort zuerst, mit Stärke; die für die Berge hinter „+1“', top.title === 'Sturmböen, 60–70 km/h' && top.more === '+1' && !top.cut, JSON.stringify(top));
    await page.screenshot({ path: path.join(OUT, '190-warnung-heute.png') });
    // schmal (.wind-s) oder breit (.wind-card)
    const windIn = (root, p = page) => p.$eval(`${root} :is(.wind-s, .wind-card)`, (e) => ({ gust: e.querySelector('.ws-n p:last-child b, .wind-row:nth-child(2) .tile-big').textContent, foot: e.querySelector('.tile-foot').textContent, title: e.querySelector('.tile-title, .card-title').textContent, wide: e.scrollWidth > e.clientWidth, small: e.matches('.wind-s') }));
    const now = await windIn('#view-heute');
    check('Heute: Die Windkachel zeigt trotz Warnung die Werte von jetzt und sagt es', now.title === 'Wind aktuell' && +now.gust < 70 && !/DWD/.test(now.foot) && !now.wide, JSON.stringify(now));
    const verdict = (await page.textContent('#view-heute .hero-text')).replaceAll('\u00a0', ' ');
    check('Heute: Das Fazit nennt den höchsten Wert der Warnung', /Böen bis 70 km\/h\./.test(verdict) && !/Böen um/.test(verdict), verdict);
    await page.locator('#tb-wind').screenshot({ path: path.join(OUT, '190-warnung-heute-wind.png') });
    await page.click('.warn-banner');
    await page.waitForSelector('.sheet.show .warn-item');
    const items = await page.$$eval('.warn-item h3', (l) => l.map((e) => e.textContent));
    check('Blatt: die Bergwarnung nennt ihre Höhe', items.join(' | ') === 'Sturmböen, 60–70 km/h | Schwere Sturmböen ab 1500 m', items.join(' | '));
    await page.keyboard.press('Escape');
    await page.click('.tabbar a[data-view="vorschau"]');
    await page.waitForSelector('.day-row .dr-warn');
    const rows = await page.$$eval('.day-row', (l) => l.map((e) => ({ warn: e.querySelector('.dr-warn')?.textContent ?? '', aria: /Warnung Sturmböen/.test(e.getAttribute('aria-label')), wide: e.scrollWidth > e.clientWidth })));
    check('Vorschau: Warnung in der Zeile von heute und morgen, danach keine', rows[0].warn === 'Sturmböen' && rows[1].warn === 'Sturmböen' && rows.slice(3).every((r) => !r.warn && !r.aria) && rows[0].aria && !rows.some((r) => r.wide), JSON.stringify(rows.slice(0, 4)));
    await page.screenshot({ path: path.join(OUT, '191-warnung-vorschau.png') });
    await page.click('.day-row >> nth=0');
    await page.waitForSelector('.sheet.show .day-warns');
    const same = await windIn('.sheet .day-tiles');
    check('Tagesdetail von heute: höchste Böen des Tages, bei Warnung ihr Wert und woher er ist', same.title === 'Wind max.' && same.gust === '70' && same.foot === 'Sturmwarnung (DWD)', JSON.stringify(same));
    await page.click('.sheet [data-nav="1"]');
    await page.waitForTimeout(500);
    const day = await page.$$eval('.sheet .day-warns .warn-banner', (l) => l.map((e) => e.querySelector('.wb-text').textContent));
    check('Tagesdetail: Warnungen über den Tagesabschnitten, mit Uhrzeit und Quelle', day.length === 2 && /^Warnung: Sturmböen, 60–70 km\/h(Bis \d\d:\d\d|Ganztägig) · DWD$/.test(day[0]) && /^Warnung: Schwere Sturmböen ab 1500 m/.test(day[1])
      && await page.evaluate(() => document.querySelector('.day-warns').getBoundingClientRect().bottom <= document.querySelector('.sheet .seg-grid').getBoundingClientRect().top), day.join(' | '));
    const warned = await windIn('.sheet .day-tiles');
    check('Tagesdetail: Die Windkachel nennt den höchsten Wert der Warnung am Ort und woher er ist', warned.gust === '70' && warned.foot === 'Sturmwarnung (DWD)' && !warned.wide, JSON.stringify(warned));
    const segGusts = await page.$$eval('.sheet .sc-gust', (l) => l.map((e) => e.textContent));
    check('Tagesabschnitte: der Wert der Warnung, solange sie gilt', segGusts[0] === 'Böen 70', segGusts.join(' | '));
    const back = await page.$eval('[data-flip="d-wind"]', (e) => { const l = e.querySelector('.cv-limit'); return { text: e.querySelector('.bk-f').textContent, line: l?.getAttribute('class') ?? '', dash: l ? getComputedStyle(l).strokeDasharray : '' }; });
    check('Rückseite der Windkachel: Wert der Warnung gestrichelt in ihrer Farbe', back.text === 'Bis 70 km/h laut DWD' && back.line === 'cv-limit lvl-2' && /\d/.test(back.dash), JSON.stringify(back));
    await page.screenshot({ path: path.join(OUT, '192-warnung-tag.png') });
    for (let k = 0; k < 3; k++) await page.click('.sheet [data-nav="1"]');
    check('Tagesdetail: Tag ohne Warnung hat kein Banner, die Windkachel den Wert der Vorhersage', await page.$('.sheet .day-warns') === null && !/DWD/.test((await windIn('.sheet .day-tiles')).foot));
    await page.keyboard.press('Escape');
    await page.click('.tabbar a[data-view="orte"]');
    const marks = () => page.$$eval('#fav-list .row-title', (l) => l.map((e) => { const m = e.querySelector('.warn-mark'), n = e.querySelector('.fav-warned > span'); return { name: e.textContent, warn: !!m, beside: !m || Math.abs(m.getBoundingClientRect().top + m.getBoundingClientRect().height / 2 - n.getBoundingClientRect().top - n.getBoundingClientRect().height / 2) < 3 }; }));
    await page.waitForFunction(() => document.querySelectorAll('#fav-list .warn-mark').length >= 1, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(600);
    const fav = await marks();
    check('Favoriten: Dreieck am Ortsnamen, wo der DWD warnt', fav.some((f) => f.warn) && fav.every((f) => f.beside), JSON.stringify(fav));
    await page.screenshot({ path: path.join(OUT, '193-warnung-favoriten.png') });
    await done();
    const small = await open('wind', {}, { 'rr:v1:tiles': { order: ['hours', 'chart', 'sun', 'precip', 'uv', 'wind', 'aqi', 'vis', 'pollen', 'moon', 'humidity', 'pressure'], hidden: [] } });
    const tight = await windIn('#view-heute', small.page);
    check('Heute, schmale Windkachel: ebenso, und alles passt hinein', tight.small && tight.title === 'Wind aktuell' && tight.gust === now.gust && !/DWD/.test(tight.foot) && !tight.wide, JSON.stringify([now, tight]));
    const heads = await small.page.$$eval('.tiles-today .tb:not(.tb-all) .tile-title', (l) => l.map((e) => ({ text: e.textContent, lines: Math.round(e.offsetHeight / parseFloat(getComputedStyle(e).lineHeight)), cut: e.scrollWidth > e.clientWidth })));
    check('Heute, schmale Kacheln: „aktuell“ im Titel, jeder in einer Zeile', ['Wind aktuell', 'Luftqualität aktuell', 'Sichtweite aktuell', 'Luftdruck aktuell'].every((x) => heads.some((h) => h.text === x)) && heads.every((h) => h.lines <= 1 && !h.cut), JSON.stringify(heads));
    await small.page.locator('#tb-wind').screenshot({ path: path.join(OUT, '190-warnung-heute-wind-schmal.png') });
    await small.done();
    const berg = await open('berg', { colorScheme: 'dark' });
    const only = await banner(berg.page);
    check('Nur in den Bergen: Der Titel nennt die Höhe', only.title === 'Schwere Sturmböen ab 1500 m' && !only.more && !only.cut, JSON.stringify(only));
    await berg.page.click('.tabbar a[data-view="orte"]');
    await berg.page.waitForTimeout(1500);
    check('Favoriten: kein Dreieck für eine Warnung, die nur in den Bergen gilt', await berg.page.$('.warn-mark') === null);
    await berg.done();
    // Open-Meteo lehnt ab: Das Vorladen ruht, die Warnungen der Favoriten kommen trotzdem (vom DWD)
    api.fail = '429'; api.bright = true;
    const out = await open('wind');
    await out.page.click('.tabbar a[data-view="orte"]');
    await out.page.waitForFunction(() => document.querySelectorAll('#fav-list .warn-mark').length === 2, null, { timeout: 10000 }).catch(() => {});
    const all = await out.page.$$eval('#fav-list .row-title', (l) => l.map((e) => !!e.querySelector('.warn-mark')));
    check('Favoriten: Dreieck an jedem gewarnten Ort, auch wenn Open-Meteo ablehnt', all.length === 2 && all.every(Boolean), all.join());
    await out.done();
    // … und die Bergwarnung bleibt eine: Es zählt die Höhe des Orts (40 m), nicht die der Station auf dem Berg
    const ersatz = mock.brightForecast;
    mock.brightForecast = (t) => { const r = ersatz(t); for (const s of r.sources) s.height = 2000; return r; };
    const hill = await open('berg', {}, { 'rr:v1:favcur': { ids: '', at: 0, map: { '52.524,13.411': { elevation: 40 } } } });
    const far = await banner(hill.page);
    check('Ersatz-Vorhersage einer Bergstation: Die Warnung ab 1500 m gilt nicht als Warnung am Ort', far.title === 'Schwere Sturmböen ab 1500 m', JSON.stringify(far));
    await hill.done();
    mock.brightForecast = ersatz;
    api.dwd = false; api.fail = null; api.bright = false;
  }

  turn('Ende', 0);
  check('Keine 404 (Pfade relativ zum Unterpfad)', notFound.length === 0, notFound.join(', '));
  check('Keine Konsolenfehler', allErrors.length === 0, allErrors.join(' | '));
  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} Prüfungen bestanden`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
