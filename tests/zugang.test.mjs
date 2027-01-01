// Zugang mit Einladung (cloudflare/), ohne Cloudflare: dieselben Regeln mit der SQLite von Node. Aufruf: node tests/zugang.test.mjs
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { InviteStore, dayOf } from '../cloudflare/einladungen.js';
import { handle, cleanCode, sha256 } from '../cloudflare/router.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

const URL0 = 'https://rr.example', KEY = 'ein-langer-testschluessel-123', DAY = 86400000;
let now = Date.parse('2026-06-15T10:00:00Z');
const db = new DatabaseSync(':memory:');
const store = new InviteStore((q, ...a) => db.prepare(q).all(...a), () => now);
const env = { adminKey: KEY, call: async (m, ...a) => store[m](...a),
  assets: { fetch: async (r) => { const p = new URL(r.url).pathname; return new Response(p.startsWith('/zugang/') ? readFileSync(new URL(`../cloudflare/seiten/${p.slice(8)}`, import.meta.url)) : `Datei ${p}`); } } };

/** Ein Browser mit eigenen Cookies */
function client() {
  const jar = {};
  const send = async (path, { method = 'GET', data, headers = {}, e = env } = {}) => {
    const cookies = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await handle(new Request(URL0 + path, { method, body: data === undefined ? undefined : JSON.stringify(data),
      headers: { ...(cookies && { Cookie: cookies }), ...(data !== undefined && { Origin: URL0, 'Content-Type': 'application/json' }), ...headers } }), e);
    const set = res.headers.get('Set-Cookie');
    if (set) { const [k, v] = set.split(';')[0].split('='); if (v) jar[k] = v; else delete jar[k]; }
    const text = await res.text();
    return { status: res.status, text, set, headers: res.headers, get data() { return JSON.parse(text); } };
  };
  return { jar, get: (p, o) => send(p, o), post: (p, data = {}, o = {}) => send(p, { method: 'POST', data, ...o }) };
}
const list = async () => (await admin.get('/verwaltung/liste')).data;
const invite = async (data) => (await admin.post('/verwaltung/anlegen', data)).data.code;
const redeem = (c, code) => c.post('/zugang/einloesen', { code });
const isApp = async (c) => (await c.get('/')).text === 'Datei /index.html';

// ---------- Ohne Einladung ----------
const guest = client(), admin = client();
{
  const home = await guest.get('/');
  check('Ohne Einladung: Startseite statt App, kein Cookie, nicht für Suchmaschinen und nicht als App ablegbar',
    home.status === 200 && home.text.includes('Einladungscode') && !home.set && home.headers.get('X-Robots-Tag').includes('noindex') && home.headers.has('X-Zugang'));
  check('Startseite: Vorschaubild mit voller Adresse', home.text.includes(`${URL0}/icons/og-image.jpg`) && !home.text.includes('%ADRESSE%'));
  const paths = ['/index.html', '/js/app.js', '/js/config/sources.js?probe=1', '/sw.js', '/css/app.css', '/LICENSE', '/zugang/start.html', '/zugang/../js/app.js', '/icons/../js/app.js', '/icons/%2e%2e/js/app.js', '/icons/..%2fjs/app.js', '//js/app.js', '/verwaltung/', '/JS/app.js'];
  const open = [];
  for (const p of paths) if ((await guest.get(p)).status !== 403) open.push(p);
  check('Ohne Einladung: keine Datei der App', !open.length, open.join(', '));
  check('Ohne Einladung abrufbar: Symbole, Manifest, Startseite', (await Promise.all(['/icons/icon-192.png', '/manifest.webmanifest', '/zugang/start.js', '/zugang/zugang.css', '/verwaltung'].map((p) => guest.get(p)))).every((r) => r.status === 200));
  guest.jar['__Host-rr'] = 'f'.repeat(64);
  check('Erfundenes Cookie hilft nicht', !(await isApp(guest)) && (await guest.get('/zugang/status')).data.gesperrt);
  delete guest.jar['__Host-rr'];
}

