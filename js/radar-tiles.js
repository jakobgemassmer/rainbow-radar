// Radarkacheln: RainViewer-Farben ("Universal Blue") -> Reflektivität (dBZ) -> eigene Farbskala.
//
// RainViewer liefert im freien Zugang nur noch die Farbskala "Universal Blue". Darin ist leichter
// Niederschlag (unter 15 dBZ) ein halbtransparentes Beige, das auf der Karte kaum auffällt – die
// Regengebiete wirken dadurch viel kleiner als z. B. bei WetterOnline. Wir lesen deshalb jede Kachel
// aus, rechnen die Farbe in dBZ zurück und färben selbst ein: leichter Regen deutlich sichtbar in
// hellem Blau, darüber die bekannte Skala. Dieselben dBZ-Werte nutzt die Hochrechnung (nowcast.js).
// Mit der Option „snow“ (…/1_1.png) kommt Schnee in eigener Palette (cyan -> blau); wir merken uns
// „Schnee“ und färben ihn in einer Violett-Skala.
//
// Die RainViewer-Farbtabelle (Farbe → dBZ) steht in js/rv-palette.js, die eigenen Farben in js/config/palette.js.
//
// Kodierung im Speicher: Uint8Array je Kachel (TILE×TILE), Bit 0–6 = round(dBZ · DBZ_CODE.scale), Bit 7 = Schnee,
// 0 = kein Niederschlag (js/config/tuning.js).
import { MIN_ALPHA, rgbaKey, ubToDbz, snowToDbz } from './rv-palette.js';
import { RADAR_RAIN, RADAR_SNOW } from './config/palette.js';
import { DBZ_CODE, RADAR_PAINT, RADAR_COARSE, STORE, NOWCAST, WORKER } from './config/tuning.js';
import { lru, smallDevice } from './util.js';
import { workerClient } from './worker-client.js';
import { TILE_PX, TILE_RATE, TILE_STORE, HTTP_TOO_MANY } from './config/sources.js';
import { serverTile } from './europe-tiles.js';
import { TIMEOUT_MS, PAINT_MS } from './config/timing.js';
import { MIN_MS } from './time.js';
import { frozen } from './config/freeze.js';

/** Marshall-Palmer: Z = a · R^b (Z in mm⁶/m³, R in mm/h); dBZ = 10 · log10(Z) */
const ZR = frozen({ a: 200, b: 1.6 });

export const TILE = TILE_PX;
/** Kleinste angezeigte Stärke (dBZ): erster Punkt der Farbskala */
const DBZ_MIN = RADAR_RAIN[0][0];
export const SNOW = DBZ_CODE.snowBit;
/** Bits der Stärke (ohne Schnee-Bit) */
export const DBZ_BITS = SNOW - 1;
export const enc = (dbz, snow = false) => (dbz < DBZ_MIN ? 0 : Math.min(DBZ_BITS, Math.round(dbz * DBZ_CODE.scale)) | (snow ? SNOW : 0));
export const dec = (v) => (v & DBZ_BITS) / DBZ_CODE.scale;
export const isSnow = (v) => v >= SNOW;

const decodeCache = new Map();
/** RGBA-Bild (Universal Blue, ggf. mit Schnee) -> kodierte dBZ-Werte */
export function decodeRGBA(rgba, out = new Uint8Array(rgba.length >> 2)) {
  for (let i = 0, o = 0; o < out.length; i += 4, o++) {
    const a = rgba[i + 3];
    if (a < MIN_ALPHA) { out[o] = 0; continue; }
    const key = rgbaKey(rgba, i);
    let v = decodeCache.get(key);
    if (v === undefined) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const sd = snowToDbz(r, g, b, a);
      v = sd !== null ? enc(sd, true) : enc(ubToDbz(r, g, b, a));
      if (decodeCache.size < STORE.colors) decodeCache.set(key, v);
    }
    out[o] = v;
  }
  return out;
}

// ---------------- eigene Farbskala (dBZ -> RGBA, js/config/palette.js) ----------------
/** dBZ -> [r,g,b,a(0..1)] oder null; snow = Schneefarben */
export function dbzColor(dbz, snow = false) {
  if (!(dbz >= DBZ_MIN)) return null;
  const st = snow ? RADAR_SNOW : RADAR_RAIN;
  for (let i = 1; i < st.length; i++) {
    if (dbz <= st[i][0]) {
      const [d0, c0] = st[i - 1], [d1, c1] = st[i];
      const f = (dbz - d0) / (d1 - d0);
      return c0.map((v, j) => v + (c1[j] - v) * f);
    }
  }
  return st[st.length - 1][1];
}

