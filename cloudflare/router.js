// Beantwortet jede Anfrage an die Adresse der App. Ohne gültige Einladung gibt es nur die Startseite, Symbole und die
// Anmeldeseite der Verwaltung; jede Datei der App wird einzeln geprüft.
import { ADMIN_DAYS, DEVICE_DAYS } from './einladungen.js';

const DEVICE = '__Host-rr', ADMIN = '__Host-rr-verwaltung';
const DAY_S = 86400;
/** Ohne Buchstaben, die man verwechselt (I, L, O, U). Genau 32 Zeichen: Die unteren 5 Bit eines Zufallsbytes wählen eines aus, alle gleich oft */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 12; // 60 Bit: nicht zu erraten
const MIN_ADMIN_KEY = 20;
const MAX_BODY = 2000, MAX_NAME = 60, MAX_DEVICES = 100;
/** Radarbilder für die Startseite: alle 5 min eines, abrufbar von RADAR.backS zurück bis RADAR.aheadS voraus (Vorhersage
 *  des DWD, alle 5 min neu gerechnet: RADAR.freshS). Der Server holt sie, der Wetterdienst sieht die Gäste nicht */
const RADAR = { url: 'https://api.brightsky.dev/radar', stepS: 300, backS: 7200, aheadS: 5400, freshS: 300, maxBytes: 3e6, timeoutMs: 10000 };
/** Dateien, die auch ohne Einladung abrufbar sind */
const PUBLIC = /^\/(?:zugang\/[\w-]+\.(?:css|js|webp)|icons\/[\w-]+\.(?:png|svg|jpg)|manifest\.webmanifest)$/;

const SECURITY = { 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' };
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY, ...headers } });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const newCode = () => [...crypto.getRandomValues(new Uint8Array(CODE_LENGTH))].map((b) => ALPHABET[b & (ALPHABET.length - 1)]).join('');

/** Eingetippten Code vereinheitlichen: Trennzeichen weg, Verwechslungen (O, I, L) berichtigen */
export const cleanCode = (s) => String(s).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

/** Kennung aus dem Cookie name, sonst null */
function readCookie(req, name) {
  for (const part of (req.headers.get('Cookie') || '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === name && /^[0-9a-f]{64}$/.test(v)) return v;
  }
  return null;
}
const cookieHash = async (req, name) => { const v = readCookie(req, name); return v && sha256(v); };
const cookie = (name, value, days, sameSite) => `${name}=${value}; Path=/; Max-Age=${days * DAY_S}; Secure; HttpOnly; SameSite=${sameSite}`;
const deviceCookie = (token) => cookie(DEVICE, token, DEVICE_DAYS, 'Lax');

async function asset(req, env, path, headers) {
  const res = await env.assets.fetch(new Request(new URL(path, req.url), { method: req.method, headers: req.headers }));
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...SECURITY, ...headers })) out.headers.set(k, v);
  return out;
}

/** Startseite oder Verwaltung. X-Zugang: Der Service Worker der App legt diese Seiten nicht als App ab (sw.js) */
async function page(req, env, name) {
  const res = await env.assets.fetch(new Request(new URL(`/zugang/${name}.html`, req.url)));
  const html = (await res.text()).replaceAll('%ADRESSE%', new URL(req.url).origin);
  return new Response(req.method === 'HEAD' ? null : html, { status: res.status, headers: { 'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store', 'Content-Security-Policy': PAGE_CSP, 'Referrer-Policy': 'no-referrer', 'X-Zugang': name, ...SECURITY } });
}

/** Körper einer eigenen Anfrage; null, wenn sie von einer fremden Seite kommt oder nicht passt */
async function body(req) {
  if (req.headers.get('Origin') !== new URL(req.url).origin || !req.headers.get('Content-Type')?.startsWith('application/json')) return null;
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  try { const data = JSON.parse(text); return data && typeof data === 'object' ? data : null; } catch { return null; }
}

