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
// Farbtabelle: https://www.rainviewer.com/api/color-schemes.html (Spalte Universal Blue, Regen und Schnee).
// Zusätzlich liefert RainViewer zwei dort nicht beschriebene Schnee-Paletten (rosa und flieder,
// ausgemessen an Kachelpaaren mit und ohne Schnee-Option); sie werden ebenfalls als Schnee gelesen.
//
// Kodierung im Speicher: Uint8Array je Kachel (256×256), Bit 0–6 = round(dBZ·1,5), Bit 7 = Schnee,
// 0 = kein Niederschlag.

export const TILE = 256;
const DBZ_MIN = 3;
export const SNOW = 128;
export const enc = (dbz, snow = false) => (dbz < DBZ_MIN ? 0 : Math.min(127, Math.round(dbz * 1.5)) | (snow ? SNOW : 0));
export const dec = (v) => (v & 127) / 1.5;
export const isSnow = (v) => v >= SNOW;

// ---------------- RainViewer "Universal Blue" (offizielle Tabelle) ----------------
// Regen, halbtransparent (Beige): Deckkraft je dBZ von −10 bis 14
const RAIN_ALPHA = [20,  25,  30,  36,  41,  46,  52,  57,  62,  68,  73,  78,  84,  89,  94,  100,  110,  120,  130,  140,  150,  160,  170,  180,  190];
// Regen, deckend: 15 … 65 dBZ (ab 65 Weiß)
const RAIN_RGB = [[136, 221, 238], [108, 209, 235], [81, 197, 232], [54, 186, 229], [27, 174, 226], [0, 163, 224], [0, 154, 213], [0, 145, 202], [0, 136, 191], [0, 127, 180], [0, 119, 170], [0, 112, 163], [0, 105, 156], [0, 98, 149], [0, 91, 142], [0, 85, 136], [0, 81, 128], [0, 78, 120], [0, 74, 112], [0, 71, 104], [255, 238, 0], [255, 224, 0], [255, 210, 0], [255, 197, 0], [255, 183, 0], [255, 170, 0], [255, 159, 0], [255, 149, 0], [255, 139, 0], [255, 129, 0], [255, 68, 0], [242, 54, 0], [230, 40, 0], [217, 27, 0], [205, 13, 0], [193, 0, 0], [168, 0, 0], [143, 0, 0], [118, 0, 0], [93, 0, 0], [255, 170, 255], [255, 159, 255], [255, 149, 255], [255, 139, 255], [255, 129, 255], [255, 119, 255], [255, 108, 255], [255, 98, 255], [255, 88, 255], [255, 78, 255], [255, 255, 255]];
// Schnee, deckend (cyan -> blau): Grünanteil je dBZ von 10 bis 75; halbtransparent: Deckkraft = (dBZ + 10)·12,75
const SNOW_G = [255,  248,  242,  235,  229,  223,  216,  210,  203,  197,  191,  184,  178,  171,  165,  159,  155,  152,  149,  146,  143,  139,  136,  133,  130,  127,  123,  120,  117,  114,  111,  107,  104,  101,  98,  95,  91,  88,  85,  82,  79,  75,  72,  69,  66,  63,  59,  56,  53,  50,  47,  43,  40,  37,  34,  31,  27,  24,  21,  18,  15,  12,  9,  6,  2,  0];
// Zwei weitere, nicht dokumentierte Schnee-Paletten (ausgemessen an Kachelpaaren mit/ohne Schnee):
// rosa (Grünanteil -> dBZ) und flieder (Rotanteil -> dBZ)
const SNOW_PINK = [[79, 38], [126, 25], [163, 15], [182, 10]];
const SNOW_LILAC = [[183, 25], [190, 20], [197, 15], [204, 10]];

const interp = (tab, x) => {
  if (x <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    if (x <= tab[i][0]) { const [x0, y0] = tab[i - 1], [x1, y1] = tab[i]; return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0); }
  }
  return tab[tab.length - 1][1];
};
const RAIN_ALPHA_TAB = RAIN_ALPHA.map((a, i) => [a, i - 10]);
const nearest = (list, f) => { let best = Infinity, k = 0; list.forEach((c, i) => { const e = f(c); if (e < best) { best = e; k = i; } }); return k; };

/** dBZ einer Regenfarbe (Universal Blue, r,g,b,a) */
export function ubToDbz(r, g, b, a) {
  if (a < 8) return -99;
  if (a < 255) return interp(RAIN_ALPHA_TAB, a);
  return 15 + nearest(RAIN_RGB, (c) => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2);
}

