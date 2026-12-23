// Wolken der Radarkarte aus dem Satellitenbild (Meteosat über den Geodienst des DWD, js/config/sources.js: SAT).
// Das Bild kommt alle 3 Stunden (Open Data) und ist beim Zeigen 1–4 Stunden alt: es zieht mit dem Höhenwind
// (700 hPa von Open-Meteo, SAT_CLOUDS.windGrid² Punkte über dem Ausschnitt) bis zur Zeit des gezeigten Bildes weiter:
// als Ganzes um den mittleren Weg, jeder Bildpunkt dazu um den Unterschied seines eigenen Wegs (dazwischen bilinear).
// Tagsüber (Farbbild) zählt nur der Satellit. Nachts (Infrarot) sieht er tiefe Wolken kaum: dann kommt die Bedeckung
// des Wettermodells dazu (SAT_CLOUDS.modelShare, der stärkere Wert zählt), mit einem gröberen Raster
// (SAT_CLOUDS.nightPoints). Ab +SAT_CLOUDS.blendFromMin geht das Bild langsam ins Modell über (Wolken entstehen und
// lösen sich auf, das kann ein verschobenes Bild nicht), bei +SAT_CLOUDS.blendToMin ganz.
// Es kommt als fertige Kacheln aus dem Zweig „data“ (js/daten.js: schnell, ohne Rechenarbeit beim DWD), sonst – Gebiet ohne
// feine Kacheln, Kacheln fehlen – als ein Bild vom Geodienst.
// Bild und neueste Uhrzeit liegen im eigenen Speicher (SAT_STORE): Beim nächsten Öffnen sind sie sofort da.
// Die Rechenfunktionen sind ohne Browser testbar (tests/satellite.test.mjs).
import { fetchJSON } from './api.js';
import { staticSat, satTileUrl } from './daten.js';
import { lon2px, lat2px, px2lat, px2lon, lon2m, lat2m, sunElevation, KM_PER_DEG } from './math.js';
import { cloudImage } from './model-render.js';
import { rgbaToBlobUrl } from './util.js';
import { HOUR_S } from './time.js';
import { SAT, SAT_WIND_H, SAT_STORE, FORECAST_URL, TILE_PX } from './config/sources.js';
import { SAT_MS, TIMEOUT_MS } from './config/timing.js';
import { SAT_CLOUDS as C, MODEL_CLOUDS, MODEL_ZOOM } from './config/tuning.js';
import { CLOUDS } from './config/palette.js';

const RAD = Math.PI / 180;
const Z = MODEL_ZOOM; // Weltpixel für Lage und Größe
const EDGE = 1e-6; // Anteil einer Kachel, der als Rundung gilt

// ---------------- Zeit, Gebiet, Abfrage ----------------

/** Neueste Uhrzeit (s) aus der Zeitachse der WMS-Capabilities („Anfang/Ende/PT3H“ oder Liste); null ohne */
export function satLatestTime(xml) {
  const m = /<Dimension[^>]*name="time"[^>]*>([^<]+)</.exec(xml || '');
  if (!m) return null;
  const txt = m[1].trim();
  const last = txt.includes('/') ? txt.split('/')[1] : txt.split(',').at(-1);
  const t = Date.parse(last.trim());
  return Number.isFinite(t) ? t / 1000 : null;
}

/** Gebiet b (Grad) um den Weg d (km nach Ost und Nord) verschoben */
export function shifted(b, d) {
  const lat = (b.s + b.n) / 2, dLat = d.n / KM_PER_DEG, dLon = d.e / (KM_PER_DEG * Math.cos(lat * RAD));
  return { s: b.s + dLat, n: b.n + dLat, w: b.w + dLon, e: b.e + dLon };
}
const contains = (o, i) => i.s >= o.s && i.n <= o.n && i.w >= o.w && i.e <= o.e;

/** Abzurufendes Gebiet: der Ausschnitt mit Rand, zurückgeschoben um jeden Weg in ds – beim Zeigen wird das Bild um
 *  seinen Weg vorgeschoben und muss den Ausschnitt dann noch ganz decken */