// ---------------- geglättete Darstellung ----------------
// Die Kacheln haben harte Kanten: Niederschlagsränder als Pixeltreppen und gerade Grenzen zwischen
// Regen und Schnee (RainViewer bestimmt Schnee auf einem groben Raster). Für die Anzeige glätten wir
// deshalb leicht: dBZ mit kleinem Radius (weiche Ränder), den Schneeanteil mit größerem Radius
// (Regen geht über ~20–30 km in Schnee über). Die Hochrechnung rechnet weiter mit den Originalwerten.
const { blurDbz: R_DBZ, blurSnow: R_SNOW, snowEdge, fade: FADE, maxDbz, lutStep, minWeight } = RADAR_PAINT;
const SMOOTH_PAD = 2 * R_SNOW + 2; // Rand, den die (zweifache) Glättung von Nachbarkacheln braucht
const FILL = DBZ_MIN - FADE - 1;   // „kein Niederschlag“ für die Glättung: unter dem weichen Rand
const QN = Math.round((maxDbz - DBZ_MIN) / lutStep) + 1; // Farbtabellen in lutStep-dBZ-Schritten
const RGBA = 4;
const RC = new Float32Array(QN * RGBA), SC = new Float32Array(QN * RGBA);
for (let q = 0; q < QN; q++) {
  const z = DBZ_MIN + q * lutStep;
  RC.set(dbzColor(z, false), q * RGBA); SC.set(dbzColor(z, true), q * RGBA);
}

function blurPass(a, b, W, H, r) {
  const n = 2 * r + 1;
  for (let y = 0; y < H; y++) { // waagrecht a -> b
    const o = y * W;
    let s = 0;
    for (let k = -r; k <= r; k++) s += a[o + Math.min(W - 1, Math.max(0, k))];
    for (let x = 0; x < W; x++) {
      b[o + x] = s / n;
      s += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
    }
  }
  // senkrecht b -> a, zeilenweise mit laufenden Spaltensummen (speicherfreundlich)
  const cs = colSums.length >= W ? colSums : (colSums = new Float64Array(W));
  cs.fill(0, 0, W);
  for (let k = -r; k <= r; k++) { const o = Math.min(H - 1, Math.max(0, k)) * W; for (let x = 0; x < W; x++) cs[x] += b[o + x]; }
  for (let y = 0; y < H; y++) {
    const o = y * W, add = Math.min(H - 1, y + r + 1) * W, sub = Math.max(0, y - r) * W;
    for (let x = 0; x < W; x++) { a[o + x] = cs[x] / n; cs[x] += b[add + x] - b[sub + x]; }
  }
}
let colSums = new Float64Array(0);
/** Zweifacher Kastenfilter (≈ Gauß) an Ort und Stelle */
function blur(a, W, H, r, tmp) { blurPass(a, tmp, W, H, r); blurPass(a, tmp, W, H, r); }

/**
 * Kodierte dBZ-Werte -> RGBA, geglättet (weiche Ränder, runde Grenze Regen/Schnee mit kurzem Übergang).
 * @param crop  {x, y, w, h}: nur diesen Ausschnitt ausgeben (für Kacheln mit Rand aus Nachbarkacheln)
 */
export function paintSmooth(vals, W, H, crop = { x: 0, y: 0, w: W, h: H }, out = new Uint8ClampedArray(crop.w * crop.h * RGBA)) {
  const N = W * H, d = new Float32Array(N), tmp = new Float32Array(N);
  let any = false, anySnow = false;
  for (let i = 0; i < N; i++) {
    const v = vals[i];
    if (v) { d[i] = dec(v); any = true; if (v >= SNOW) anySnow = true; } else d[i] = FILL;
  }
  out.fill(0);
  if (!any) return out;
  blur(d, W, H, R_DBZ, tmp);
  let sf = null;
  if (anySnow) {
    const w = new Float32Array(N);
    sf = new Float32Array(N);
    for (let i = 0; i < N; i++) { const v = vals[i]; if (v) { w[i] = 1; if (v >= SNOW) sf[i] = 1; } }
    blur(w, W, H, R_SNOW, tmp); blur(sf, W, H, R_SNOW, tmp);
    for (let i = 0; i < N; i++) sf[i] = w[i] > minWeight ? sf[i] / w[i] : 0;
  }
  for (let y = 0; y < crop.h; y++) {
    for (let x = 0; x < crop.w; x++) {
      const i = (y + crop.y) * W + x + crop.x, z = d[i];
      const fade = (z - (DBZ_MIN - FADE)) / FADE;
      if (fade <= 0) continue;
      const q = Math.min(QN - 1, Math.max(0, Math.round((z - DBZ_MIN) / lutStep))) * RGBA, o = (y * crop.w + x) * RGBA;
      const f = sf ? Math.min(1, Math.max(0, (sf[i] - 0.5) * snowEdge + 0.5)) : 0;
      out[o] = RC[q] + (SC[q] - RC[q]) * f;
      out[o + 1] = RC[q + 1] + (SC[q + 1] - RC[q + 1]) * f;
      out[o + 2] = RC[q + 2] + (SC[q + 2] - RC[q + 2]) * f;
      out[o + 3] = 255 * (RC[q + 3] + (SC[q + 3] - RC[q + 3]) * f) * Math.min(1, fade);
    }
  }
  return out;
}


/** Regenrate (mm/h) -> dBZ nach Marshall-Palmer (Z = a·R^b, ZR oben) */
export const rateToDbz = (r) => (r <= 0 ? -Infinity : 10 * Math.log10(ZR.a * Math.pow(r, ZR.b)));
/** dBZ -> Regenrate (mm/h), Umkehrung von rateToDbz */
export const dbzToRate = (dbz) => (10 ** (dbz / 10) / ZR.a) ** (1 / ZR.b);
/** Regenstärke (mm/h) eines kodierten Wertes (0 = trocken), über eine Tabelle */
const RATE = Float32Array.from({ length: DBZ_BITS + 1 }, (_, v) => (v ? dbzToRate(dec(v)) : 0));
export const rateOf = (v) => RATE[v & DBZ_BITS];