/** dBZ einer Schneefarbe oder null (keine Schneefarbe) */
function snowToDbz(r, g, b, a) {
  if (a < 8) return null;
  // halbtransparent: Schnee-Töne sind bläulich/rosa mit b ≥ 200, Regen-Beige hat b ≤ 151
  if (a < 255) return b >= 200 ? a / 12.75 - 10 : null;
  if (b >= 240 && r < 220 && g < r) return r >= 183 ? interp(SNOW_LILAC, r) : 25 + ((183 - r) * 5) / 7;
  if (b === 255 && r < 220) return 10 + nearest(SNOW_G, (x) => Math.abs(x - g));
  if (r === 255 && b > g && b > 0 && b < 255) return interp(SNOW_PINK, g);
  return null;
}

/**
 * Kennt decodeRGBA diese Farbe? Für den Wartungs-Check: Ändert RainViewer die Palette, sind
 * plötzlich viele Pixel unbekannt – die App würde Stärken dann falsch zuordnen.
 */
export function knownColor(r, g, b, a) {
  if (a < 8 || snowToDbz(r, g, b, a) !== null) return true;
  // halbtransparenter Regen: Beige-/Graustufen (r ≥ g ≥ b), Deckkraft im Bereich der Tabelle
  if (a < 255) return a >= RAIN_ALPHA[0] - 8 && a <= RAIN_ALPHA.at(-1) + 8 && r >= g && g >= b && r - b <= 80;
  const c = RAIN_RGB[nearest(RAIN_RGB, (c) => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2)];
  return (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2 <= 300;
}

/** Anteil unbekannter Farben unter den farbigen Pixeln eines RGBA-Bildes: { colored, unknown } */
export function paletteCheck(rgba) {
  const seen = new Map();
  let colored = 0, unknown = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 8) continue;
    colored++;
    const key = ((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]) >>> 0;
    let ok = seen.get(key);
    if (ok === undefined) seen.set(key, ok = knownColor(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]));
    if (!ok) unknown++;
  }
  return { colored, unknown };
}

const decodeCache = new Map();
/** RGBA-Bild (Universal Blue, ggf. mit Schnee) -> kodierte dBZ-Werte */
export function decodeRGBA(rgba, out = new Uint8Array(rgba.length >> 2)) {
  for (let i = 0, o = 0; o < out.length; i += 4, o++) {
    const a = rgba[i + 3];
    if (a < 8) { out[o] = 0; continue; }
    const key = ((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | a) >>> 0;
    let v = decodeCache.get(key);
    if (v === undefined) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const sd = snowToDbz(r, g, b, a);
      v = sd !== null ? enc(sd, true) : enc(ubToDbz(r, g, b, a));
      if (decodeCache.size < 20000) decodeCache.set(key, v);
    }
    out[o] = v;
  }
  return out;
}