export function satRegion(view, ds) {
  const pw = (view.e - view.w) * C.pad, ph = (view.n - view.s) * C.pad;
  const v = { s: view.s - ph, n: view.n + ph, w: view.w - pw, e: view.e + pw };
  const all = (ds.length ? ds : [{ e: 0, n: 0 }]).map((d) => shifted(v, { e: -d.e, n: -d.n }));
  return { s: Math.min(...all.map((b) => b.s)), n: Math.max(...all.map((b) => b.n)), w: Math.min(...all.map((b) => b.w)), e: Math.max(...all.map((b) => b.e)) };
}

/** Gebiet nach außen auf ganze Kacheln (Weltpixel bei Zoom zoom) gerundet: kleine Änderungen von Ausschnitt oder Wind
 *  ergeben dieselbe Abfrage – das Bild kommt dann aus dem eigenen Speicher */
export function snapRegion(r, zoom) {
  const T = C.snapPx, fl = (v) => Math.floor(v / T) * T, ce = (v) => Math.ceil(v / T) * T;
  return { w: px2lon(fl(lon2px(r.w, zoom)), zoom), e: px2lon(ce(lon2px(r.e, zoom)), zoom), n: px2lat(fl(lat2px(r.n, zoom)), zoom), s: px2lat(ce(lat2px(r.s, zoom)), zoom) };
}

/** Deckt das Bild s, um den Weg d verschoben, den Ausschnitt view? */
export const satCovers = (s, view, d) => !!s && contains(shifted(s.region, d), view);

/** Liegt der Ausschnitt (Mitte) im Gebiet des Satellitenbilds? */
export const satArea = (view) => {
  const a = SAT.area, lat = (view.s + view.n) / 2, lon = (view.w + view.e) / 2;
  return lat >= a.s && lat <= a.n && lon >= a.w && lon <= a.e;
};

/** Bildgröße: 1/scale der Kartenauflösung bei Zoom zoom, begrenzt */
export function satSize(region, zoom) {
  const pw = lon2px(region.e, zoom) - lon2px(region.w, zoom), ph = lat2px(region.s, zoom) - lat2px(region.n, zoom);
  const sc = Math.min(1 / C.scale, C.maxPx / Math.max(pw, ph));
  return { W: Math.max(C.minPx, Math.round(pw * sc)), H: Math.max(C.minPx, Math.round(ph * sc)) };
}

/** WMS-Abfrage des Bildes zur Zeit t (s) für das Gebiet (Grad), W×H Pixel, Web-Mercator */
export function satUrl(region, W, H, t) {
  const p = new URLSearchParams({
    service: 'WMS', version: '1.3.0', request: 'GetMap', layers: SAT.layer, styles: '', crs: 'EPSG:3857',
    bbox: [lon2m(region.w), lat2m(region.s), lon2m(region.e), lat2m(region.n)].map((x) => x.toFixed(0)).join(','),
    width: String(W), height: String(H), format: 'image/jpeg', time: new Date(t * 1000).toISOString(),
  });
  return `${SAT.url}?${p}`;
}

/**
 * Kacheln für das Bild des Gebiets region, W Pixel breit: die gröbste Zoomstufe aus ranges ({ zoom: [x0, x1, y0, y1] }), die so fein
 * ist wie das Bild, sonst die feinste vorhandene.
 * @returns { z, tiles: [{ z, x, y }], x0, y0, cols, rows, sx, sy, sw, sh } – sx … sh: Lage des Gebiets (px) in den aneinandergelegten
 *   Kacheln; null, wenn eine davon fehlt
 */
