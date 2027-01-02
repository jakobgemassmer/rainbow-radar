// Radarkacheln für Europa vom eigenen Server (cloudflare/europa.js, js/europe-tiles.js). Aufruf: node tests/europa.test.mjs
import { readFileSync } from 'node:fs';
import { TILES, refillEurope } from '../cloudflare/europa.js';
import { handle } from '../cloudflare/router.js';
import { fromServer, serverTile } from '../js/europe-tiles.js';
import { EUROPE_TILES } from '../js/config/sources.js';
import { EUROPE_PAUSE_MS } from '../js/config/timing.js';
import { rvTileUrl } from '../js/radar-source.js';
import { lat2px, lon2px } from '../js/math.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1, 2, 3), HOST = 'https://tilecache.rainviewer.com', SUBREQUESTS = 50;
const big = (id, z, x, y) => rvTileUrl(HOST, `/v2/radar/${id}`, z, x, y, 512);

// ---------- Ausschnitt ----------
{
  const inBox = (z, lat, lon) => { const n = 256, b = EUROPE_TILES.boxes[z], x = Math.floor(lon2px(lon, z) / n), y = Math.floor(lat2px(lat, z) / n); return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1; };
  const places = [[38.7, -9.1], [64.1, -21.9], [60.2, 24.9], [37.98, 23.7], [52.52, 13.41], [41, 29]];
  check('Europa liegt auf jeder Stufe in den vorgehaltenen Kacheln', Object.keys(EUROPE_TILES.boxes).every((z) => places.every(([lat, lon]) => inBox(+z, lat, lon))));
}

// ---------- Server: Zeitplan ----------
const store = new Map(); let images = [], asked = [], past = ['a1', 'a2', 'a3'], broken = '';
const env = {
  fetch: async (url) => {
    asked.push(url);
    if (url.includes('weather-maps')) return Response.json({ radar: { past: past.map((id) => ({ time: 1, path: `/v2/radar/${id}` })) } });
    return broken && url.includes(broken) ? new Response('', { status: 429 }) : new Response(PNG);
  },
  images: async () => images,
  put: async (id, tiles, keep) => { for (const [t, png] of tiles) store.set(`${id}/${t}`, png); images = [...images.filter((i) => keep.includes(i)), id]; },
};
{
  check('Zeitplan: die neuesten beiden Bilder zuerst', !(await refillEurope(env)).length && images.join() === 'a3,a2' && store.size === 2 * TILES.length);
  check('Zeitplan: bleibt unter der Grenze von Cloudflare (samt Datenbank)', asked.length + 3 <= SUBREQUESTS, `${asked.length} Abrufe`);
  check('Zeitplan: dieselben Adressen wie die App', TILES.every((t) => asked.includes(big('a3', ...t.split('/')))));
  asked = []; await refillEurope(env);
  check('Zeitplan: danach die Lücken', images.join() === 'a3,a2,a1' && asked.length === 1 + TILES.length);
  asked = []; await refillEurope(env);
  check('Zeitplan: alles da -> nur die Bildliste', asked.length === 1);
  past = ['a2', 'a3', 'a4']; broken = `a4/512/${TILES.at(-1)}/`;
  const errors = await refillEurope(env);
  check('Zeitplan: ein unvollständiges Bild kommt nicht in den Vorrat', errors.length === 1 && !images.includes('a4') && ![...store.keys()].some((k) => k.startsWith('a4/')), errors.join());
  broken = ''; await refillEurope(env);
  check('Zeitplan: beim nächsten Mal doch; abgelaufene fallen weg', images.join() === 'a3,a2,a4');
  const worker = readFileSync(new URL('../cloudflare/worker.js', import.meta.url), 'utf8'), conf = readFileSync(new URL('../cloudflare/wrangler.jsonc', import.meta.url), 'utf8');
  check('Zeitplan: in wrangler.jsonc steht derselbe wie in worker.js', conf.includes(`"${/EUROPE_CRON = '([^']+)'/.exec(worker)[1]}"`));
}

// ---------- Server: Antwort ----------
const ask = (path, { cookie = true, ok = true, method = 'GET' } = {}) => handle(new Request(`https://rr.example${path}`, { method, headers: cookie ? { Cookie: `__Host-rr=${'a'.repeat(64)}` } : {} }),
  { call: async () => ({ ok }), tile: async (key) => store.get(key) });
{
  const r = await ask('/zugang/kachel/a4/3/4/2');
  check('Abruf: Kachel, nicht im Speicher des Service Workers', r.status === 200 && r.headers.get('Content-Type') === 'image/png' && r.headers.get('X-Zugang') === 'kachel' && (await r.arrayBuffer()).byteLength === PNG.length);
  check('Abruf: nur mit Einladung', (await ask('/zugang/kachel/a4/3/4/2', { cookie: false })).status === 403 && (await ask('/zugang/kachel/a4/3/4/2', { ok: false })).status === 403 && (await ask('/zugang/kachel/a4/3/4/2', { method: 'POST' })).status === 405);
  check('Abruf: fehlt -> 404', (await ask('/zugang/kachel/zz/3/4/2')).status === 404);
}

// ---------- App ----------
{
  const realFetch = globalThis.fetch, realNow = Date.now; let clock = realNow(), calls = [], down = false;
  Date.now = () => clock;
  globalThis.fetch = async (u) => { calls.push(u); if (down) throw new TypeError('offline'); return ask(u.slice(1)); };
  check('App: nimmt die Kachel vom eigenen Server', (await serverTile(big('a4', 4, 8, 5)))?.size === PNG.length && calls.join() === './zugang/kachel/a4/4/8/5');
  calls = [];
  check('App: außerhalb, näher oder kleine Kachel -> gar nicht fragen', !(await serverTile(big('a4', 4, 2, 5))) && !(await serverTile(big('a4', 5, 17, 10))) && !(await serverTile(rvTileUrl(HOST, '/v2/radar/a4', 4, 8, 5))) && !calls.length);
  check('App: Bild fehlt dort -> direkt, und dieses Bild nicht mehr fragen', !(await serverTile(big('neu', 4, 8, 5))) && !fromServer(big('neu', 3, 4, 2)) && fromServer(big('a4', 3, 4, 2)));
  down = true;
  check('App: Server antwortet nicht -> eine Weile alles direkt', !(await serverTile(big('a4', 4, 8, 5))) && !fromServer(big('a4', 3, 4, 2)));
  clock += EUROPE_PAUSE_MS + 1;
  check('App: danach wieder', fromServer(big('a4', 3, 4, 2)) && fromServer(big('neu', 3, 4, 2)));
  globalThis.fetch = async () => new Response('', { status: 404 });
  check('App: Auslieferung ohne diesen Server -> alles direkt', !(await serverTile(big('a4', 4, 8, 5))) && !fromServer(big('a3', 4, 8, 5)));
  globalThis.fetch = realFetch; Date.now = realNow;
}
process.exit(fail ? 1 : 0);