{
  const html = readFileSync(new URL('../cloudflare/seiten/start.html', import.meta.url), 'utf8');
  const files = [...html.matchAll(/(?:src|srcset|href)="(\/zugang\/[^"]+)"/g)].map((m) => m[1]), lack = [];
  for (const f of files) if (!existsSync(new URL(`../cloudflare/seiten/${f.slice(8)}`, import.meta.url)) || (await guest.get(f)).status !== 200) lack.push(f);
  check('Startseite: alle Bilder und Dateien da und ohne Einladung abrufbar', files.includes('/zugang/radar.js') && files.filter((f) => f.endsWith('.webp')).length === 4 && !lack.length, lack.join(', '));
}

// ---------- Verwaltung ----------
{
  check('Verwaltung: ohne Anmeldung keine Liste und keine Änderung', (await guest.get('/verwaltung/liste')).status === 403 && (await guest.post('/verwaltung/anlegen', { name: 'X' })).status === 403);
  check('Verwaltung: falscher Schlüssel', (await guest.post('/verwaltung/anmelden', { schluessel: 'falsch' })).status === 403);
  check('Verwaltung: ohne oder mit zu kurzem Schlüssel gesperrt', (await guest.post('/verwaltung/anmelden', { schluessel: '' }, { e: { ...env, adminKey: undefined } })).status === 503
    && (await guest.post('/verwaltung/anmelden', { schluessel: 'kurz' }, { e: { ...env, adminKey: 'kurz' } })).status === 503);
  check('Verwaltung: Anmeldung von einer fremden Seite abgelehnt', (await guest.post('/verwaltung/anmelden', { schluessel: KEY }, { headers: { Origin: 'https://boese.example', 'Content-Type': 'application/json' } })).status === 400);
  const r = await admin.post('/verwaltung/anmelden', { schluessel: KEY });
  check('Verwaltung: Anmeldung setzt ein sicheres Cookie', r.status === 200 && /^__Host-rr-verwaltung=.*Secure; HttpOnly; SameSite=Strict$/.test(r.set));
  check('Verwaltung gibt keinen Zugang zur App', !(await isApp(admin)));
  const bad = [{ name: '' }, { name: 'x'.repeat(61) }, { name: 'X', bis: '2026-13-45' }, { name: 'X', bis: 'morgen' }, { name: 'X', geraete: 0 }, { name: 'X', geraete: 1.5 }, { name: 'X', geraete: '3' }, { name: 5 }];
  const ok = [];
  for (const b of bad) if ((await admin.post('/verwaltung/anlegen', b)).status !== 400) ok.push(JSON.stringify(b));
  check('Verwaltung: unsinnige Angaben abgelehnt', !ok.length && !(await list()).length, ok.join(' '));
}