export function satTiles(region, W, ranges) {
  const zooms = Object.keys(ranges).map(Number).sort((a, b) => a - b);
  const wide = (z) => lon2px(region.e, z) - lon2px(region.w, z);
  const z = zooms.find((k) => Math.round(wide(k)) >= W) ?? zooms.at(-1);
  if (z == null) return null;
  const l = lon2px(region.w, z), t = lat2px(region.n, z), sw = wide(z), sh = lat2px(region.s, z) - t;
  const first = (v) => Math.floor(v / TILE_PX + EDGE), x0 = first(l), y0 = first(t);
  // liegt der Rand genau auf einer Kachelgrenze, gehört die Nachbarkachel nicht dazu (ε: Rundung der Umrechnung)
  const last = (v) => Math.ceil(v / TILE_PX - EDGE) - 1, x1 = last(l + sw), y1 = last(t + sh);
  const [a, b, c, d] = ranges[z];
  if (x0 < a || x1 > b || y0 < c || y1 > d) return null;
  const tiles = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles.push({ z, x, y });
  return { z, tiles, x0, y0, cols: x1 - x0 + 1, rows: y1 - y0 + 1, sx: l - x0 * TILE_PX, sy: t - y0 * TILE_PX, sw, sh };
}

// ---------------- Höhenwind ----------------

/**
 * Punkte für den Höhenwind: windGrid × windGrid Feldmitten über dem Gebiet, auf ganze Grad gerundet (reicht für den
 * Wind, verrät weniger); gleiche Punkte nur einmal.
 * @returns { region, pts: [[lat, lon]], idx } – idx: je Feld (zeilenweise von Nordwest) der Punkt in pts
 */
export function windGrid(region) {
  const n = C.windGrid, pts = [], idx = [], seen = new Map();
  const y0 = lat2px(region.n, Z), y1 = lat2px(region.s, Z);
  for (let j = 0; j < n; j++) {
    const lat = Math.round(px2lat(y0 + ((j + 0.5) / n) * (y1 - y0), Z));
    for (let i = 0; i < n; i++) {
      const lon = Math.round(region.w + ((i + 0.5) / n) * (region.e - region.w)), k = `${lat}|${lon}`;
      if (!seen.has(k)) { seen.set(k, pts.length); pts.push([lat, lon]); }
      idx.push(seen.get(k));
    }
  }
  return { region, pts, idx };
}

/** Höhenwind (700 hPa) von Open-Meteo für die Punkte pts ([[lat, lon]], ein Aufruf) */
export function windUrl(pts) {
  const p = new URLSearchParams({
    latitude: pts.map((x) => x[0]).join(','), longitude: pts.map((x) => x[1]).join(','), hourly: 'wind_speed_700hPa,wind_direction_700hPa',
    past_hours: String(SAT_WIND_H.past), forecast_hours: String(SAT_WIND_H.ahead), timeformat: 'unixtime', timezone: 'GMT',
  });
  return `${FORECAST_URL}?${p}`;
}

/** Antwort -> [{ t, e, n }]: km/h nach Ost und Nord (der Wind kommt AUS der angegebenen Richtung) */
export function windSeries(res) {
  const h = res?.hourly || {}, out = [];
  (h.time || []).forEach((t, i) => {
    const s = h.wind_speed_700hPa?.[i], dir = h.wind_direction_700hPa?.[i];
    if (s == null || dir == null) return;
    out.push({ t, e: -s * Math.sin(dir * RAD), n: -s * Math.cos(dir * RAD) });
  });
  return out;
}

/** Antwort für mehrere Punkte (Liste) oder einen (Objekt) -> je Punkt eine Reihe wie windSeries */
export const windSeriesAll = (res) => (Array.isArray(res) ? res : [res]).map(windSeries);

/** Weg (km nach Ost und Nord) mit dem Wind von t0 bis t1 (s), rückwärts negativ; zwischen den Stunden linear */
export function drift(series, t0, t1) {
  if (!series?.length || t0 === t1) return { e: 0, n: 0 };
  const at = (t) => {
    const k = series.findIndex((x) => x.t >= t);
    if (k < 0) return series.at(-1);
    if (k === 0) return series[0];
    const a = series[k - 1], b = series[k], f = (t - a.t) / (b.t - a.t);
    return { e: a.e + (b.e - a.e) * f, n: a.n + (b.n - a.n) * f };
  };
  const steps = Math.max(1, Math.ceil(Math.abs(t1 - t0) / (HOUR_S / 4))), dt = (t1 - t0) / steps;
  let e = 0, n = 0;
  for (let i = 0; i < steps; i++) {
    const w = at(t0 + (i + 0.5) * dt);
    e += (w.e * dt) / HOUR_S; n += (w.n * dt) / HOUR_S;
  }
  return { e, n };
}