// ---------------- Laden (Browser) ----------------

// Auf schwächeren Geräten (wie bei der Hochrechnung: NOWCAST.tiles.smallDevice) halb so viele Kacheln im Speicher
const MAX_TILES = smallDevice(NOWCAST.tiles.smallDevice) ? STORE.tiles / 2 : STORE.tiles;
// Zwei getrennte Speicher: geladene Kacheln der Server (Abrufgrenze, TILE_RATE) und selbst gerechnete (DWD-Mischung,
// js/dwd-radar.js). Sonst verdrängen die vielen gerechneten Kacheln die geladenen, und dieselbe Kachel wird erneut
// abgerufen. Je Modus füllt sich fast nur einer (DWD: wenige RainViewer-Kacheln), der Speicherbedarf bleibt ähnlich.
const cache = lru(MAX_TILES); // url -> Promise<Uint8Array|null>
const made = lru(MAX_TILES);  // eigener Schlüssel -> Promise<Uint8Array|null>
let cv = null, ctx = null;

// Abrufgrenze je Kachel-Server (TILE_RATE): höchstens perMin Abrufe in jeder gleitenden Minute, Abrufe im Hintergrund
// nur bis perMin − reserve (der Rest bleibt für die sichtbare Karte); nach HTTP 429 eine Pause. Wartende Abrufe
// reihen sich ein; die Zeitgrenze (TIMEOUT_MS.tile) läuft erst ab dem Abruf.
const sent = new Map();   // Server -> Zeitpunkte (ms) der Abrufe der letzten Minute
const paused = new Map(); // Server -> Pause bis (ms)
/** ms bis zum nächsten freien Abruf bei diesem Server (0 = sofort; dann ist der Abruf schon gezählt); urgent: für die Karte;
 *  keep: so viele Abrufe der Minute müssen frei bleiben */
export function tileWait(host, now = Date.now(), urgent = true, keep = urgent ? 0 : TILE_RATE.reserve) {
  const list = (sent.get(host) || []).filter((t) => now - t < MIN_MS);
  sent.set(host, list);
  const max = TILE_RATE.perMin - keep;
  const wait = Math.max((paused.get(host) || 0) - now, list.length >= max ? list[list.length - max] + MIN_MS - now : 0);
  if (wait <= 0) list.push(now);
  return Math.max(0, wait);
}
/** Server nach HTTP 429 eine Weile schonen */
export function tilePause(host, now = Date.now()) { paused.set(host, now + TILE_RATE.pauseS * 1000); }
/** Abrufe, die das Vorladen bei diesem Server jetzt sofort machen darf (ohne zu warten) */
export function tileBudget(host, now = Date.now()) {
  if ((paused.get(host) || 0) > now) return 0;
  const n = (sent.get(host) || []).filter((t) => now - t < MIN_MS).length;
  return Math.max(0, TILE_RATE.perMin - TILE_RATE.reserve - n);
}
// Bedarf je ausstehendem Abruf: Wer eine Kachel will, meldet sich mit alive (noch gebraucht? – z. B. „die Kachel ist noch
// auf der Karte“, „das Vorladen läuft noch“); ohne alive gilt der Bedarf immer. Braucht sie keiner mehr, verfällt der
// Abruf, solange er noch auf die Abrufgrenze wartet – so verbraucht Durchzoomen das Kontingent nicht für Zwischenstufen.
const wants = new Map(); // Kachel-URL -> Set<() => boolean>
const ALWAYS = () => true;
function want(url, alive) {
  let s = wants.get(url);
  if (!s) wants.set(url, (s = new Set()));
  s.add(alive || ALWAYS);
}
const wanted = (url) => { const s = wants.get(url); return !s || [...s].some((f) => f()); };
class Unwanted extends Error {}

// Reihenfolge der wartenden Abrufe je Server: erst „grob zuerst“ (favorTile: wenige Abrufe, mit denen der ganze Film
// läuft; dürfen in die Reserve, bis auf TILE_RATE.answer), dann die Karte (eilig), dann das übrige Vorladen; sonst wer zuerst kam
const slots = new Map(); // Kachel-URL, die auf die Abrufgrenze wartet -> { host, urgent, seq, wake }
const favored = new Set();
const MAX_FAVORED = STORE.painted;
let slotSeq = 0;
/** Abruf dieser Adresse vor allen anderen (js/radar.js: grobe Kacheln, solange die Abrufgrenze knapp ist) */
export function favorTile(url) {
  if (favored.size >= MAX_FAVORED) favored.clear();
  favored.add(url);
  slots.get(url)?.wake?.();
}
/** Darf „grob zuerst“ bei diesem Server gerade nicht mehr (TILE_RATE.answer)? Dann geht es auch nicht mehr vor */
const coarseFull = (host, now = Date.now()) => (sent.get(host) || []).filter((t) => now - t < MIN_MS).length >= TILE_RATE.perMin - TILE_RATE.answer;
const rank = (url, s) => (favored.has(url) && !coarseFull(s.host) ? 2 : s.urgent ? 1 : 0);
/** Wartet beim selben Server ein Abruf, der vorgeht? */
function behind(url, s) {
  const r = rank(url, s);
  for (const [u, o] of slots) if (o !== s && o.host === s.host && (rank(u, o) > r || (rank(u, o) === r && o.seq < s.seq))) return true;
  return false;
}
/** Den wartenden Abruf wecken, der bei diesem Server als Nächster dran ist */
function wakeNext(host) {
  let best = null;
  for (const [u, o] of slots) if (o.host === host && (!best || rank(u, o) > rank(...best) || (rank(u, o) === rank(...best) && o.seq < best[1].seq))) best = [u, o];
  best?.[1].wake?.();
}
/** Auf einen freien Abruf warten (der Reihe nach, s. oben); das Warten kann eilig werden (urgeSlot). Liefert, ob der
 *  Abruf eilig ist; wirft Unwanted, wenn die Kachel währenddessen keiner mehr braucht (nachgesehen spätestens alle
 *  TILE_RATE.recheckMs) */
