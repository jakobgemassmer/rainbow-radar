// Modellniederschlag (Open-Meteo-Punktraster) im Radar-Look darstellen – Modus „Bis morgen“ –
// und die Wolkenebene (Gesamtbedeckung) als weichen Schleier.
//
// Das Modell liefert nur Werte an einzelnen Rasterpunkten. Weich ineinander geblendet wirkten sie
// verwaschen, deshalb:
//  - Interpolation mit Catmull-Rom (formtreu, keine "Kissen"), in √Rate (keine Überschwinger),
//  - Zellstruktur aus fraktalem Rauschen: kräftig bei Schauern/Gewittern (Anteil "showers"),
//    dezent bei Landregen; das Muster zieht mit dem Höhenwind (700 hPa) mit,
//  - klare Ränder und dieselbe Farbskala wie das Radar,
//  - Schnee aus dem Schneefall-Anteil des Modells (wie beim Radar in eigener Farbe).
// Reine Array-Funktionen, ohne Browser testbar (tests/nowcast.test.mjs).
import { enc, rateToDbz } from './radar-tiles.js';
import { snowToMm, snowMostly } from './wx.js';
import { MODEL_MAP_RATE, MODEL_MAP_MIN_MM } from './config/thresholds.js';
import { MODEL_ZOOM, MODEL_IMG, MODEL_CLOUDS, MODEL_GRID } from './config/tuning.js';
import { CLOUDS } from './config/palette.js';
import { M15_S } from './config/sources.js';
import { cellNoise } from './nowcast.js';
import { lon2px, lat2px, px2lon, px2lat, kmPerPx, wrapLon, catmullRom as cr, smoothstep } from './math.js';
import { HOUR_S } from './time.js';

/** Grad – Modell-Raster nur bis hierhin (oberhalb ist das Raster zu verzerrt) */
const MODEL_MAX_LAT = 80;

const NOISE = MODEL_IMG.noiseSize;   // Rauschfeld in Zellen (gespiegelt fortgesetzt)
const NOISE_CELL = MODEL_IMG.noiseCell; // Weltpixel (MODEL_ZOOM) je Rauschzelle
let noiseField = null;
const noise = () => (noiseField ||= cellNoise(NOISE, NOISE, MODEL_IMG.noiseSeed));
const mirror = (i) => { const m = ((i % (2 * NOISE)) + 2 * NOISE) % (2 * NOISE); return m < NOISE ? m : 2 * NOISE - 1 - m; };

/** Rauschen an Weltposition (Pixel bei MODEL_ZOOM), bilinear */
function noiseAt(wx, wy) {
  const f = noise();
  const x = wx / NOISE_CELL, y = wy / NOISE_CELL;
  const i = Math.floor(x), j = Math.floor(y), tx = x - i, ty = y - j;
  const i0 = mirror(i), i1 = mirror(i + 1), j0 = mirror(j), j1 = mirror(j + 1);
  return (f[j0 * NOISE + i0] * (1 - tx) + f[j0 * NOISE + i1] * tx) * (1 - ty) + (f[j1 * NOISE + i0] * (1 - tx) + f[j1 * NOISE + i1] * tx) * ty;
}

/** Faktor für die Zellstruktur: conv = Schaueranteil 0…1; im Mittel mengentreu (für das verwendete Rauschen geeicht) */
export function textureFactor(n, conv) {
  const { strat: s, cellsFrom, cellsExp, cellsGain } = MODEL_IMG;
  const strat = 1 + s * (n - 0.5);                                   // Landregen: Schwankung, keine Löcher
  const cells = Math.max(0, n - cellsFrom) ** cellsExp * cellsGain;  // Schauer: einzelne Zellen mit kräftigem Kern
  return Math.max(0, (1 - conv) * strat + conv * cells);
}