/**
 * Wege aller Felder des Windrasters wind ({ idx, series }) von t0 bis t1 und ihr Mittel (km nach Ost und Nord).
 * Ohne Wind: kein Weg.
 */
export function driftField(wind, t0, t1) {
  const grid = wind?.series?.length ? wind.idx.map((k) => drift(wind.series[k], t0, t1)) : [];
  const n = grid.length || 1;
  return { grid, mean: { e: grid.reduce((a, d) => a + d.e, 0) / n, n: grid.reduce((a, d) => a + d.n, 0) / n } };
}

/** Versatz je Feld in Bildpunkten (Quelle = Ziel + Versatz) für ein Bild W×H des Gebiets region; null, wenn alle
 *  Felder praktisch gleich ziehen (unter SAT_CLOUDS.warpMinPx) – dann reicht das Verschieben des ganzen Bildes */
function warpOffsets(field, region, W, H) {
  const { grid, mean } = field;
  if (!grid.length) return null;
  const lat = (region.s + region.n) / 2;
  const pxE = W / ((region.e - region.w) * KM_PER_DEG * Math.cos(lat * RAD)), pxN = H / ((region.n - region.s) * KM_PER_DEG);
  const ox = grid.map((d) => (mean.e - d.e) * pxE), oy = grid.map((d) => (d.n - mean.n) * pxN);
  return Math.max(...ox.map(Math.abs), ...oy.map(Math.abs)) < C.warpMinPx ? null : { ox, oy };
}

/** Ziehen die Felder des Bildes s bis zum Weg field unterschiedlich (dann je Zeitschritt ein eigenes Bild)? */
export const satWarps = (s, field) => !!warpOffsets(field, s.region, s.W, s.H);

/**
 * Bedeckung cov (W×H, Gebiet region) mit unterschiedlich ziehenden Feldern: Jeder Bildpunkt holt seinen Wert dort, wo
 * er ohne den Unterschied zum mittleren Weg läge (nächster Nachbar; der Browser glättet beim Vergrößern). Das Feld
 * eines Bildpunkts kommt aus seiner Lage im Windraster wind.region (Feldmitten, dazwischen bilinear, am Rand gehalten).
 */
export function satWarp(cov, W, H, region, wind, field) {
  const off = warpOffsets(field, region, W, H);
  if (!off) return cov;
  const n = C.windGrid, wr = wind.region, at = shifted(region, field.mean);
  const clampG = (v) => Math.max(0, Math.min(n - 1, v));
  const wy0 = lat2px(wr.n, Z), wy1 = lat2px(wr.s, Z), y0 = lat2px(at.n, Z), y1 = lat2px(at.s, Z);
  const us = Float32Array.from({ length: W }, (_, x) => clampG(((at.w + ((x + 0.5) / W) * (at.e - at.w) - wr.w) / (wr.e - wr.w)) * n - 0.5));
  const vs = Float32Array.from({ length: H }, (_, y) => clampG(((y0 + ((y + 0.5) / H) * (y1 - y0) - wy0) / (wy1 - wy0)) * n - 0.5));
  // Spalte: linkes Feld i und Anteil fx; Zeile: die zwei Feldzeilen schon nach fy gemischt – in der Schleife bleibt je
  // Bildpunkt eine Mischung zweier Werte (keine Funktion je Punkt, keine neun Zugriffe)
  const ci = new Uint8Array(W), cf = new Float32Array(W);
  for (let x = 0; x < W; x++) { ci[x] = Math.min(n - 2, Math.floor(us[x])); cf[x] = us[x] - ci[x]; }
  const rx = new Float32Array(n), ry = new Float32Array(n);
  const cc = new Float32Array(W * H), night = new Uint8Array(W * H), src = cov.cc, srcNight = cov.night;
  let nights = 0;
  for (let y = 0; y < H; y++) {
    const v = vs[y], j = Math.min(n - 2, Math.floor(v)), fy = v - j;
    for (let k = 0; k < n; k++) {
      rx[k] = off.ox[j * n + k] * (1 - fy) + off.ox[(j + 1) * n + k] * fy;
      ry[k] = off.oy[j * n + k] * (1 - fy) + off.oy[(j + 1) * n + k] * fy;
    }
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const i = ci[x], fx = cf[x];
      const sx = Math.round(x + rx[i] + (rx[i + 1] - rx[i]) * fx), sy = Math.round(y + ry[i] + (ry[i + 1] - ry[i]) * fx);
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const from = sy * W + sx;
      cc[row + x] = src[from];
      if (srcNight[from]) { night[row + x] = 1; nights++; }
    }
  }
  return { cc, night, nightShare: nights / (W * H) };
}

