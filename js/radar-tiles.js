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
import { RADAR_RAIN, RADAR_SNOW, RADAR_LEGEND } from './config/palette.js';
import { DBZ_CODE, RADAR_PAINT, STORE, NOWCAST } from './config/tuning.js';
import { lru, smallDevice } from './util.js';
import { TILE_PX, TILE_RATE, HTTP_TOO_MANY } from './config/sources.js';
import { TIMEOUT_MS } from './config/timing.js';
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
const { blurDbz: R_DBZ, blurSnow: R_SNOW, fade: FADE, maxDbz, lutStep, minWeight } = RADAR_PAINT;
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
 * Kodierte dBZ-Werte -> RGBA, geglättet (weiche Ränder, fließender Übergang Regen/Schnee).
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
      const f = sf ? sf[i] : 0;
      out[o] = RC[q] + (SC[q] - RC[q]) * f;
      out[o + 1] = RC[q + 1] + (SC[q + 1] - RC[q + 1]) * f;
      out[o + 2] = RC[q + 2] + (SC[q + 2] - RC[q + 2]) * f;
      out[o + 3] = 255 * (RC[q + 3] + (SC[q + 3] - RC[q + 3]) * f) * Math.min(1, fade);
    }
  }
  return out;
}

/** Legenden (CSS-Verläufe) passend zu den Farbskalen */
const gradient = (zs, snow) => `linear-gradient(90deg, ${zs.map((z, i, a) => {
  const c = dbzColor(z, snow); return `rgba(${c.slice(0, 3).map(Math.round).join(',')},${Math.max(RADAR_LEGEND.minAlpha, c[3])}) ${Math.round((i / (a.length - 1)) * 100)}%`;
}).join(', ')})`;
export const SCALE_CSS = gradient(RADAR_LEGEND.rain, false);
export const SNOW_SCALE_CSS = gradient(RADAR_LEGEND.snow, true);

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

// Abrufgrenze je Kachel-Server (TILE_RATE): höchstens perMin Abrufe in jeder gleitenden Minute,
// nach HTTP 429 eine Pause. Wartende Abrufe reihen sich ein; die Zeitgrenze (TIMEOUT_MS.tile) läuft erst ab dem Abruf.
const sent = new Map();   // Server -> Zeitpunkte (ms) der Abrufe der letzten Minute
const paused = new Map(); // Server -> Pause bis (ms)
/** ms bis zum nächsten freien Abruf bei diesem Server (0 = sofort; dann ist der Abruf schon gezählt) */
export function tileWait(host, now = Date.now()) {
  const list = (sent.get(host) || []).filter((t) => now - t < MIN_MS);
  sent.set(host, list);
  const wait = Math.max((paused.get(host) || 0) - now, list.length >= TILE_RATE.perMin ? list[0] + MIN_MS - now : 0);
  if (wait <= 0) list.push(now);
  return Math.max(0, wait);
}
/** Server nach HTTP 429 eine Weile schonen */
export function tilePause(host, now = Date.now()) { paused.set(host, now + TILE_RATE.pauseS * 1000); }
async function tileSlot(host) {
  for (let w = tileWait(host); w > 0; w = tileWait(host)) await new Promise((r) => setTimeout(r, w));
}

/** Kachelbild laden und seine Pixel lesen (RGBA, size×size); Fehler werden geworfen */
export async function tilePixels(url, size = TILE) {
  const host = new URL(url).host;
  await tileSlot(host);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS.tile);
  let blob;
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit', signal: ctrl.signal });
    if (r.status === HTTP_TOO_MANY) tilePause(host);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    blob = await r.blob();
  } finally {
    clearTimeout(timer);
  }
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

/**
 * Kachel laden und dekodieren; gemeinsam genutzt von Karte und Hochrechnung (jede Kachel nur einmal laden).
 * decode: Pixel -> kodierte dBZ (RadarSource.decode, js/radar-source.js)
 */
export function loadDbzTile(url, decode = decodeRGBA) {
  return remember(cache, url, () => tilePixels(url).then((px) => decode(px)));
}

/** Viertel q (0 links oben, 1 rechts oben, 2 links unten, 3 rechts unten) einer kodierten Kachel mit 2×TILE Pixeln */
export function quarter(big, q) {
  const S = 2 * TILE, x0 = (q & 1) * TILE, y0 = (q >> 1) * TILE, out = new Uint8Array(TILE * TILE);
  for (let r = 0; r < TILE; r++) out.set(big.subarray((y0 + r) * S + x0, (y0 + r) * S + x0 + TILE), r * TILE);
  return out;
}

const quads = new Map(); // große Kachel, deren Abruf läuft -> Promise<kodierte Pixel|null>
/**
 * Eine Kachel aus einer großen (2×TILE Pixel, eine Zoomstufe tiefer, gleich fein): ein Abruf liefert vier Kacheln.
 * Alle vier werden unter ihren Schlüsseln keys (Reihenfolge wie quarter) gemerkt; geliefert wird keys[q].
 */
export function loadQuarter(bigUrl, keys, q, decode = decodeRGBA) {
  return remember(cache, keys[q], () => {
    let p = quads.get(bigUrl);
    if (!p) {
      p = tilePixels(bigUrl, 2 * TILE).then((px) => {
        const big = decode(px);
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

/** Bereits angefragte Kachel (ohne neue Anfrage) oder null */
const peekDbzTile = (key) => cache.peek(key) || made.peek(key) || null;
/** Bereits geladene, dekodierte Kachel (synchron) oder null */
export const peekTileVals = (key) => peekDbzTile(key)?.value || null;

/**
 * Kachel mit Rand aus den Nachbarkacheln (für die Glättung). Nachbarn werden nur genommen, wenn sie
 * ohnehin geladen werden (sichtbar); sonst wird der Rand der Kachel fortgesetzt.
 */
async function paddedTile(keyFor, z, x, y, vals) {
  const P = SMOOTH_PAD, S = TILE + 2 * P, n = 2 ** z;
  const nb = await Promise.all([-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => {
    if (!dx && !dy) return vals;
    const ty = y + dy;
    if (ty < 0 || ty >= n) return null;
    return peekDbzTile(keyFor(z, (((x + dx) % n) + n) % n, ty));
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
  return out;
}

/**
 * Leaflet-Ebene, die Radarkacheln selbst einfärbt (geglättet, mit Rand aus Nachbarkacheln).
 * @param L        Leaflet
 * @param tiles    { key(z, x, y), load(z, x, y) } – Schlüssel im Zwischenspeicher und kodierte Kachel (js/radar-source.js)
 */
export function radarGridLayer(L, tiles, opts) {
  const Layer = L.GridLayer.extend({
    createTile(c, done) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = TILE;
      tiles.load(c.z, c.x, c.y).then(async (vals) => {
        if (!vals) return done(new Error('Radarkachel nicht ladbar'), tile);
        const S = TILE + 2 * SMOOTH_PAD;
        const big = await paddedTile(tiles.key, c.z, c.x, c.y, vals);
        const img = new ImageData(paintSmooth(big, S, S, { x: SMOOTH_PAD, y: SMOOTH_PAD, w: TILE, h: TILE }), TILE, TILE);
        tile.getContext('2d').putImageData(img, 0, 0);
        done(null, tile);
      }).catch((e) => done(e, tile)); // sonst gälte die Kachel für Leaflet ewig als „lädt“
      return tile;
    },
  });
  return new Layer(opts);
}
