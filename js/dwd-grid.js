// DWD-Radarkomposit (RV) auf seinem eigenen Raster (DWD_GRID: 1100 × 1200 Zellen à 1 km, polar-stereographisch)
// und das Mischen mit RainViewer. Reine Rechnungen, ohne Browser testbar (tests/dwd.test.mjs), auch im Worker nutzbar.
//
//  - toGrid: Breite/Länge -> Spalte/Zeile (Zellmitte bei ganzen Zahlen), Formel nach Snyder (Ellipsoid).
//  - Abdeckung (js/dwd-coverage.js) mit Abstand zum Rand in km: am Rand wird über DWD_RADAR.bandKm gemischt.
//  - mixRegion: ein Rechteck der Web-Mercator-Karte (eine Kachel oder der Ausschnitt der Hochrechnung) aus den
//    DWD-Werten. Gemessen: im DWD-Gebiet DWD, außerhalb RainViewer, am Rand dazwischen – gemischt wird die
//    Regenstärke (mm/h), nicht die Farbe, so verschmelzen beide zu einem Regengebiet. Schnee kennt der DWD nicht:
//    Regen oder Schnee kommt ortsfest aus RainViewer (wie in der Hochrechnung, js/nowcast.js: snowGrid).
//    Vorhersage: nur die DWD-Werte und ihr Gewicht; das Einmischen in die eigene Hochrechnung macht js/nowcast.js.
import { DWD_GRID as G, DWD_RADAR as D, TILE_PX } from './config/sources.js';
import { px2lat, px2lon, smoothstep } from './math.js';
import { enc, rateToDbz, rateOf, SNOW } from './radar-tiles.js';
import { snowGrid } from './nowcast.js';
import { snowMostly } from './wx.js';
import { NOWCAST } from './config/tuning.js';

// ---------------- Projektion ----------------

const RAD = Math.PI / 180;
const E = Math.sqrt(1 - (G.b * G.b) / (G.a * G.a));
const tsf = (phi) => Math.tan(Math.PI / 4 - phi / 2) / ((1 - E * Math.sin(phi)) / (1 + E * Math.sin(phi))) ** (E / 2);
const PC = G.latTs * RAD;
const K = (G.a * Math.cos(PC)) / Math.sqrt(1 - E * E * Math.sin(PC) ** 2) / tsf(PC);

/** Breite/Länge -> [Spalte, Zeile] im DWD-Raster (Gleitkomma, Zellmitte bei ganzen Zahlen; außerhalb < 0 bzw. ≥ w/h) */
export function toGrid(lat, lon) {
  const rho = K * tsf(lat * RAD), dl = (lon - G.lon0) * RAD;
  return [(rho * Math.sin(dl) + G.x0) / G.cell, (rho * Math.cos(dl) - G.y0) / G.cell];
}

const STEPS = 8; // gridBox: Ränder so oft abtasten (die Projektion biegt Breitenkreise)
const BASE36 = 36; // Zahlen der Abdeckungskarte (js/dwd-coverage.js)

/** Ausschnitt { top, left, bottom, right } (Zellen, Ränder eingeschlossen), der das Gebiet s/w/n/e überdeckt, auf das Raster begrenzt; null, wenn außerhalb */
export function gridBox({ s, w, n, e }, pad = 0) {
  let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity;
  for (let k = 0; k <= STEPS; k++) {
    const f = k / STEPS;
    for (const [lat, lon] of [[s, w + f * (e - w)], [n, w + f * (e - w)], [s + f * (n - s), w], [s + f * (n - s), e]]) {
      const [c, r] = toGrid(lat, lon);
      c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    }
  }
  const pc = (c1 - c0) * pad, pr = (r1 - r0) * pad;
  const box = { top: Math.max(0, Math.floor(r0 - pr) - 1), left: Math.max(0, Math.floor(c0 - pc) - 1), bottom: Math.min(G.h - 1, Math.ceil(r1 + pr) + 1), right: Math.min(G.w - 1, Math.ceil(c1 + pc) + 1) };
  return box.top > box.bottom || box.left > box.right ? null : box;
}
export const boxCells = (b) => (b.bottom - b.top + 1) * (b.right - b.left + 1);
/** Gepacktes Bild (Base64, zlib, 2-Byte-Ganzzahlen) entpacken; null, wenn es nicht zum Ausschnitt passt */
export async function unpack(b64, box) {
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const buf = await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  return buf.byteLength === boxCells(box) * 2 ? { box, vals: new Uint16Array(buf) } : null;
}
export const boxContains = (a, b) => a.top <= b.top && a.left <= b.left && a.bottom >= b.bottom && a.right >= b.right;