/** Anteil des Modells für ein Bild zur Zeit t (s), jetzt now: 0 bis +blendFromMin, linear bis 1 bei +blendToMin */
export function blendWeight(t, now) {
  const lead = (t - now) / 60;
  return Math.max(0, Math.min(1, (lead - C.blendFromMin) / (C.blendToMin - C.blendFromMin)));
}

// ---------------- Bild -> Wolken ----------------

/**
 * Bild (RGBA, W×H, Gebiet region, Zeit t) -> Bedeckung 0…1 je Pixel. Grau bei tiefer Sonne = Infrarotbild (Nacht):
 * eigene Helligkeitsskala, und diese Pixel bekommen nachts das Modell dazu.
 * @returns { cc: Float32Array, night: Uint8Array, nightShare }
 */
export function satCover(rgba, W, H, region, t) {
  const n = W * H, cc = new Float32Array(n), night = new Uint8Array(n);
  const [wr, wg, wb] = C.lum;
  // Sonnenhöhe je Feld (cell×cell Pixel)
  const gx = Math.ceil(W / C.cell), gy = Math.ceil(H / C.cell), low = new Uint8Array(gx * gy);
  const y0 = lat2px(region.n, Z), y1 = lat2px(region.s, Z);
  for (let j = 0; j < gy; j++) {
    const lat = px2lat(y0 + ((Math.min(H, (j + 0.5) * C.cell)) / H) * (y1 - y0), Z);
    for (let i = 0; i < gx; i++) {
      const lon = region.w + ((Math.min(W, (i + 0.5) * C.cell)) / W) * (region.e - region.w);
      low[j * gx + i] = sunElevation(lat, lon, t) < C.dayElev ? 1 : 0;
    }
  }
  let nights = 0;
  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / C.cell) * gx;
    for (let x = 0; x < W; x++) {
      const i = y * W + x, k = i * 4, r = rgba[k], g = rgba[k + 1], b = rgba[k + 2];
      const isNight = low[row + Math.floor(x / C.cell)] === 1 && Math.max(r, g, b) - Math.min(r, g, b) < C.greyMax;
      const s = isNight ? C.night : C.day;
      cc[i] = Math.max(0, Math.min(1, (wr * r + wg * g + wb * b - s.lo) / (s.hi - s.lo))) ** C.gamma;
      if (isNight) { night[i] = 1; nights++; }
    }
  }
  return { cc, night, nightShare: n ? nights / n : 0 };
}

/**
 * Bedeckung des Modells (aus seinem Wolkenbild, wie es die Karte sonst zeigt) auf dem Raster des Satellitenbilds,
 * dessen Gebiet hier bei region liegt: Float32Array W·H, 0…1
 */