// ---------- Einlösen, Geräte, Sperren ----------
{
  const code = await invite({ name: 'Anna', geraete: 2 });
  const a = client(), b = client(), c = client();
  check('Code: 12 Zeichen ohne I, L, O, U', /^[0-9A-HJKMNP-TV-Z]{12}$/.test(code), code);
  check('Code: Schreibweise egal, Verwechslungen berichtigt', cleanCode('k7qf-m2xp 9rtd') === 'K7QFM2XP9RTD' && cleanCode('oil') === '011');
  check('Unbekannter Code', (await redeem(a, 'AAAA-AAAA-AAAA')).data.grund === 'unbekannt' && (await redeem(a, '')).data.grund === 'unbekannt' && !(await isApp(a)));
  check('Einlösen von einer fremden Seite abgelehnt', (await a.post('/zugang/einloesen', { code }, { headers: { Origin: 'https://boese.example', 'Content-Type': 'application/json' } })).status === 400);
  const r = await redeem(a, code.toLowerCase().replace(/(.{4})(?=.)/g, '$1-'));
  check('Einladung öffnet die App', r.data.ok && /^__Host-rr=[0-9a-f]{64}; .*Secure; HttpOnly; SameSite=Lax$/.test(r.set) && await isApp(a) && (await a.get('/js/app.js')).status === 200 && (await a.get('/zugang/status')).status === 200);
  check('App-Dateien werden nicht gemeinsam zwischengespeichert', (await a.get('/js/app.js')).headers.get('Cache-Control') === 'private, no-cache');
  check('Datenbank kennt nur den Hash der Kennung', db.prepare('SELECT hash FROM geraet').all().map((x) => x.hash).join() === await sha256(a.jar['__Host-rr']));
  await redeem(a, code);
  check('Dasselbe Gerät zählt nicht doppelt', (await list())[0].angemeldet === 1 && await isApp(a));
  await redeem(b, code);
  check('Höchstzahl der Geräte', (await redeem(c, code)).data.grund === 'voll' && !(await isApp(c)) && await isApp(b));
  await b.post('/zugang/abmelden');
  check('Abmelden macht einen Platz frei', !(await isApp(b)) && !b.jar['__Host-rr'] && (await redeem(c, code)).data.ok);
  const { id } = (await list())[0];
  await admin.post('/verwaltung/sperren', { id });
  check('Gesperrt: sofort kein Zugang mehr, auch nicht neu', !(await isApp(a)) && (await a.get('/js/config/sources.js?probe=2')).status === 403 && (await redeem(b, code)).data.grund === 'gesperrt' && (await list())[0].stand === 'gesperrt');
  await admin.post('/verwaltung/freigeben', { id });
  check('Freigegeben: Geräte kommen wieder hinein', await isApp(a));
  await admin.post('/verwaltung/geraete-abmelden', { id });
  check('Alle Geräte abmelden: Einladung gilt weiter', !(await isApp(a)) && (await redeem(a, code)).data.ok);
  await admin.post('/verwaltung/loeschen', { id });
  check('Gelöscht: Einladung und Geräte weg', !(await isApp(a)) && !(await list()).length && !db.prepare('SELECT 1 FROM geraet').all().length);
}

// ---------- Ablauf und Aufräumen ----------
{
  const start = now, today = dayOf(now), a = client();
  const job = await invite({ name: 'Firma X', bis: today }), friend = await invite({ name: 'Ben' });
  await redeem(a, job);
  now = Date.parse('2026-06-15T21:59:00Z'); // 23:59 Uhr in Deutschland
  check('Ablauf: am letzten Tag bis Mitternacht deutscher Zeit gültig', await isApp(a));
  now += 2 * 60000;
  check('Ablauf: danach kein Zugang', !(await isApp(a)) && (await redeem(a, job)).data.grund === 'abgelaufen');
  const b = client();
  await redeem(b, friend);
  check('Kennung wird nicht bei jedem Besuch erneuert', !(await b.get('/')).set);
  now += 31 * DAY;
  check('Nach einem Monat erneuert ein Besuch das Cookie', (await b.get('/')).set?.startsWith(`__Host-rr=${b.jar['__Host-rr']};`) && !(await b.get('/')).set);
  check('Anmeldung der Verwaltung läuft ab', (await admin.get('/verwaltung/liste')).status === 403);
  await admin.post('/verwaltung/anmelden', { schluessel: KEY });
  check('Abgelaufene Einladung nach 30 Tagen gelöscht, samt Geräten', (await list()).map((x) => x.name).join() === 'Ben' && db.prepare('SELECT 1 FROM geraet').all().length === 1);
  now += 401 * DAY;
  check('Gerät nach 400 Tagen ohne Besuch abgemeldet', !(await isApp(b)));
  now = start;
}

