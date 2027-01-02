// Radarkacheln der weit herausgezoomten Karte vom eigenen Server (cloudflare/europa.js, EUROPE_TILES): zählen nicht für die
// Abrufgrenze von RainViewer. Fehlt dort ein Bild oder antwortet er nicht, lädt js/radar-tiles.js sie wie sonst direkt.
import { EUROPE_TILES, TILE_PX } from './config/sources.js';
import { TIMEOUT_MS, EUROPE_PAUSE_MS } from './config/timing.js';

const NOT_FOUND = 404;
const URL_RE = new RegExp(`/v2/radar/(\\w+)/${2 * TILE_PX}/(\\d+)/(\\d+)/(\\d+)/`);
const missing = new Map(); // Kennung des Bildes ('' = ganzer Server) -> bis wann (ms) nicht mehr fragen

/** Kachel dieser RainViewer-Adresse: { id, url } beim eigenen Server, wenn er sie haben müsste, sonst null */
function own(url, now = Date.now()) {
  const m = URL_RE.exec(url);
  if (!m) return null;
  const [, id, z, x, y] = m, b = EUROPE_TILES.boxes[z];
  if (!b || +x < b.x0 || +x > b.x1 || +y < b.y0 || +y > b.y1) return null;
  return ['', id].some((k) => missing.get(k) > now) ? null : { id, url: `${EUROPE_TILES.url}/${id}/${z}/${x}/${y}` };
}
/** Kommt diese Kachel voraussichtlich vom eigenen Server (kostet dann keinen Abruf bei RainViewer)? */
export const fromServer = (url) => !!own(url);

/** Kachelbild vom eigenen Server oder null */
export async function serverTile(url) {
  const t = own(url);
  if (!t) return null;
  const skip = (key) => { missing.set(key, Date.now() + EUROPE_PAUSE_MS); return null; };
  try {
    const r = await fetch(t.url, { signal: AbortSignal.timeout(TIMEOUT_MS.europe) });
    if (r.status === NOT_FOUND) return skip(r.headers.get('X-Zugang') ? t.id : ''); // ohne X-Zugang: anderer Server, hat gar keine
    return r.ok && r.headers.get('Content-Type') === 'image/png' ? await r.blob() : skip('');
  } catch { return skip(''); }
}