async function tileSlot(host, url, urgent) {
  const s = { host, urgent, seq: slotSeq++, wake: null };
  slots.set(url, s);
  try {
    for (;;) {
      if (!wanted(url)) throw new Unwanted(url);
      const w = behind(url, s) ? TILE_RATE.recheckMs : s.urgent ? tileWait(host) : tileWait(host, Date.now(), false, favored.has(url) ? TILE_RATE.answer : undefined);
      if (w <= 0) break;
      await new Promise((r) => { s.wake = r; setTimeout(r, Math.min(w, TILE_RATE.recheckMs)); });
    }
  } finally {
    if (slots.get(url) === s) slots.delete(url);
    wakeNext(host);
  }
  return s.urgent || favored.has(url);
}
/** Wartet der Abruf dieser Kachel noch als Hintergrundabruf (Vorladen, Hochrechnung), die Karte braucht sie aber jetzt:
 *  ab sofort als eilig behandeln (sonst wartet die sichtbare Kachel auf das Kontingent des Hintergrunds) */
export function urgeSlot(url) {
  const s = slots.get(url);
  if (s && !s.urgent) { s.urgent = true; s.wake?.(); }
}

// Eigener Kachel-Speicher (TILE_STORE): Ein Radarbild ändert sich nie (jedes hat seinen eigenen Pfad). Der Browser hält
// die Kacheln zwar auch selbst vor, die Abrufgrenze zählte aber jeden Abruf – auch einen, der gar nicht ins Netz geht.
// Darum legt die App geladene Kacheln selbst ab (nur auf dem Gerät; „Daten auf diesem Gerät löschen“ leert ihn mit) und
// sieht vor jedem Abruf nach: Ein Treffer kostet keinen Abruf. Wer die App nach kurzer Zeit wieder öffnet, hat so fast
// das ganze Kontingent für den Kartenausschnitt frei. Bilder, die aus der Bildliste fallen, löscht pruneTileStore.
let tileStore = null;
const openTileStore = () => (tileStore ||= typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(TILE_STORE.name).catch(() => null));
async function storedBlob(url) {
  try {
    const r = await (await openTileStore())?.match(url);
    return r ? await r.blob() : null;
  } catch { return null; } // Speicher gesperrt oder voll: dann eben abrufen
}
function storeBlob(url, blob) {
  openTileStore().then((c) => c?.put(url, new Response(blob, { headers: { 'Content-Type': blob.type } }))).catch(() => {});
}
/** Liegt die Kachel im eigenen Speicher (kostet dann keinen Abruf)? */
export async function tileStored(url) {
  try { return !!(await (await openTileStore())?.match(url)); } catch { return false; }
}
/** Abgelegte Kacheln löschen, deren Adresse keinen der Bildpfade keep enthält; dazu die ältesten über TILE_STORE.max */
export async function pruneTileStore(keep) {
  try {
    const c = await openTileStore();
    if (!c) return;
    const all = await c.keys(); // in der Reihenfolge des Ablegens
    const old = all.filter((r) => !keep.some((p) => r.url.includes(`${p}/`)));
    const rest = all.filter((r) => !old.includes(r));
    await Promise.all([...old, ...rest.slice(0, Math.max(0, rest.length - TILE_STORE.max))].map((r) => c.delete(r)));
  } catch { /* nicht schlimm: beim nächsten Mal */ }
}

/** Kachelbild laden (erst beim eigenen Server, js/europe-tiles.js; sonst Abrufgrenze, Zeitlimit); urgent: vor den Abrufen im Hintergrund; keep: im eigenen Speicher
 *  nachsehen und ablegen (unveränderliche Radarbilder). Fehler werden geworfen */
async function tileBlob(url, urgent = false, keep = false) {
  const hit = keep && await storedBlob(url);
  if (hit) { favored.delete(url); return hit; }
  const own = keep && await serverTile(url);
  if (own) { storeBlob(url, own); favored.delete(url); return own; }
  const host = new URL(url).host;
  const fast = await tileSlot(host, url, urgent);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS.tile);
  let blob;
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit', signal: ctrl.signal, priority: fast ? 'high' : 'low' });
    if (r.status === HTTP_TOO_MANY) tilePause(host);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    blob = await r.blob();
  } finally {
    clearTimeout(timer);
  }
  if (keep) storeBlob(url, blob);
  favored.delete(url);
  return blob;
}