// ---------------- eigene Farbskala (dBZ -> RGBA) ----------------
// Leicht: helles, gut sichtbares Blau · mäßig: Blautöne · stark: Gelb–Rot · extrem: Pink
const STOPS = [
  [DBZ_MIN, [120, 190, 245, 0.6]], [7, [110, 190, 245, 0.8]], [14, [120, 205, 245, 0.95]],
  [15, [136, 221, 238, 1]], [19, [27, 174, 226, 1]], [25, [0, 119, 170, 1]], [31, [0, 81, 128, 1]], [34, [0, 71, 104, 1]],
  [35, [255, 238, 0, 1]], [40, [255, 170, 0, 1]], [45, [255, 68, 0, 1]], [50, [193, 0, 0, 1]], [54, [110, 0, 0, 1]],
  [55, [255, 170, 255, 1]], [60, [255, 119, 255, 1]], [67, [255, 230, 255, 1]],
];
// Schnee: eigene Violett-Skala, deutlich von Regen-Blau und dem rosa „extrem“ abgesetzt
const SNOW_STOPS = [
  [DBZ_MIN, [200, 175, 255, 0.65]], [9, [190, 160, 255, 0.85]], [15, [170, 135, 250, 1]], [21, [140, 95, 235, 1]],
  [27, [110, 60, 210, 1]], [35, [80, 30, 170, 1]], [67, [60, 15, 130, 1]],
];
/** dBZ -> [r,g,b,a(0..1)] oder null; snow = Schneefarben */
export function dbzColor(dbz, snow = false) {
  if (!(dbz >= DBZ_MIN)) return null;
  const st = snow ? SNOW_STOPS : STOPS;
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
const R_DBZ = 1, R_SNOW = 6;
const SMOOTH_PAD = 2 * R_SNOW + 2; // Rand, den die Glättung von Nachbarkacheln braucht
const FILL = DBZ_MIN - 4, FADE = 3;          // „kein Niederschlag“ für die Glättung, weicher Rand (dBZ)
const QN = (75 - DBZ_MIN) * 4 + 1;           // Farbtabellen in 0,25-dBZ-Schritten
const RC = new Float32Array(QN * 4), SC = new Float32Array(QN * 4);
for (let q = 0; q < QN; q++) {
  const z = DBZ_MIN + q / 4;
  RC.set(dbzColor(z, false), q * 4); SC.set(dbzColor(z, true), q * 4);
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
export function paintSmooth(vals, W, H, crop = { x: 0, y: 0, w: W, h: H }, out = new Uint8ClampedArray(crop.w * crop.h * 4)) {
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
    for (let i = 0; i < N; i++) sf[i] = w[i] > 1e-3 ? sf[i] / w[i] : 0;
  }
  for (let y = 0; y < crop.h; y++) {
    for (let x = 0; x < crop.w; x++) {
      const i = (y + crop.y) * W + x + crop.x, z = d[i];
      const fade = (z - (DBZ_MIN - FADE)) / FADE;
      if (fade <= 0) continue;
      const q = Math.min(QN - 1, Math.max(0, Math.round((z - DBZ_MIN) * 4))) * 4, o = (y * crop.w + x) * 4;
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
  const c = dbzColor(z, snow); return `rgba(${c.slice(0, 3).map(Math.round).join(',')},${Math.max(0.7, c[3])}) ${Math.round((i / (a.length - 1)) * 100)}%`;
}).join(', ')})`;
export const SCALE_CSS = gradient([6, 11, 16, 20, 26, 32, 37, 42, 48, 56], false);
export const SNOW_SCALE_CSS = gradient([5, 11, 17, 23, 29, 35], true);

/** Regenrate (mm/h) -> dBZ nach Marshall-Palmer (Z = 200·R^1.6) */
export const rateToDbz = (r) => (r <= 0 ? -99 : 10 * Math.log10(200 * Math.pow(r, 1.6)));

// ---------------- Laden (Browser) ----------------

const cache = new Map(); // url -> Promise<Uint8Array|null>
const MAX_TILES = 500;   // ~32 MB
let cv = null, ctx = null;

/** Kachelbild laden und seine Pixel lesen (RGBA, TILE×TILE); Fehler werden geworfen */
export async function tilePixels(url) {
  const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const bmp = await createImageBitmap(await r.blob());
  if (!cv) {
    cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(TILE, TILE) : Object.assign(document.createElement('canvas'), { width: TILE, height: TILE });
    ctx = cv.getContext('2d', { willReadFrequently: true });
  }
  ctx.clearRect(0, 0, TILE, TILE);
  ctx.drawImage(bmp, 0, 0, TILE, TILE);
  bmp.close?.();
  return ctx.getImageData(0, 0, TILE, TILE).data;
}

/** Kachel laden und dekodieren; gemeinsam genutzt von Karte und Hochrechnung (jede Kachel nur einmal laden) */
export function loadDbzTile(url) {
  let p = cache.get(url);
  if (p) { cache.delete(url); cache.set(url, p); return p; } // LRU
  p = tilePixels(url)
    .then(decodeRGBA)
    .catch(() => { cache.delete(url); return null; });
  p.then((v) => { p.value = v; });
  cache.set(url, p);
  if (cache.size > MAX_TILES) cache.delete(cache.keys().next().value);
  return p;
}

/** Bereits angefragte Kachel (ohne neue Anfrage) oder null */
const peekDbzTile = (url) => cache.get(url) || null;
/** Bereits geladene, dekodierte Kachel (synchron) oder null */
export const peekTileVals = (url) => cache.get(url)?.value || null;

/**
 * Kachel mit Rand aus den Nachbarkacheln (für die Glättung). Nachbarn werden nur genommen, wenn sie
 * ohnehin geladen werden (sichtbar); sonst wird der Rand der Kachel fortgesetzt.
 */
async function paddedTile(urlFor, z, x, y, vals) {
  const P = SMOOTH_PAD, S = TILE + 2 * P, n = 2 ** z;
  const nb = await Promise.all([-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => {
    if (!dx && !dy) return vals;
    const ty = y + dy;
    if (ty < 0 || ty >= n) return null;
    return peekDbzTile(urlFor(z, (((x + dx) % n) + n) % n, ty));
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
 * @param urlFor   (z, x, y) => URL
 */
export function radarGridLayer(L, urlFor, opts) {
  const Layer = L.GridLayer.extend({
    createTile(c, done) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = TILE;
      loadDbzTile(urlFor(c.z, c.x, c.y)).then(async (vals) => {
        if (!vals) return done(new Error('Radarkachel nicht ladbar'), tile);
        const S = TILE + 2 * SMOOTH_PAD;
        const big = await paddedTile(urlFor, c.z, c.x, c.y, vals);
        const img = new ImageData(paintSmooth(big, S, S, { x: SMOOTH_PAD, y: SMOOTH_PAD, w: TILE, h: TILE }), TILE, TILE);
        tile.getContext('2d').putImageData(img, 0, 0);
        done(null, tile);
      }).catch((e) => done(e, tile)); // sonst gälte die Kachel für Leaflet ewig als „lädt“
      return tile;
    },
  });
  return new Layer(opts);
}