export function modelOnGrid(m, c, region, W, H, dark) {
  const b = m.bounds;
  const mW = Math.max(MODEL_CLOUDS.minPx, Math.round(m.W / MODEL_CLOUDS.scale)), mH = Math.max(MODEL_CLOUDS.minPx, Math.round(m.H / MODEL_CLOUDS.scale));
  const mx0 = lon2px(b.w, Z), my0 = lat2px(b.n, Z), mwpp = (lon2px(b.e, Z) - mx0) / mW, mhpp = (lat2px(b.s, Z) - my0) / mH;
  const img = cloudImage({ cover: c.cover, nx: m.nx, ny: m.ny, W: mW, H: mH, wx0: mx0, wy0: my0, wpp: mwpp, ox: c.off.ox, oy: c.off.oy, dark });
  const amax = (dark ? CLOUDS.dark : CLOUDS.light).maxAlpha * 255;
  const sx0 = lon2px(region.w, Z), sy0 = lat2px(region.n, Z), sxp = (lon2px(region.e, Z) - sx0) / W, syp = (lat2px(region.s, Z) - sy0) / H;
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const my = Math.floor((sy0 + (y + 0.5) * syp - my0) / mhpp);
    if (my < 0 || my >= mH) continue;
    for (let x = 0; x < W; x++) {
      const mx = Math.floor((sx0 + (x + 0.5) * sxp - mx0) / mwpp);
      if (mx >= 0 && mx < mW) out[y * W + x] = img[(my * mW + mx) * 4 + 3] / amax;
    }
  }
  return out;
}

/** Bedeckung -> RGBA im Wolkenstil der App; model (Float32Array oder null): nachts der stärkere Wert, dazu überall
 *  zum Anteil blend (blendWeight) das Modell */
export function satPaint(cov, dark, model = null, blend = 0) {
  const { cc, night } = cov, n = cc.length, out = new Uint8ClampedArray(n * 4);
  const { lo, hi, maxAlpha } = dark ? CLOUDS.dark : CLOUDS.light;
  for (let i = 0; i < n; i++) {
    const own = model && night[i] ? Math.max(cc[i], Math.min(1, model[i]) * C.modelShare) : cc[i];
    const c = model && blend > 0 ? own * (1 - blend) + Math.min(1, model[i]) * blend : own;
    if (c <= 0) continue;
    const k = i * 4;
    out[k] = lo[0] + (hi[0] - lo[0]) * c; out[k + 1] = lo[1] + (hi[1] - lo[1]) * c; out[k + 2] = lo[2] + (hi[2] - lo[2]) * c;
    out[k + 3] = c * maxAlpha * 255;
  }
  return out;
}

// ---------------- Abrufe (Browser) ----------------