/** Catmull-Rom auf einem Raster (nx × ny), Koordinaten in Rasterpunkten */
function bicubic(g, nx, ny, gx, gy) {
  const i = Math.floor(gx), j = Math.floor(gy), tx = gx - i, ty = gy - j;
  const at = (ii, jj) => g[Math.max(0, Math.min(ny - 1, jj)) * nx + Math.max(0, Math.min(nx - 1, ii))];
  const row = (jj) => cr(at(i - 1, jj), at(i, jj), at(i + 1, jj), at(i + 2, jj), tx);
  return cr(row(j - 1), row(j), row(j + 1), row(j + 2), ty);
}

/** Bilinear auf einem Raster (für Anteile: keine Überschwinger) */
function bilinear(g, nx, ny, gx, gy) {
  const i = Math.min(nx - 2, Math.max(0, Math.floor(gx))), j = Math.min(ny - 2, Math.max(0, Math.floor(gy)));
  const tx = Math.max(0, Math.min(1, gx - i)), ty = Math.max(0, Math.min(1, gy - j));
  if (nx < 2 || ny < 2) return g[0] || 0;
  return (g[j * nx + i] * (1 - tx) + g[j * nx + i + 1] * tx) * (1 - ty) + (g[(j + 1) * nx + i] * (1 - tx) + g[(j + 1) * nx + i + 1] * tx) * ty;
}

/**
 * Schneeanteil je Rasterpunkt aus Niederschlag (mm) und Schneefall (cm).
 * Punkte ohne Niederschlag übernehmen den Anteil ihrer Nachbarn (sonst würden Ränder von
 * Schneegebieten zu Regen), was übrig bleibt, gilt als Regen.
 */
export function gridSnowShare(precip, snowfall, nx, ny) {
  const n = nx * ny, f = new Float32Array(n), known = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = precip[i] || 0;
    if (p > MODEL_MAP_MIN_MM) { f[i] = Math.min(1, snowToMm(snowfall[i] || 0) / p); known[i] = 1; }
  }
  for (let pass = 0; pass < MODEL_IMG.snowFillPasses; pass++) {
    let changed = false;
    const add = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (known[k]) continue;
      let s = 0, c = 0;
      if (i > 0 && known[k - 1]) { s += f[k - 1]; c++; }
      if (i < nx - 1 && known[k + 1]) { s += f[k + 1]; c++; }
      if (j > 0 && known[k - nx]) { s += f[k - nx]; c++; }
      if (j < ny - 1 && known[k + nx]) { s += f[k + nx]; c++; }
      if (c) add.push(k, s / c);
    }
    for (let a = 0; a < add.length; a += 2) { f[add[a]] = add[a + 1]; known[add[a]] = 1; changed = true; }
    if (!changed) break;
  }
  return Array.from(f);
}

/**
 * Ein Bild (kodierte dBZ) aus Rasterwerten.
 * @param o.rate   Regenrate je Rasterpunkt (mm/h), Zeilen von Nord nach Süd (Mercator-gleichabständig)
 * @param o.conv   Schaueranteil je Rasterpunkt (0…1) oder null
 * @param o.snow   Schneeanteil je Rasterpunkt (0…1) oder null; ab 0,5 als Schnee kodiert
 * @param o.W,o.H  Bildgröße
 * @param o.wx0, o.wy0, o.wpp  Weltpixel (MODEL_ZOOM) der linken oberen Ecke und je Bildpixel
 * @param o.ox, o.oy  Verschiebung des Musters (Weltpixel MODEL_ZOOM) durch den Wind
 */