// ---------- Radar der Startseite ----------
{
  const real = Date.now, at = Date.parse('2026-06-15T10:02:00Z'), t = Date.parse('2026-06-15T10:00:00Z') / 1000, asked = [];
  let clock = at;
  Date.now = () => clock;
  const frame = (run) => () => Response.json({ radar: [{ precipitation_5: 'eF7T', source: `RADARCOMP::RV::${new Date(run * 1000).toISOString()}` }] });
  let answer = frame(t);
  const e = { ...env, fetch: async (url, o) => { asked.push([url, o]); return answer(); } };
  const get = (q) => guest.get(`/zugang/radar${q}`, { e });
  const a = await get(`?t=${t}`), b = await get(`?t=${t}`);
  check('Radar: Gäste bekommen das Bild vom eigenen Server, abgerufen nur einmal', a.status === 200 && a.text === 'eF7T' && b.text === 'eF7T' && asked.length === 1 && asked[0][0].startsWith('https://api.brightsky.dev/radar?date=2026-06-15T10:00:00.000Z&'), asked[0]?.[0]);
  check('Radar: nichts über den Gast geht weiter, der Service Worker legt es nicht ab', Object.keys(asked[0][1]).join() === 'signal' && a.headers.get('X-Zugang') === 'radar' && a.headers.get('X-Gemessen') === '1');
  const bad = await Promise.all(['', '?t=abc', `?t=${t + 1}`, `?t=${t + 5700}`, `?t=${t - 9000}`].map(get));
  check('Radar: nur glatte Uhrzeiten, zwei Stunden zurück bis 90 Minuten voraus', bad.every((r) => r.status === 400) && asked.length === 1, bad.map((r) => r.status).join());
  answer = () => Response.json({ radar: [] });
  const none = await get(`?t=${t - 300}`);
  answer = () => { throw new Error('aus'); };
  const down = await get(`?t=${t - 300}`);
  check('Radar: fehlendes Bild und Ausfall werden nicht gemerkt', none.status === 404 && down.status === 502 && none.headers.get('Cache-Control') === 'no-store');
  answer = frame(t);
  const ahead = await get(`?t=${t + 300}`);
  clock = at + 301000; // inzwischen gemessen
  answer = frame(t + 300);
  const later = await get(`?t=${t + 300}`);
  check('Radar: Vorhersage ist gekennzeichnet und macht nach fünf Minuten der Messung Platz', ahead.headers.get('X-Gemessen') === '0' && ahead.headers.get('Cache-Control') === 'private, max-age=300' && later.headers.get('X-Gemessen') === '1');
  Date.now = real;
}

// ---------- Zusammenspiel mit App und Workflow ----------
{
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  check('Service Worker legt die Startseite nicht als App ab', read('sw.js').includes("!res.headers.has('X-Zugang')"));
  check('App fragt nach der Sperre und meldet das Gerät beim Löschen ab', read('js/app-update.js').includes('./zugang/status?probe=') && read('js/state.js').includes('./zugang/abmelden'));
  const cfg = read('cloudflare/wrangler.jsonc');
  check('Cloudflare prüft jede Anfrage, keine offenen Vorschau-Adressen, keine Protokolle', /"run_worker_first": true/.test(cfg) && /"preview_urls": false/.test(cfg) && /"observability": \{ "enabled": false \}/.test(cfg));
  check('Veröffentlicht wird nur von main', /\n  cloudflare:\n    needs: \[unit, e2e\]\n    if: github\.ref == 'refs\/heads\/main'/.test(read('.github/workflows/tests.yml')));
  const umzug = read('umzug/index.html'), files = [...umzug.matchAll(/(?:src|srcset|href)="([\w-]+\.\w+)"/g)].map((m) => m[1]);
  check('Umzugsseite: alle Bilder liegen im Ordner', files.length >= 9 && files.every((f) => existsSync(new URL(`../umzug/${f}`, import.meta.url))), files.join());
  check('GitHub Pages bekommt nur den Umzugshinweis', /path: umzug/.test(read('.github/workflows/tests.yml')) && !/path: _site/.test(read('.github/workflows/tests.yml')) && existsSync(new URL('../umzug/sw.js', import.meta.url)));
}

process.exit(fail ? 1 : 0);