/** Pixel eines Kachelbilds (RGBA, size×size) */
async function blobPixels(blob, size) {
  const bmp = await createImageBitmap(blob);
  if (!cv || cv.width !== size) {
    cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size });
    ctx = cv.getContext('2d', { willReadFrequently: true });
  }
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(bmp, 0, 0, size, size);
  bmp.close?.();
  return ctx.getImageData(0, 0, size, size).data;
}

/** Kachelbild laden und seine Pixel lesen (RGBA, TILE×TILE); urgent wie bei tileBlob; Fehler werden geworfen */
export async function tilePixels(url, urgent = false) {
  return blobPixels(await tileBlob(url, urgent), TILE);
}

/** Kachelbild, das schon da ist, als kodierte Kacheln (TILE): die vier Viertel der großen Kachel z/x/y mit 2 × TILE Pixeln eine Stufe höher */
export async function decodeQuad(blob, { z, x, y }) {
  const size = 2 * TILE, r = await offload({ type: 'decode', blob, size }, [], { urgent: true });
  const big = r?.vals ?? decodeRGBA(await blobPixels(blob, size));
  return (zq, xq, yq) => (zq === z + 1 && xq >> 1 === x && yq >> 1 === y ? quarter(big, (xq & 1) + 2 * (yq & 1)) : null);
}

/** Kachelbild laden und dekodieren (decodeRGBA im Worker, wenn es geht) */
async function tileVals(url, size, decode, urgent) {
  let blob;
  try {
    blob = await tileBlob(url, urgent, true);
  } finally {
    wants.delete(url);
  }
  if (decode === decodeRGBA) {
    const r = await offload({ type: 'decode', blob, size }, [], { urgent, key: url });
    if (r?.vals) return r.vals;
  }
  return decode(await blobPixels(blob, size));
}

/**
 * Kachel laden und dekodieren; gemeinsam genutzt von Karte und Hochrechnung (jede Kachel nur einmal laden).
 * decode: Pixel -> kodierte dBZ (RadarSource.decode, js/radar-source.js); urgent: die Karte zeigt sie jetzt;
 * alive: () => boolean, ob sie noch gebraucht wird (fehlt es: immer; sonst verfällt ein noch wartender Abruf, s. want)
 */
export function loadDbzTile(url, decode = decodeRGBA, urgent = false, alive = null) {
  if (!peekTileVals(url)) {
    want(url, alive);
    if (urgent) { urgeSlot(url); workQueue.hurry(url); }
  }
  return remember(cache, url, () => tileVals(url, TILE, decode, urgent));
}

/** Viertel q (0 links oben, 1 rechts oben, 2 links unten, 3 rechts unten) einer kodierten Kachel mit 2×TILE Pixeln */
export function quarter(big, q) {
  const S = 2 * TILE, x0 = (q & 1) * TILE, y0 = (q >> 1) * TILE, out = new Uint8Array(TILE * TILE);
  for (let r = 0; r < TILE; r++) out.set(big.subarray((y0 + r) * S + x0, (y0 + r) * S + x0 + TILE), r * TILE);
  return out;
}

// „Grob zuerst“ (RADAR_COARSE): Eine Kachel eine Zoomstufe tiefer deckt vier Kacheln ab. Ihr Viertel, auf die doppelte
// Größe gezogen und etwas schwächer, steht für die feine Kachel, bis diese geladen ist – ein Abruf statt vier
/** Schlüssel der groben Fassung einer Kachel im Zwischenspeicher */
export const coarseKey = (key) => `${key}#grob`;
const WEAKER = Uint8Array.from({ length: 2 * SNOW }, (_, v) => (v ? enc(dec(v) - RADAR_COARSE.dbzShift, isSnow(v)) : 0));
/** Viertel q (wie bei quarter) einer kodierten Kachel, auf TILE×TILE vergrößert und um RADAR_COARSE.dbzShift schwächer */
export function coarseQuarter(parent, q) {
  const H = TILE / 2, x0 = (q & 1) * H, y0 = (q >> 1) * H, out = new Uint8Array(TILE * TILE);
  for (let j = 0; j < TILE; j++) {
    const row = (y0 + (j >> 1)) * TILE + x0, o = j * TILE;
    for (let i = 0; i < TILE; i++) out[o + i] = WEAKER[parent[row + (i >> 1)]];
  }
  return out;
}
/** Kodierte Kachel um RADAR_COARSE.dbzShift schwächer (grobe Hochrechnung, js/radar.js) */
export const weakened = (vals) => vals.map((v) => WEAKER[v]);
/** Ist Viertel q einer kodierten Kachel ganz trocken? */
export function quarterDry(parent, q) {
  const H = TILE / 2, x0 = (q & 1) * H, y0 = (q >> 1) * H;
  for (let j = 0; j < H; j++) {
    const row = (y0 + j) * TILE + x0;
    for (let i = 0; i < H; i++) if (parent[row + i]) return false;
  }
  return true;
}

const quads = new Map(); // große Kachel, deren Abruf läuft -> Promise<kodierte Pixel|null>
/**
 * Eine Kachel aus einer großen (2×TILE Pixel, eine Zoomstufe tiefer, gleich fein): ein Abruf liefert vier Kacheln.
 * Alle vier werden unter ihren Schlüsseln keys (Reihenfolge wie quarter) gemerkt; geliefert wird keys[q].
 */