export function modelImage({ rate, conv = null, snow = null, nx, ny, W, H, wx0 = 0, wy0 = 0, wpp = 1, ox = 0, oy = 0 }) {
  // Rate auf grobem Zwischenraster (alle S Pixel) bikubisch, dann bilinear je Pixel
  const S = MODEL_IMG.coarse, cw = Math.ceil(W / S) + 1, ch = Math.ceil(H / S) + 1;
  const sq = rate.map((r) => Math.sqrt(Math.max(0, r)));
  const R = new Float32Array(cw * ch), Cv = new Float32Array(cw * ch), Sn = snow ? new Float32Array(cw * ch) : null;
  for (let j = 0; j < ch; j++) {
    const gy = Math.min(ny - 1, ((j * S) / Math.max(1, H - 1)) * (ny - 1));
    for (let i = 0; i < cw; i++) {
      const gx = Math.min(nx - 1, ((i * S) / Math.max(1, W - 1)) * (nx - 1));
      const v = Math.max(0, bicubic(sq, nx, ny, gx, gy));
      R[j * cw + i] = v * v;
      Cv[j * cw + i] = conv ? Math.max(0, Math.min(1, bicubic(conv, nx, ny, gx, gy))) : MODEL_IMG.convUnknown;
      if (Sn) Sn[j * cw + i] = bilinear(snow, nx, ny, gx, gy);
    }
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = y / S, j = Math.min(ch - 2, Math.floor(fy)), ty = fy - j;
    for (let x = 0; x < W; x++) {
      const fx = x / S, i = Math.min(cw - 2, Math.floor(fx)), tx = fx - i;
      const k = j * cw + i;
      const r = (R[k] * (1 - tx) + R[k + 1] * tx) * (1 - ty) + (R[k + cw] * (1 - tx) + R[k + cw + 1] * tx) * ty;
      if (r < MODEL_IMG.edgeMin) continue;
      const c = (Cv[k] * (1 - tx) + Cv[k + 1] * tx) * (1 - ty) + (Cv[k + cw] * (1 - tx) + Cv[k + cw + 1] * tx) * ty;
      const n = noiseAt(wx0 + x * wpp - ox, wy0 + y * wpp - oy);
      // Ränder straffen: sehr schwache, weich auslaufende Werte (Interpolation) zurücknehmen
      const edge = Math.min(1, Math.max(0, (r - MODEL_IMG.edgeMin) / MODEL_IMG.edgeWidth));
      const rr = r * textureFactor(n, c) * smoothstep(edge);
      if (rr <= MODEL_MAP_RATE) continue;
      const sn = Sn ? (Sn[k] * (1 - tx) + Sn[k + 1] * tx) * (1 - ty) + (Sn[k + cw] * (1 - tx) + Sn[k + cw + 1] * tx) * ty : 0;
      out[y * W + x] = enc(rateToDbz(rr), snowMostly(sn));
    }
  }
  return out;
}

// ---------------- Wolken (Gesamtbedeckung in %) ----------------

/** Bedeckung (0…1) zum Zeitpunkt t: linear zwischen den Stunden; null, wenn t außerhalb liegt */
export function cloudAt(hourly, t) {
  const ts = hourly?.t || [], c = hourly?.cloud;
  const half = HOUR_S / 2; // eine halbe Stunde über die erste und letzte hinaus
  if (!c || !ts.length || t < ts[0] - half || t > ts[ts.length - 1] + half) return null;
  const k = ts.findIndex((x) => x >= t);
  if (k <= 0) return { cover: c[Math.max(0, k)].map((v) => v / 100), off: hourly.off?.[Math.max(0, k)] || { ox: 0, oy: 0 } };
  const f = (t - ts[k - 1]) / (ts[k] - ts[k - 1]);
  const a = c[k - 1], b = c[k], o0 = hourly.off?.[k - 1] || { ox: 0, oy: 0 }, o1 = hourly.off?.[k] || o0;
  return { cover: a.map((v, i) => (v + (b[i] - v) * f) / 100), off: { ox: o0.ox + (o1.ox - o0.ox) * f, oy: o0.oy + (o1.oy - o0.oy) * f } };
}

/**
 * Wolkenschleier als RGBA: dichter und dunkler, je stärker bedeckt; leichte Struktur aus dem
 * Rauschfeld, die mit dem Höhenwind mitzieht. Im dunklen Modus hellgrau, im hellen grau.
 * Gleiche Parameter wie modelImage (o.cover statt o.rate, Werte 0…1).
 */