/** Angaben für eine neue Einladung prüfen; null, wenn etwas nicht stimmt */
function inviteFrom({ name, bis = null, geraete = null }) {
  name = typeof name === 'string' ? name.trim() : '';
  if (!name || name.length > MAX_NAME) return null;
  if (bis !== null && !(typeof bis === 'string' && /^\d{4}-\d\d-\d\d$/.test(bis) && !Number.isNaN(Date.parse(bis)))) return null;
  if (geraete !== null && !(Number.isInteger(geraete) && geraete >= 1 && geraete <= MAX_DEVICES)) return null;
  return { code: newCode(), name, bis, geraete };
}

async function deviceApi(req, env, action) {
  const old = await cookieHash(req, DEVICE);
  if (action === 'status' && req.method === 'GET') {
    return old && (await env.call('check', old)).ok ? json({ gesperrt: false }) : json({ gesperrt: true }, 403);
  }
  if (req.method !== 'POST') return json({}, 405);
  const data = await body(req);
  if (!data) return json({}, 400);
  if (action === 'einloesen') {
    const token = newToken();
    const r = await env.call('redeem', cleanCode(data.code ?? ''), await sha256(token), old);
    return r.ok ? json(r, 200, { 'Set-Cookie': deviceCookie(token) }) : json(r, 403);
  }
  if (action === 'abmelden') {
    if (old) await env.call('signOut', old);
    return json({}, 200, { 'Set-Cookie': cookie(DEVICE, '', 0, 'Lax') });
  }
  return json({}, 404);
}

const frames = new Map(); // Uhrzeit (s) -> { text, measured, until }; lebt, solange Cloudflare den Worker behält
/** Ein Radarbild des DWD über Bright Sky (?t=Uhrzeit in s). X-Gemessen: 1 Messung, 0 Vorhersage (auch kurz nach ihrer Uhrzeit, bis die
 *  Messung da ist). X-Zugang: nicht im Speicher der App ablegen (sw.js) */
async function radar(req, env) {
  const t = Number(new URL(req.url).searchParams.get('t')), now = Date.now() / 1000;
  if (req.method !== 'GET' || !Number.isInteger(t) || t % RADAR.stepS || t > now + RADAR.aheadS || t < now - RADAR.backS) return json({}, 400);
  for (const [k, f] of frames) if (f.until < now) frames.delete(k);
  let f = frames.get(t);
  if (!f) {
    try {
      const at = new Date(t * 1000).toISOString();
      const res = await env.fetch(`${RADAR.url}?date=${at}&last_date=${at}&format=compressed`, { signal: AbortSignal.timeout(RADAR.timeoutMs) });
      const r = res.ok && (await res.json()).radar?.[0], text = r?.precipitation_5;
      if (typeof text !== 'string' || !text || text.length > RADAR.maxBytes) return json({}, 404); // noch nicht da
      const measured = Date.parse(String(r.source).split('::').at(-1)) / 1000 === t; // der Lauf am Ende der Quelle
      f = { text, measured, until: measured ? t + RADAR.backS : now + RADAR.freshS };
    } catch { return json({}, 502); }
    frames.set(t, f);
  }
  return new Response(f.text, { headers: { 'Content-Type': 'text/plain', ...SECURITY, 'X-Zugang': 'radar', 'X-Gemessen': f.measured ? '1' : '0',
    'Cache-Control': `private, max-age=${f.measured ? RADAR.backS : Math.max(0, Math.round(f.until - now))}` } });
}