export function loadQuarter(bigUrl, keys, q, decode = decodeRGBA, urgent = false, alive = null) {
  if (!peekTileVals(keys[q])) {
    want(bigUrl, alive);
    if (urgent) { urgeSlot(bigUrl); workQueue.hurry(bigUrl); }
  }
  return remember(cache, keys[q], () => {
    let p = quads.get(bigUrl);
    if (!p) {
      p = tileVals(bigUrl, 2 * TILE, decode, urgent).then((big) => {
        // die anderen drei gleich mit merken (sonst lädt eine Nachbarkachel die große erneut)
        keys.forEach((k, i) => { if (i !== q) remember(cache, k, () => quarter(big, i)); });
        return big;
      }).finally(() => quads.delete(bigUrl));
      quads.set(bigUrl, p);
    }
    return p.then((big) => quarter(big, q));
  });
}

/**
 * Selbst gerechnete kodierte Kachel (js/dwd-radar.js) unter einem Schlüssel einmal erzeugen und merken.
 * Fehler oder null werden nicht gemerkt (beim nächsten Mal neu).
 */
export const cachedVals = (key, make) => remember(made, key, make);
function remember(store, key, make) {
  let p = store.get(key);
  if (p) return p;
  p = Promise.resolve().then(make).catch(() => null)
    .then((v) => { if (!v && store.peek(key) === p) store.delete(key); return v; });
  p.then((v) => { p.value = v; });
  return store.set(key, p);
}

// ---------------- Rechenzeit: Sichtbares zuerst ----------------
// Kacheln dekodieren, mischen (DWD) und malen kostet je Kachel einige ms. Alles läuft über Warteschlangen, eilige
// Aufgaben (die sichtbare Karte) vor dem Vorladen und der Hochrechnung – sonst warten die Bilder des Films hinter
// hundert Kacheln im Hintergrund. Dekodieren und Malen übernimmt ein Worker (js/tile-worker.js; nur WORKER.tileJobs
// Aufgaben zugleich, damit die Reihenfolge hier entschieden wird), sonst und für das Mischen der Hauptthread:
// je Aufgabe ein eigener Schritt der Ereignisschleife, dazwischen zeichnet der Browser.
const nextTask = (() => {
  if (typeof setImmediate === 'function') return setImmediate; // Node (Tests)
  if (typeof MessageChannel === 'undefined') return (fn) => setTimeout(fn, 0);
  const ch = new MessageChannel(), fns = []; // ohne die Mindestpause von setTimeout
  ch.port1.onmessage = () => fns.shift()?.();
  return (fn) => { fns.push(fn); ch.port2.postMessage(0); };
})();

/** Warteschlange mit zwei Stufen; start(fn) -> Promise, höchstens limit zugleich */
function taskQueue(limit, start) {
  const hi = [], lo = [], queued = new Map(), hurried = new Set(), running = new Set();
  let active = 0;
  function pump() {
    while (active < limit) {
      const t = hi.shift() || lo.shift();
      if (!t) return;
      if (t.key != null) { queued.delete(t.key); running.add(t.key); }
      active++;
      start(t.fn).then(t.res, t.rej).finally(() => { active--; running.delete(t.key); pump(); });
    }
  }
  return {
    run(fn, { key = null, urgent = false } = {}) {
      return new Promise((res, rej) => {
        const fast = (key != null && hurried.delete(key)) || urgent;
        const t = { fn, res, rej, key };
        (fast ? hi : lo).push(t);
        if (key != null && !fast) queued.set(key, t);
        pump();
      });
    },
    hurry(key) {
      const t = queued.get(key);
      if (t) { queued.delete(key); lo.splice(lo.indexOf(t), 1); hi.push(t); return; }
      if (running.has(key)) return;
      if (hurried.size >= MAX_HURRIED) hurried.clear();
      hurried.add(key);
    },
  };
}
const MAX_HURRIED = STORE.painted;
const mainQueue = taskQueue(1, (fn) => new Promise((res, rej) => nextTask(() => { try { res(fn()); } catch (e) { rej(e); } })));

/** fn (synchron, rechenintensiv) im Hauptthread ausführen, je Aufgabe ein Schritt; urgent: vor allem anderen.
 *  key: zum Vorziehen (hurry) */
export const cpuRun = (fn, opts) => mainQueue.run(fn, opts);
/** Aufgabe zu key vorziehen (die Karte zeigt sie jetzt); ist sie noch nicht in der Warteschlange, sobald sie kommt */
export const hurry = (key) => mainQueue.hurry(key);

// Zwei Worker, wenn das Gerät genug Kerne hat (Hauptthread und Hochrechnung rechnen daneben weiter)
const cores = globalThis.navigator?.hardwareConcurrency || 1;
const workers = Array.from({ length: Math.max(1, Math.min(WORKER.tilePool, cores - WORKER.spareCores)) }, () =>
  workerClient(() => (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || !globalThis.document
    ? null : new Worker(new URL('./tile-worker.js', import.meta.url), { type: 'module' })), WORKER.strikes));
/** Kachel-Worker schon starten, während die ersten Bilder noch laden */
export const warmTiles = () => workers.forEach((w) => w.warm());
const workQueue = taskQueue(WORKER.tileJobs * workers.length, (fn) => fn());
if (globalThis.document) {
  const pause = () => workers.forEach((w) => (document.hidden ? w.pause() : w.resume()));
  pause();
  document.addEventListener('visibilitychange', pause);
}
let turn = 0;
/** Aufgabe an einen Worker (über die Warteschlange, abwechselnd); null, wenn es keinen gibt oder er ausfällt (dann
 *  rechnet der Hauptthread) */