export function cloudImage({ cover, nx, ny, W, H, wx0 = 0, wy0 = 0, wpp = 1, ox = 0, oy = 0, dark = false }) {
  const out = new Uint8ClampedArray(W * H * 4);
  const { lo, hi, maxAlpha: amax } = dark ? CLOUDS.dark : CLOUDS.light;
  const C = MODEL_CLOUDS;
  for (let y = 0; y < H; y++) {
    const gy = Math.min(ny - 1, (y / Math.max(1, H - 1)) * (ny - 1));
    for (let x = 0; x < W; x++) {
      const gx = Math.min(nx - 1, (x / Math.max(1, W - 1)) * (nx - 1));
      const c = Math.max(0, Math.min(1, bicubic(cover, nx, ny, gx, gy)));
      if (c < C.min) continue;
      const n = noiseAt((wx0 + x * wpp - ox) / C.noiseScale, (wy0 + y * wpp - oy) / C.noiseScale);
      const cc = Math.max(0, Math.min(1, c + (n - 0.5) * C.noiseAmp * (1 - c * C.noiseDamp)));
      const a = Math.max(0, (cc - C.floor) / (1 - C.floor)) ** C.gamma * amax;
      if (a < C.minAlpha) continue;
      const k = (y * W + x) * 4;
      out[k] = lo[0] + (hi[0] - lo[0]) * cc; out[k + 1] = lo[1] + (hi[1] - lo[1]) * cc; out[k + 2] = lo[2] + (hi[2] - lo[2]) * cc;
      out[k + 3] = a * 255;
    }
  }
  return out;
}

/** Mittlerer Windvektor (km/h nach Ost, nach Nord) aus Geschwindigkeiten und meteorologischen Richtungen */
export function meanWind(speeds, dirs) {
  let u = 0, v = 0, n = 0;
  for (let i = 0; i < speeds.length; i++) {
    const s = speeds[i], d = dirs[i];
    if (s == null || d == null) continue;
    const r = (d * Math.PI) / 180; // Wind kommt AUS Richtung d
    u += -s * Math.sin(r); v += -s * Math.cos(r); n++;
  }
  return n ? [u / n, v / n] : [0, 0];
}

/**
 * Verschiebung des Musters je Zeitschritt aus dem mittleren Höhenwind.
 * @param uv     [[u, v], …] km/h je Zeitschritt
 * @param hours  Länge eines Zeitschritts in Stunden
 * @returns [{ox, oy}] in Weltpixeln bei MODEL_ZOOM, kumuliert ab dem ersten Zeitschritt
 */
export function windOffsets(uv, lat, hours = 1) {
  const kmPerPx7 = kmPerPx(lat, MODEL_ZOOM);
  const out = [{ ox: 0, oy: 0 }];
  let ox = 0, oy = 0;
  for (let k = 1; k < uv.length; k++) {
    const [u, v] = uv[k - 1] || [0, 0];
    ox += (u * hours) / kmPerPx7;
    oy -= (v * hours) / kmPerPx7; // Nord = −y
    out.push({ ox, oy });
  }
  return out;
}

// ---------------- Festes Punktgitter (Daten weiterverwenden) ----------------
// Die Abfragepunkte liegen auf einem festen, weltweiten Gitter (gleichabständig in Web-Mercator).
// Beim Verschieben der Karte sind die meisten Punkte schon geladen; abgefragt werden nur neue.
// Die Gitterweite hängt vom Ausschnitt ab und springt in Stufen von √2, damit auch nach
// leichtem Zoomen dieselben Punkte wieder passen.

const x7 = (lon) => lon2px(lon, MODEL_ZOOM);
const y7 = (lat) => lat2px(lat, MODEL_ZOOM);
const lon7 = (x) => px2lon(x, MODEL_ZOOM);
const lat7 = (y) => px2lat(y, MODEL_ZOOM);

/**
 * Gitterpunkte für einen Ausschnitt.
 * @returns { k, nx, ny, bounds:{s,w,n,e}, points:[{ key, lat, lon }] } – Zeilen von Nord nach Süd
 */