/** Vorrat an Wetterdaten für Berlin (vorrat.js), nur für eingeladene Geräte. X-Zugang wie bei radar */
async function berlin(req, env) {
  if (req.method !== 'GET') return json({}, 405);
  const token = await cookieHash(req, DEVICE);
  if (!token) return json({}, 403);
  const [access, text] = await Promise.all([env.call('check', token), env.pack()]);
  if (!access.ok) return json({}, 403);
  return new Response(text, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Zugang': 'berlin', ...SECURITY } });
}

/** Radarkachel für Europa (europa.js): <Bild>/z/x/y, nur für eingeladene Geräte. Ein Bild ändert sich nie. X-Zugang wie bei radar */
async function tile(req, env, key) {
  if (req.method !== 'GET') return json({}, 405);
  const token = await cookieHash(req, DEVICE);
  if (!token) return json({}, 403);
  const [access, png] = await Promise.all([env.call('check', token), env.tile(key)]);
  if (!access.ok) return json({}, 403);
  if (!png) return json({}, 404, { 'X-Zugang': 'kachel' });
  return new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': `private, max-age=${RADAR.backS}, immutable`, 'X-Zugang': 'kachel', ...SECURITY } });
}

async function adminApi(req, env, action) {
  const session = await cookieHash(req, ADMIN);
  const isAdmin = !!session && await env.call('isAdmin', session);
  if (action === 'liste' && req.method === 'GET') return isAdmin ? json(await env.call('list')) : json({}, 403);
  if (req.method !== 'POST') return json({}, 405);
  const data = await body(req);
  if (!data) return json({}, 400);
  if (action === 'anmelden') {
    if (!env.adminKey || env.adminKey.length < MIN_ADMIN_KEY) return json({ grund: 'nicht eingerichtet' }, 503);
    if (await sha256(String(data.schluessel ?? '')) !== await sha256(env.adminKey)) return json({ grund: 'falsch' }, 403);
    const token = newToken();
    await env.call('adminSignIn', await sha256(token));
    return json({}, 200, { 'Set-Cookie': cookie(ADMIN, token, ADMIN_DAYS, 'Strict') });
  }
  if (!isAdmin) return json({}, 403);
  if (action === 'abmelden') {
    await env.call('adminSignOut', session);
    return json({}, 200, { 'Set-Cookie': cookie(ADMIN, '', 0, 'Strict') });
  }
  if (action === 'anlegen') {
    const invite = inviteFrom(data);
    if (!invite) return json({}, 400);
    await env.call('create', invite);
    return json({ code: invite.code });
  }
  if (!Number.isInteger(data.id)) return json({}, 400);
  if (action === 'sperren') await env.call('setLocked', data.id, true);
  else if (action === 'freigeben') await env.call('setLocked', data.id, false);
  else if (action === 'geraete-abmelden') await env.call('signOutAll', data.id);
  else if (action === 'loeschen') await env.call('remove', data.id);
  else return json({}, 404);
  return json({});
}

/** env: { assets: Dateien der Seite, adminKey: Schlüssel der Verwaltung, fetch: Abruf im Netz, call(Methode, …): Aufruf im InviteStore, pack(): Vorrat für Berlin als JSON, tile(Bild/z/x/y): Kachel für Europa } */
export async function handle(req, env) {
  const path = new URL(req.url).pathname;
  const api = /^\/(zugang|verwaltung)\/([a-z-]+)$/.exec(path);
  if (path === '/zugang/radar') return radar(req, env);
  if (path === '/zugang/berlin') return berlin(req, env);
  const key = /^\/zugang\/kachel\/(\w{1,40}(?:\/\d{1,2}){3})$/.exec(path);
  if (key) return tile(req, env, key[1]);
  if (api) return (api[1] === 'zugang' ? deviceApi : adminApi)(req, env, api[2]);
  if (req.method !== 'GET' && req.method !== 'HEAD') return json({}, 405);
  if (path === '/verwaltung') return page(req, env, 'verwaltung');
  if (PUBLIC.test(path)) return asset(req, env, path, { 'Cache-Control': 'no-cache' });

  const token = readCookie(req, DEVICE);
  const access = token ? await env.call('check', await sha256(token)) : { ok: false };
  if (!access.ok) return path === '/' ? page(req, env, 'start') : json({ gesperrt: true }, 403);
  return asset(req, env, path === '/' ? '/index.html' : path, { 'Cache-Control': 'private, no-cache', ...(access.renew && { 'Set-Cookie': deviceCookie(token) }) });
}