// ---------------- Abdeckung ----------------

/**
 * Abdeckung aus der Lauflängen-Kodierung (js/dwd-coverage.js) -> Abstand zum Rand je Zelle in km (0 = kein DWD),
 * höchstens bandKm + 1 (weiter innen zählt nur „ganz DWD“). Abstand nach Chamfer 3-4 (≈ euklidisch, Fehler < 8 %).
 */
export function coverageDist(rle, band = D.bandKm) {
  const W = G.w, H = G.h, cap = band + 1;
  const STRAIGHT = 3, DIAG = 4, BIG = cap * STRAIGHT;
  const d = new Uint16Array(W * H);
  rle.split(';').forEach((row, y) => {
    if (!row || y >= H) return;
    for (const run of row.split(',')) {
      const [a, l] = run.split('+').map((v) => parseInt(v, BASE36));
      if (Number.isFinite(a) && Number.isFinite(l)) d.fill(BIG, y * W + Math.max(0, a), y * W + Math.min(W, a + l));
    }
  });
  const pass = (y, x, dy, dx) => {
    const i = y * W + x;
    if (!d[i]) return;
    let m = d[i];
    const at = (yy, xx, c) => { if (yy >= 0 && yy < H && xx >= 0 && xx < W) m = Math.min(m, d[yy * W + xx] + c); else m = Math.min(m, c); };
    at(y, x - dx, STRAIGHT); at(y - dy, x, STRAIGHT); at(y - dy, x - dx, DIAG); at(y - dy, x + dx, DIAG);
    d[i] = m;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) pass(y, x, 1, 1);
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) pass(y, x, -1, -1);
  const out = new Uint8Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = Math.min(cap, Math.round(d[i] / STRAIGHT));
  return out;
}

/** Gewicht des DWD (0…1) bei einem Abstand zum Rand in km: weicher Anlauf über bandKm */
export const weightAt = (km, band = D.bandKm) => (km <= 0 ? 0 : smoothstep(Math.min(1, km / band)));

/** Statt der Abstände zum Rand (dist), wenn feststeht, dass alles weit innen liegt: spart das Laden der Abdeckung */
export const INSIDE = 'innen';
/** Abstand zum Rand (km) an einer Rasterposition, bilinear; außerhalb 0 */
export function distAt(dist, c, r) {
  if (dist === INSIDE) return D.bandKm + 1;
  const c0 = Math.floor(c), r0 = Math.floor(r);
  if (c0 < 0 || r0 < 0 || c0 + 1 >= G.w || r0 + 1 >= G.h) return 0;
  const i = r0 * G.w + c0, ax = c - c0, ay = r - r0;
  return (dist[i] * (1 - ax) + dist[i + 1] * ax) * (1 - ay) + (dist[i + G.w] * (1 - ax) + dist[i + G.w + 1] * ax) * ay;
}

/** Misst der DWD irgendwo im Ausschnitt box? */
export function anyCovered(dist, box) {
  for (let r = box.top; r <= box.bottom; r++) {
    const row = r * G.w;
    for (let c = box.left; c <= box.right; c++) if (dist[row + c]) return true;
  }
  return false;
}

/** Liegt der Ort im DWD-Gebiet (mindestens minKm vom Rand)? */
export function inCoverage(dist, lat, lon, minKm = 1) {
  const [c, r] = toGrid(lat, lon);
  return distAt(dist, c, r) >= minKm;
}

// ---------------- Mischen ----------------

/** Exakt projizierte Stützpunkte eines Web-Mercator-Rechtecks im Abstand projStep (dazwischen wird bilinear gerechnet); die letzten
 *  liegen auch dann im vollen Abstand, wenn das Rechteck davor endet – geometry rechnet damit */