export function modelLattice(bb, maxPoints) {
  const s = Math.max(-MODEL_MAX_LAT, bb.s), n = Math.min(MODEL_MAX_LAT, bb.n);
  const X0 = x7(bb.w), X1 = x7(bb.e), Y0 = y7(n), Y1 = y7(s);
  const { spacing, slack, maxStep, keyDecimals: kd } = MODEL_GRID;
  let k = Math.max(0, Math.ceil(2 * Math.log2(Math.sqrt(Math.max(1, (X1 - X0) * (Y1 - Y0)) / maxPoints) / spacing)));
  let g;
  for (;; k++) {
    const sp = spacing * 2 ** (k / 2);
    g = { k, sp, i0: Math.floor(X0 / sp), i1: Math.ceil(X1 / sp), j0: Math.floor(Y0 / sp), j1: Math.ceil(Y1 / sp) };
    g.nx = g.i1 - g.i0 + 1; g.ny = g.j1 - g.j0 + 1;
    if ((g.nx * g.ny <= maxPoints * slack && g.nx >= 2 && g.ny >= 2) || k > maxStep) break;
  }
  const { sp } = g, points = [];
  for (let j = g.j0; j <= g.j1; j++) {
    const lat = lat7(j * sp);
    for (let i = g.i0; i <= g.i1; i++) {
      const lon = wrapLon(lon7(i * sp));
      points.push({ key: `${k}|${j}|${lon.toFixed(kd)}`, lat: +lat.toFixed(kd), lon: +lon.toFixed(kd) });
    }
  }
  return {
    k, nx: g.nx, ny: g.ny, points,
    bounds: { s: lat7(g.j1 * sp), n: lat7(g.j0 * sp), w: lon7(g.i0 * sp), e: lon7(g.i1 * sp) },
  };
}

/** Eine Open-Meteo-Antwort (ein Ort) -> kompakter Cache-Eintrag */
export function pointEntry(loc, at) {
  const m = loc?.minutely_15 || {}, h = loc?.hourly || {};
  return {
    at, mt0: m.time?.[0] ?? 0, mv: m.precipitation || [],
    ht0: h.time?.[0] ?? 0, hv: h.precipitation || [], hs: h.showers || [], ws: h.wind_speed_700hPa || [], wd: h.wind_direction_700hPa || [],
    cc: h.cloud_cover || [], sf: h.snowfall || [],
  };
}

/**
 * Gitter aus Cache-Einträgen zusammensetzen (Zeitachsen nach Zeitstempel ausgerichtet; der neueste
 * Eintrag bestimmt die Zeitachse). Ergebnis: { at, bounds, nx, ny, minutely, hourly }.
 */
export function assembleModel(lattice, entries) {
  const { nx, ny, bounds } = lattice;
  const ref = entries.reduce((a, b) => (b.at > a.at ? b : a));
  const ht = ref.hv.map((_, k) => ref.ht0 + k * HOUR_S), mt = ref.mv.map((_, k) => ref.mt0 + k * M15_S);
  const val = (arr, t0, step, t) => { const i = Math.round((t - t0) / step); return i >= 0 && i < arr.length ? (arr[i] ?? 0) : 0; };
  const hv = ht.map((t) => entries.map((e) => val(e.hv, e.ht0, HOUR_S, t)));
  const hs = ht.map((t) => entries.map((e) => val(e.hs, e.ht0, HOUR_S, t)));
  const conv = hv.map((row, k) => row.map((p, i) => (p > MODEL_MAP_MIN_MM ? Math.min(1, (hs[k][i] || 0) / p) : MODEL_IMG.convUnknown)));
  const snow = ht.map((t, k) => gridSnowShare(hv[k], entries.map((e) => val(e.sf || [], e.ht0, HOUR_S, t)), nx, ny));
  const wind = ht.map((t) => meanWind(entries.map((e) => val(e.ws, e.ht0, HOUR_S, t)), entries.map((e) => val(e.wd, e.ht0, HOUR_S, t))));
  return {
    at: entries.reduce((a, e) => Math.min(a, e.at), Infinity), bounds, nx, ny,
    minutely: { t: mt, v: mt.map((t) => entries.map((e) => val(e.mv, e.mt0, M15_S, t))) },
    hourly: { t: ht, v: hv, conv, snow, off: windOffsets(wind, (bounds.s + bounds.n) / 2, 1), cloud: ht.map((t) => entries.map((e) => val(e.cc, e.ht0, HOUR_S, t))) },
  };
}