/** Abruf mit Zeitlimit bis die Antwort ganz gelesen ist; read: (Response) -> Promise */
async function fetchTimed(url, read) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort('timeout'), TIMEOUT_MS.satellite);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Satellitenbild: HTTP ${res.status}`);
    return await read(res);
  } finally { clearTimeout(timer); }
}

// Eigener Speicher (Cache API, nur auf dem Gerät; „Daten auf diesem Gerät löschen“ leert ihn mit): die neueste Uhrzeit
// unter der Adresse der Capabilities, dazu die zuletzt geladenen Bilder (ein Bild zu einer Zeit ändert sich nie)
let store = null;
const openStore = () => (store ||= typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(SAT_STORE.name).catch(() => null));
async function stored(url) {
  try { return (await (await openStore())?.match(url)) || null; } catch { return null; }
}
function keep(url, body, type) {
  openStore().then(async (c) => {
    if (!c) return;
    await c.put(url, new Response(body, { headers: { 'Content-Type': type } }));
    const pics = (await c.keys()).filter((r) => r.url !== SAT.caps); // in der Reihenfolge des Ablegens
    await Promise.all(pics.slice(0, Math.max(0, pics.length - SAT_STORE.max)).map((r) => c.delete(r)));
  }).catch(() => {});
}

let caps = null, capsLoad = null; // caps: { at, t, ranges }
/** Neuestes Satellitenbild (SAT_MS.caps lang gemerkt, auch über einen Neustart): { t (s), ranges: vorhandene Kacheln oder null } */
async function satLatest() {
  if (!caps) caps = await (await stored(SAT.caps))?.json().catch(() => null) ?? null;
  if (caps && Date.now() - caps.at < SAT_MS.caps) return caps;
  capsLoad ||= staticSat().catch(async () => {
    const t = satLatestTime(await fetchTimed(SAT.caps, (r) => r.text()));
    if (!t) throw new Error('Satellitenbild: keine Zeitangabe');
    return { t, ranges: null };
  }).then((latest) => {
    caps = { at: Date.now(), ...latest };
    keep(SAT.caps, JSON.stringify(caps), 'application/json');
    return caps;
  }).finally(() => { capsLoad = null; });
  return capsLoad;
}
/** Neueste Uhrzeit schon vorab holen (js/radar.js: beim Vorladen, wenn die Wolkenebene an ist); Fehler egal */
export const satPrefetch = () => satLatest().catch(() => {});

const winds = new Map(); // Punkte -> { at, series }
let loads = 0;           // Nummer des geladenen Bildes (Schlüssel der gerechneten Wolkenbilder)
/** Höhenwind auf dem Raster über dem Gebiet (SAT_MS.wind lang gemerkt): { region, idx, series } – ohne Antwort leere
 *  Reihen, das Bild bleibt dann, wo es ist */
async function satWind(region) {
  const g = windGrid(region), key = g.pts.join(';'), w = winds.get(key);
  if (w && Date.now() - w.at < SAT_MS.wind) return { ...g, series: w.series };
  try {
    const series = windSeriesAll(await fetchJSON(windUrl(g.pts), { timeout: TIMEOUT_MS.wind }));
    if (series.length !== g.pts.length) throw new Error('Höhenwind: falsche Anzahl Punkte');
    winds.set(key, { at: Date.now(), series });
    return { ...g, series };
  } catch { return { ...g, series: [] }; }
}

const bitmap = (blob) => {
  if (!/^image\//.test(blob.type)) throw new Error('Satellitenbild: keine Bilddaten');
  return createImageBitmap(blob);
};
const canvas = (W, H) => Object.assign(document.createElement('canvas'), { width: W, height: H });
/** Bild (draw(g) zeichnet es auf die Leinwand W×H) -> Bedeckung des Gebiets region zur Zeit t */
function coverOf(draw, W, H, region, t) {
  const g = canvas(W, H).getContext('2d', { willReadFrequently: true });
  draw(g);
  return satCover(g.getImageData(0, 0, W, H).data, W, H, region, t);
}

/** Kacheln (satTiles) zur Zeit t holen – aus dem eigenen Speicher, sonst aus dem Zweig „data“ – und aneinanderlegen: Leinwand */
async function tileSheet(set, t) {
  const sheet = canvas(set.cols * TILE_PX, set.rows * TILE_PX), g = sheet.getContext('2d');
  await Promise.all(set.tiles.map(async (k) => {
    const url = satTileUrl(t, k);
    let blob = await (await stored(url))?.blob().catch(() => null);
    if (!blob) {
      blob = await fetchTimed(url, (r) => r.blob());
      if (!/^image\//.test(blob.type)) blob = new Blob([blob], { type: 'image/jpeg' }); // Typ steht je nach Server nicht dabei
      keep(url, blob, blob.type);
    }
    const bmp = await bitmap(blob);
    g.drawImage(bmp, (k.x - set.x0) * TILE_PX, (k.y - set.y0) * TILE_PX);
    bmp.close?.();
  }));
  return sheet;
}

const sharpLoads = new Map(); // Adresse -> Promise<Blob>: ein scharfes Bild wird nur einmal zugleich geholt

/**
 * Satellitenbild für den Ausschnitt view (Grad) bei Zoom zoom, so groß, dass es für alle Zeiten ts (s) – um seinen
 * Weg mit dem Wind verschoben – den Ausschnitt deckt. Aus Kacheln (satTiles), sonst als ein Bild vom Geodienst.
 * Deckt prev (dasselbe scharfe Bild) schon alles, bleibt es. Liegt das Bild nicht im eigenen Speicher, kommt mit onSharp
 * zuerst ein grobes (1/SAT_CLOUDS.coarse so breit, der Server liefert es deutlich schneller); das scharfe folgt über
 * onSharp(bild). Gespeichert wird nur das scharfe.
 * @returns { id, t, region, W, H, zoom, wind, cov, at, coarse? }
 */
export async function loadSat(view, zoom, ts, prev = null, onSharp = null) {
  // Uhrzeit und Höhenwind zugleich; ohne Wind (Fehler, nach TIMEOUT_MS.wind) kommt das Bild ungezogen
  const [{ t, ranges }, wind] = await Promise.all([satLatest(), satWind(satRegion(view, []))]);
  if (Date.now() - t * 1000 > SAT_MS.maxAge) throw new Error('Satellitenbild zu alt');
  // jeder Bildpunkt zieht um seinen eigenen Weg: das Gebiet muss für jedes Feld und jede Zeit reichen
  const region = snapRegion(satRegion(view, ts.flatMap((x) => driftField(wind, t, x).grid)), zoom);
  // dasselbe Bild deckt noch alles: behalten (nur als geprüft markieren)
  if (prev && !prev.coarse && prev.t === t && prev.zoom === zoom && contains(prev.region, region)) return Object.assign(prev, { at: Date.now() });
  const { W, H } = satSize(region, zoom);
  const url = satUrl(region, W, H, t);
  const picture = (draw, w, h, coarse) => ({ id: ++loads, t, region, W: w, H: h, zoom, wind, cov: coverOf(draw, w, h, region, t), at: Date.now(), coarse });
  const set = ranges && satTiles(region, W, ranges);
  if (set) {
    const sheet = await tileSheet(set, t).catch(() => null); // Kachel fehlt: der Geodienst hat das ganze Bild
    if (sheet) return picture((g) => { g.imageSmoothingQuality = 'high'; g.drawImage(sheet, set.sx, set.sy, set.sw, set.sh, 0, 0, W, H); }, W, H, false);
  }
  const make = async (blob, w, h, coarse) => {
    const bmp = await bitmap(blob);
    try { return picture((g) => g.drawImage(bmp, 0, 0, w, h), w, h, coarse); } finally { bmp.close?.(); }
  };
  const hit = await (await stored(url))?.blob().catch(() => null);
  if (hit) return make(hit, W, H, false);
  let load = sharpLoads.get(url);
  const fresh = !load; // läuft das scharfe schon (das grobe ist dann schon zu sehen): darauf warten, kein zweites grobes
  if (!load) {
    load = fetchTimed(url, (r) => r.blob()).then((blob) => { keep(url, blob, blob.type); return blob; }).finally(() => sharpLoads.delete(url));
    sharpLoads.set(url, load);
  }
  const sharp = load.then((blob) => make(blob, W, H, false));
  const cw = Math.max(C.minPx, Math.round(W / C.coarse)), ch = Math.max(C.minPx, Math.round(H / C.coarse));
  if (!onSharp || !fresh || cw >= W) return sharp;
  const coarse = fetchTimed(satUrl(region, cw, ch, t), (r) => r.blob()).then((blob) => make(blob, cw, ch, true));
  // was zuerst da ist; war es das grobe, folgt das scharfe
  const first = await Promise.any([sharp, coarse]);
  if (first.coarse) sharp.then(onSharp, () => {});
  return first;
}

/** Wolkenbild des Satelliten (bis zum Weg field gezogen; mit Modell m zur Zeit c nachts und zum Anteil blend
 *  gemischt): Promise<{ url }> */
export async function renderSat(s, field, dark, m = null, c = null, blend = 0) {
  const model = m && c ? modelOnGrid(m, c, shifted(s.region, field.mean), s.W, s.H, dark) : null;
  const cov = satWarp(s.cov, s.W, s.H, s.region, s.wind, field);
  return { url: await rgbaToBlobUrl(satPaint(cov, dark, model, model ? blend : 0), s.W, s.H) };
}
