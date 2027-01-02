// Vorrat an Wetterdaten für Berlin: Ein Zeitplan holt sie im Voraus, die App bekommt sie beim Öffnen in einer Antwort
// (js/berlin.js). Die Antworten der Dienste gehen ungelesen durch: Cloudflare erlaubt im kostenlosen Tarif 10 ms Rechenzeit je
// Aufruf, das reicht nicht, um den Regen auszurechnen. Das tut das Gerät, für seinen genauen Ort.
//   radar   alle 5 min: neueste Messung und Vorhersage des DWD über Bright Sky für BERLIN.box
//   wetter  alle 10 min: Vorhersage von Open-Meteo für BERLIN.place
//   schnee  alle 10 min: neuestes Bild von RainViewer, nur für Regen oder Schnee
// Kennt nichts von Cloudflare: So prüft tests/berlin.test.mjs es in Node.
import { BERLIN, BRIGHTSKY_RADAR_URL, RV_DEFAULT_HOST, RV_TILE, RV_URL, TILE_PX } from '../js/config/sources.js';
import { forecastUrl } from '../js/forecast-url.js';

export const PARTS = ['radar', 'wetter', 'schnee'];
const MIN = 60000, SLOT = 5, SLOTS = 2;      // Takt des Zeitplans (min); wetter und schnee im Wechsel
const BACK = 15, AHEAD = 125;                // min: so weit zurück liegt das neueste Bild höchstens, so weit voraus braucht es die App
const TIMEOUT = 20000, MAX_CHARS = 1500000;  // ein Eintrag der Datenbank fasst 2 MB
const CHUNK = 8192;

async function get(env, url) {
  const res = await env.fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res;
}
/** Antwort als Text, der ungelesen in den Vorrat kommt */
async function text(env, url) {
  const t = (await (await get(env, url)).text()).trim();
  if (t[0] !== '{' || t.at(-1) !== '}' || t.length > MAX_CHARS) throw new Error(`${new URL(url).host}: unerwartete Antwort`);
  return t;
}
const part = (at, rest, body) => `${JSON.stringify({ at, ...rest }).slice(0, -1)},"j":${body}}`;

const LOAD = {
  async radar(env) {
    const { box } = BERLIN, base = Math.floor(env.now / (SLOT * MIN)) * SLOT * MIN, iso = (min) => new Date(base + min * MIN).toISOString().replace('.000', '');
    return part(env.now, { box }, await text(env, `${BRIGHTSKY_RADAR_URL}?bbox=${box.top},${box.left},${box.bottom},${box.right}&date=${iso(-BACK)}&last_date=${iso(AHEAD)}&format=compressed`));
  },
  async wetter(env) {
    const url = forecastUrl(BERLIN.place.lat, BERLIN.place.lon);
    return part(env.now, { url }, await text(env, url));
  },
  async schnee(env) {
    const last = (await (await get(env, RV_URL)).json()).radar.past.at(-1), { z, x, y } = BERLIN.snow;
    if (!/^\/[\w/.-]+$/.test(last.path)) throw new Error('RainViewer: unerwarteter Pfad');
    const png = new Uint8Array(await (await get(env, `${RV_DEFAULT_HOST}${last.path}/${2 * TILE_PX}/${z}/${x}/${y}/${RV_TILE.scheme}/${RV_TILE.smooth}_${RV_TILE.snow}.png`)).arrayBuffer());
    let bin = '';
    for (let i = 0; i < png.length; i += CHUNK) bin += String.fromCharCode(...png.subarray(i, i + CHUNK));
    return JSON.stringify({ at: last.time * 1000, png: btoa(bin) });
  },
};

/**
 * Vorrat erneuern. Was scheitert, bleibt, wie es ist; ob es noch taugt, entscheidet die App nach seinem Alter.
 * env: { now (ms), fetch, put(name, text) }
 * @returns {Promise<string[]>} Fehler
 */
export async function refill(env) {
  const second = PARTS[1 + Math.floor(env.now / (SLOT * MIN)) % SLOTS];
  const done = await Promise.allSettled(['radar', second].map(async (name) => env.put(name, await LOAD[name](env))));
  return done.filter((r) => r.status === 'rejected').map((r) => String(r.reason?.message ?? r.reason));
}

/** Die vorhandenen Teile (Map Name -> JSON) als eine Antwort */
export const packOf = (parts) => `{${PARTS.filter((n) => parts.get(n)).map((n) => `"${n}":${parts.get(n)}`).join()}}`;