const offload = (msg, transfer, opts) => workQueue.run(() =>
  workers[turn++ % workers.length].ask(msg, transfer, TIMEOUT_MS.tileWork)?.catch(() => null) ?? Promise.resolve(null), opts);

/** Bereits angefragte Kachel (ohne neue Anfrage) oder null */
const peekDbzTile = (key) => cache.peek(key) || made.peek(key) || null;
/** Bereits geladene, dekodierte Kachel (synchron) oder null */
export const peekTileVals = (key) => peekDbzTile(key)?.value || null;

/**
 * Kachel mit Rand aus den Nachbarkacheln (für die Glättung). Nachbarn werden nur genommen, wenn sie
 * ohnehin geladen werden (sichtbar); sonst wird der Rand der Kachel fortgesetzt.
 * urgent (die Karte zeigt sie jetzt): Nachbarn, die noch laden, vorziehen und höchstens PAINT_MS.neighbors abwarten
 * (sie können hinter dem Vorladen stehen); complete: false, wenn einer dabei fehlte (dann das Bild nicht merken).
 */
async function paddedTile(tiles, z, x, y, vals, urgent = false, alive = null) {
  const P = SMOOTH_PAD, S = TILE + 2 * P, n = 2 ** z;
  let complete = true;
  const nb = await Promise.all([-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => {
    if (!dx && !dy) return vals;
    const ty = y + dy, tx = (((x + dx) % n) + n) % n;
    if (ty < 0 || ty >= n) return null;
    const p = peekDbzTile(tiles.key(z, tx, ty));
    if ((p && 'value' in p) || !urgent) return p;
    // Nachbarn nur abwarten, wenn die Karte sie ohnehin zeigt (tiles.shows); außerhalb nicht eigens abrufen (das kostete
    // Abrufe für einen Rand von wenigen Pixeln am Kartenrand)
    if (!p && !tiles.shows?.(z, tx, ty)) return null;
    tiles.load(z, tx, ty, true, alive);
    return Promise.race([peekDbzTile(tiles.key(z, tx, ty)), new Promise((res) => setTimeout(() => { complete = false; res(null); }, PAINT_MS.neighbors))]);
  })));
  const out = new Uint8Array(S * S);
  for (let py = 0; py < S; py++) {
    const gy = py - P, ty = gy < 0 ? 0 : gy >= TILE ? 2 : 1, ly = gy - (ty - 1) * TILE;
    for (let px = 0; px < S; px++) {
      const gx = px - P, tx = gx < 0 ? 0 : gx >= TILE ? 2 : 1, lx = gx - (tx - 1) * TILE;
      const t = nb[ty * 3 + tx];
      out[py * S + px] = t ? t[ly * TILE + lx] : vals[Math.min(TILE - 1, Math.max(0, gy)) * TILE + Math.min(TILE - 1, Math.max(0, gx))];
    }
  }
  return { big: out, complete };
}

// Gemalte Kacheln (ImageBitmap) je Schlüssel: Kehrt der Film zu einem Bild zurück (jede Runde), wird nicht neu gemalt;
// das Vorladen malt sie schon vorab (prepaintTile). Auf schwächeren Geräten halb so viele. Ist der Speicher voll,
// weicht nur eine Kachel, die seit PAINT_MS.keep nicht gezeigt wurde – sonst bleibt die neue ungemerkt: der Film
// läuft im Kreis, mit „zuletzt benutzt“ allein verdrängte jedes Bild genau das, das als Nächstes wieder dran ist.
const MAX_PAINTED = smallDevice(NOWCAST.tiles.smallDevice) ? STORE.painted / 2 : STORE.painted;
const painted = new Map(); // Schlüssel -> { bmp, at }, zuletzt benutzt am Ende
/** Gemalte Kachel merken; false, wenn kein Platz ist */
function keepPainted(key, bmp) {
  const now = Date.now();
  const had = painted.get(key);
  if (had) { had.bmp.close?.(); painted.delete(key); }
  if (painted.size >= MAX_PAINTED) {
    const [k, old] = painted.entries().next().value;
    if (now - old.at < PAINT_MS.keep) { bmp.close?.(); return false; }
    painted.delete(k);
    old.bmp.close?.();
  }
  painted.set(key, { bmp, at: now });
  return true;
}
function takePainted(key) {
  const e = painted.get(key);
  if (!e) return null;
  painted.delete(key);
  e.at = Date.now();
  painted.set(key, e);
  return e.bmp;
}

/**
 * Kodierte Kachel einfärben (geglättet, Rand aus Nachbarkacheln, paddedTile); urgent: für die sichtbare Karte;
 * wait: fehlende Nachbarn abwarten (paddedTile, wie urgent).
 * @returns { img: ImageBitmap (vom Worker) oder ImageData (Hauptthread), complete }
 */
async function paintTile(tiles, z, x, y, vals, urgent = false, alive = null, wait = urgent) {
  const S = TILE + 2 * SMOOTH_PAD, crop = { x: SMOOTH_PAD, y: SMOOTH_PAD, w: TILE, h: TILE };
  const { big, complete } = await paddedTile(tiles, z, x, y, vals, wait, alive);
  const r = await offload({ type: 'paint', vals: big, S, crop }, [], { urgent });
  const img = r?.bmp || await cpuRun(() => new ImageData(paintSmooth(big, S, S, crop), TILE, TILE), { urgent });
  return { img, complete };
}
const isBitmap = (img) => typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap;
const toBitmap = (img) => (isBitmap(img) ? img : createImageBitmap(img));