function lattice(z, px0, py0, W, H) {
  const S = D.projStep, nx = Math.ceil(W / S) + 1, ny = Math.ceil(H / S) + 1;
  const lc = new Float64Array(nx * ny), lr = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const [c, r] = toGrid(px2lat(py0 + j * S, z), px2lon(px0 + i * S, z));
    lc[j * nx + i] = c; lr[j * nx + i] = r;
  }
  return { lc, lr, nx, ny };
}

/**
 * Liegt das Rechteck ganz im DWD-Gebiet (überall volles Gewicht)? Dann braucht es von RainViewer nur Regen oder
 * Schnee, und der ändert sich langsam: ein Bild für alle Zeiten genügt (mixRegion mit stale).
 * Geprüft an den Stützpunkten (Abstand projStep): eine Lücke in der Abdeckung senkt den Abstand weit darum herum.
 */
export function fullyDwd(dist, z, px0, py0, W, H) {
  if (dist === INSIDE) return true;
  const { lc, lr } = lattice(z, px0, py0, W, H);
  for (let i = 0; i < lc.length; i++) if (weightAt(distAt(dist, lc[i], lr[i])) < 1) return false;
  return true;
}

/** c0 dieses Werts: Pixel liegt außerhalb des DWD-Rasters */
const OFF = -1;
const AX = 256; // Lage in der Rasterzelle in 1/AX
const W8 = 255;  // Gewicht des DWD in 1/W8
const geoCache = new Map(); // `${z}|${px0}|${py0}|${W}|${H}` -> Geometrie, zuletzt benutzt am Ende
let geoPx = 0;

/**
 * Zeitunabhängiger Teil von mixRegion, je Rechteck gemerkt (höchstens DWD_RADAR.geoPx Pixel zusammen): je Pixel die
 * Rasterzelle (c0/r0, links oben), die Lage darin (ax/ay in 1/AX) und das Gewicht des DWD (w in 1/W8). So rechnet jedes
 * weitere Bild derselben Kachel nur noch die Regenstärke (Projektion und Randabstand nur einmal). Die Hochrechnung
 * mischt Kachel für Kachel (js/dwd-radar.js: mixExt) und teilt sich so die Geometrie mit der Karte.
 */
function geometry(dist, z, px0, py0, W, H) {
  const key = `${z}|${px0}|${py0}|${W}|${H}`;
  let g = geoCache.get(key);
  if (g) geoCache.delete(key);
  if (!g || g.dist !== dist) {
    if (g) geoPx -= g.n;
    const { lc, lr, nx, ny } = lattice(z, px0, py0, W, H), S = D.projStep, n = W * H;
    g = { dist, n, c0: new Int16Array(n), r0: new Int16Array(n), ax: new Uint8Array(n), ay: new Uint8Array(n), w: new Uint8Array(n) };
    for (let k = 0; k < n; k++) {
      const x = k % W, y = (k / W) | 0;
      const fy = (y + 0.5) / S, j = Math.min(ny - 2, Math.floor(fy)), ty = fy - j;
      const fx = (x + 0.5) / S, i = Math.min(nx - 2, Math.floor(fx)), tx = fx - i, q0 = j * nx + i;
      const c = (lc[q0] * (1 - tx) + lc[q0 + 1] * tx) * (1 - ty) + (lc[q0 + nx] * (1 - tx) + lc[q0 + nx + 1] * tx) * ty;
      const r = (lr[q0] * (1 - tx) + lr[q0 + 1] * tx) * (1 - ty) + (lr[q0 + nx] * (1 - tx) + lr[q0 + nx + 1] * tx) * ty;
      g.w[k] = Math.round(weightAt(distAt(dist, c, r)) * W8);
      const ci = Math.floor(c), ri = Math.floor(r);
      if (ci < 0 || ri < 0 || ci >= G.w || ri >= G.h) { g.c0[k] = OFF; continue; }
      g.c0[k] = ci; g.r0[k] = ri;
      g.ax[k] = Math.min(AX - 1, Math.round((c - ci) * AX)); g.ay[k] = Math.min(AX - 1, Math.round((r - ri) * AX));
    }
    geoPx += n;
  }
  geoCache.set(key, g);
  for (const [k, old] of geoCache) {
    if (geoPx <= D.geoPx || old === g) break;
    geoCache.delete(k); geoPx -= old.n;
  }
  return g;
}

