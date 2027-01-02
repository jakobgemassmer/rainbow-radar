// Radarkacheln für die weit herausgezoomte Karte (EUROPE_TILES): Ein eigener Zeitplan holt jedes neue Bild von RainViewer einmal
// für alle. Beim Herauszoomen braucht der Film sonst auf einen Schlag mehr Kacheln, als RainViewer je Minute erlaubt
// (js/radar-tiles.js: TILE_RATE), und steht bis zu einer Minute. Kennt nichts von Cloudflare: So prüft tests/europa.test.mjs es.
import { EUROPE_TILES, RV_DEFAULT_HOST, RV_TILE, RV_URL, TILE_PX } from '../js/config/sources.js';

const PER_RUN = 1;      // Bilder je Aufruf: Cloudflare erlaubt 50 Abrufe. Neu ist alle 10 min eines, jeder zweite Aufruf füllt also Lücken
const TIMEOUT = 20000;
const PNG = [0x89, 0x50, 0x4e, 0x47], MAX_BYTES = 1000000;

/** Alle Kacheln eines Bildes als 'z/x/y' */
export const TILES = Object.entries(EUROPE_TILES.boxes).flatMap(([z, b]) => {
  const out = [];
  for (let x = b.x0; x <= b.x1; x++) for (let y = b.y0; y <= b.y1; y++) out.push(`${z}/${x}/${y}`);
  return out;
});

async function get(env, url) {
  const res = await env.fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res;
}
async function tile(env, id, t) {
  const png = new Uint8Array(await (await get(env, `${RV_DEFAULT_HOST}/v2/radar/${id}/${2 * TILE_PX}/${t}/${RV_TILE.scheme}/${RV_TILE.smooth}_${RV_TILE.snow}.png`)).arrayBuffer());
  if (PNG.some((b, i) => png[i] !== b) || png.length > MAX_BYTES) throw new Error('RainViewer: unerwartete Kachel');
  return [t, png];
}

/**
 * Fehlende Bilder holen, das neueste zuerst; ein Bild kommt nur vollständig in den Vorrat.
 * env: { fetch, images(): Kennungen der vorhandenen Bilder, put(Kennung, [[z/x/y, PNG], …], Kennungen, die bleiben) }
 * @returns {Promise<string[]>} Fehler
 */
export async function refillEurope(env) {
  const { past } = (await (await get(env, RV_URL)).json()).radar;
  const ids = past.map((p) => /^\/v2\/radar\/(\w+)$/.exec(p.path)?.[1]).filter(Boolean).reverse();
  const have = await env.images(), errors = [];
  for (const id of ids.filter((i) => !have.includes(i)).slice(0, PER_RUN)) {
    try { await env.put(id, await Promise.all(TILES.map((t) => tile(env, id, t))), ids); } catch (e) { errors.push(String(e?.message ?? e)); }
  }
  return errors;
}