/**
 * Kachel vorab malen und merken (Vorladen: das Zeigen kopiert dann nur noch das fertige Bild).
 * tiles wie bei radarGridLayer; die Kachel (und am besten ihre Nachbarn) sollte schon geladen sein.
 * @returns false, wenn kein Platz mehr ist (weiteres Vormalen lohnt dann nicht)
 */
export async function prepaintTile(tiles, z, x, y) {
  const key = tiles.key(z, x, y);
  if (painted.has(key) || typeof createImageBitmap !== 'function') return true;
  const vals = await tiles.load(z, x, y);
  if (!vals || painted.has(key)) return true;
  return keepPainted(key, await toBitmap((await paintTile(tiles, z, x, y, vals)).img));
}

/**
 * Leaflet-Ebene, die Radarkacheln selbst einfärbt (geglättet, mit Rand aus Nachbarkacheln).
 * @param L        Leaflet
 * @param tiles    { key(z, x, y), load(z, x, y, urgent, alive), coarse?(z, x, y) } – Schlüssel im Zwischenspeicher und
 *                 kodierte Kachel (js/radar-source.js; urgent: die Karte zeigt sie jetzt); coarse: grobe Fassung
 *                 (synchron, coarseKey) oder null – steht nach RADAR_COARSE.waitMs da, bis die feine geladen ist
 */
export function radarGridLayer(L, tiles, opts) {
  // grobe Fassungen der Nachbarn für den Rand (nur, was schon da ist)
  const coarse = tiles.coarse && { key: (z, x, y) => { tiles.coarse(z, x, y); return coarseKey(tiles.key(z, x, y)); } };
  const Layer = L.GridLayer.extend({
    createTile(c, done) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = TILE;
      const key = tiles.key(c.z, c.x, c.y), bmp = takePainted(key);
      if (bmp) {
        // schon gemalt: nur kopieren (done erst nach dem Anlegen, sonst kennt Leaflet die Kachel noch nicht)
        tile.getContext('2d').drawImage(bmp, 0, 0);
        Promise.resolve().then(() => done(null, tile));
        return tile;
      }
      // gebraucht, solange die Kachel auf der Karte liegt (Leaflet hängt sie gleich nach createTile ein; nimmt sie beim
      // Zoomen oder Verschieben wieder heraus, verfällt ein noch wartender Abruf)
      let added = false, ready = false; // ready: Leaflet weiß schon, dass die Kachel steht (done)
      queueMicrotask(() => { added = true; });
      const alive = () => !added || tile.isConnected;
      // eine verworfene Kachel (Karte verschoben oder gezoomt) ist kein Fehler: Leaflet meldete sonst „tileerror“
      const finish = (err) => { if (!ready) { ready = true; done(alive() ? err : null, tile); } };
      const draw = (img) => {
        const g = tile.getContext('2d');
        if (isBitmap(img)) { g.clearRect(0, 0, TILE, TILE); g.drawImage(img, 0, 0); } else g.putImageData(img, 0, 0);
      };
      const shown = { ...tiles, shows: (z, x, y) => z === c.z && !!this._tiles?.[`${x}:${y}:${z}`] };
      const fine = tiles.load(c.z, c.x, c.y, true, alive);
      let fineDone = false;
      // braucht die feine Kachel länger, solange die grobe zeigen (der Film läuft damit schon weiter); kommt die Kachel
      // eine Stufe tiefer erst noch, alle RADAR_COARSE.retryMs nachsehen
      const tryCoarse = async () => {
        if (fineDone || !alive()) return;
        const vals = tiles.coarse(c.z, c.x, c.y);
        if (!vals) { setTimeout(() => tryCoarse().catch(() => {}), RADAR_COARSE.retryMs); return; }
        const { img } = await paintTile(coarse, c.z, c.x, c.y, vals, true, null, false);
        if (!fineDone) { draw(img); finish(null); }
        if (isBitmap(img)) img.close();
      };
      if (coarse && !peekTileVals(key)) setTimeout(() => tryCoarse().catch(() => {}), RADAR_COARSE.waitMs);
      fine.then(async (vals) => {
        if (!vals) { fineDone = true; return finish(new Error('Radarkachel nicht ladbar')); } // eine schon gezeigte grobe bleibt
        const { img, complete } = await paintTile(shown, c.z, c.x, c.y, vals, true, alive);
        fineDone = true;
        draw(img);
        if (ready) this.fire('tileload', { tile, coords: c }); // ersetzt die grobe (Schnee-Maske neu)
        finish(null);
        if (!complete) { if (isBitmap(img)) img.close(); } // Rand unvollständig: beim nächsten Mal neu malen
        else if (typeof createImageBitmap === 'function') Promise.resolve(toBitmap(img)).then((b) => keepPainted(key, b), () => {});
      }).catch((e) => { fineDone = true; finish(e); }); // sonst gälte die Kachel für Leaflet ewig als „lädt“
      return tile;
    },
  });
  return new Layer(opts);
}