/** Regenstärke (mm/h) eines DWD-Bildes am Pixel k der Geometrie g, bilinear; null, wenn der Ausschnitt dort nicht reicht */
function rateOfPixel(frame, g, k) {
  const { box, vals } = frame, c0 = g.c0[k], r0 = g.r0[k];
  if (c0 === OFF || c0 < box.left || r0 < box.top || c0 + 1 > box.right || r0 + 1 > box.bottom) return null;
  const bw = box.right - box.left + 1, i = (r0 - box.top) * bw + (c0 - box.left), ax = g.ax[k] / AX, ay = g.ay[k] / AX;
  return ((vals[i] * (1 - ax) + vals[i + 1] * ax) * (1 - ay) + (vals[i + bw] * (1 - ax) + vals[i + bw + 1] * ax) * ay) * D.unit;
}

/**
 * Rechteck der Web-Mercator-Karte (Zoom z, Weltpixel px0/py0, W × H) aus DWD-Werten.
 * @param o.frame  { box, vals: Uint16Array } DWD-Bild (0,01 mm/5 min) oder null
 * @param o.dist   Abstand zum Rand je Rasterzelle (coverageDist)
 * @param o.rv     kodierte RainViewer-Werte desselben Rechtecks (js/radar-tiles.js: enc) oder null – nur „gemessen“
 * @param o.stale  rv stammt von einer anderen Zeit (nur für Regen/Schnee): im DWD-Gebiet außerhalb des Ausschnitts
 *                 dann „keine Daten“ (0) statt RainViewer – liegt außerhalb der Ansicht, verfälscht so aber nicht
 *                 die Zugbahn der Hochrechnung
 * @returns gemessen: kodierte Werte (Uint8Array W×H); ext (Vorhersage): { vals, w } mit Gewicht 0–255
 */
export function mixRegion({ z, px0, py0, W, H, frame, dist, rv = null, ext = false, stale = false }) {
  const g = geometry(dist, z, px0, py0, W, H);
  const n = W * H, vals = new Uint8Array(n), w8 = ext ? new Uint8Array(n) : null;
  const snow = rv && !ext ? snowGrid(rv, W, H) : null, SC = NOWCAST.snowCell;
  for (let k = 0; k < n; k++) {
    let w = g.w[k] / W8;
    const rb = w > 0 && frame ? rateOfPixel(frame, g, k) : null;
    if (rb == null) {
      if (stale && w > 0) continue;
      w = 0;
    }
    if (ext) {
      if (!w) continue;
      vals[k] = enc(rateToDbz(rb));
      w8[k] = g.w[k];
      continue;
    }
    const rvv = rv ? rv[k] : 0;
    if (!w) { vals[k] = rvv; continue; }  // ganz RainViewer: Wert (mit Schnee) unverändert
    const rate = w * rb + (1 - w) * rateOf(rvv);
    const v = rate > 0 ? enc(rateToDbz(rate)) : 0;
    if (!v) continue;
    const x = k % W, y = (k / W) | 0;
    const q = snow ? snow.f[((y / SC) | 0) * snow.sw + ((x / SC) | 0)] : -1;
    vals[k] = v | ((q >= 0 ? snowMostly(q) : rvv >= SNOW) ? SNOW : 0);
  }
  return ext ? { vals, w: w8 } : vals;
}

/** Kodierte RainViewer-Kachel (Zoom zr ≤ z) auf Kachel (z, x, y) vergrößern (nächster Nachbar) */
export function upscaleTile(vals, zr, z, x, y) {
  if (z === zr) return vals;
  const k = 2 ** (z - zr), T = TILE_PX, out = new Uint8Array(T * T), ox = (x % k) * T / k, oy = (y % k) * T / k;
  for (let j = 0; j < T; j++) {
    const sr = Math.floor(oy + j / k) * T;
    for (let i = 0; i < T; i++) out[j * T + i] = vals[sr + Math.floor(ox + i / k)];
  }
  return out;
}
