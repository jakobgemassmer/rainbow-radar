// Wolken der Radarkarte aus dem Satellitenbild (Meteosat über den Geodienst des DWD, js/config/sources.js: SAT).
// Das Bild kommt alle 3 Stunden (Open Data) und ist beim Zeigen 1–4 Stunden alt: es zieht mit dem Höhenwind
// (700 hPa, ein Punkt von Open-Meteo) bis zur Zeit des gezeigten Bildes weiter. Tagsüber (Farbbild) zählt nur der
// Satellit. Nachts (Infrarot) sieht er tiefe Wolken kaum: dann kommt die Bedeckung des Wettermodells dazu
// (SAT_CLOUDS.modelShare, der stärkere Wert zählt), mit einem gröberen Raster (SAT_CLOUDS.nightPoints).
// Die Rechenfunktionen sind ohne Browser testbar (tests/satellite.test.mjs).
import { fetchJSON } from './api.js';
import { lon2px, lat2px, px2lat, lon2m, lat2m, sunElevation, KM_PER_DEG } from './math.js';
import { cloudImage } from './model-render.js';
import { rgbaToBlobUrl } from './util.js';
import { HOUR_S } from './time.js';
import { SAT, SAT_WIND_H, FORECAST_URL } from './config/sources.js';
import { SAT_MS, TIMEOUT_MS } from './config/timing.js';
import { SAT_CLOUDS as C, MODEL_CLOUDS, MODEL_ZOOM } from './config/tuning.js';
import { CLOUDS } from './config/palette.js';

const RAD = Math.PI / 180;
const Z = MODEL_ZOOM; // Weltpixel für Lage und Größe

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

// ---------------- Höhenwind ----------------

/** Ein Punkt Höhenwind (700 hPa) von Open-Meteo; auf ganze Grad gerundet (reicht für den Wind, verrät weniger) */
export function windUrl(lat, lon) {
  const p = new URLSearchParams({
    latitude: String(Math.round(lat)), longitude: String(Math.round(lon)), hourly: 'wind_speed_700hPa,wind_direction_700hPa',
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

/** Bedeckung -> RGBA im Wolkenstil der App; model (Float32Array oder null): nachts der stärkere Wert */
export function satPaint(cov, dark, model = null) {
  const { cc, night } = cov, n = cc.length, out = new Uint8ClampedArray(n * 4);
  const { lo, hi, maxAlpha } = dark ? CLOUDS.dark : CLOUDS.light;
  for (let i = 0; i < n; i++) {
    const c = model && night[i] ? Math.max(cc[i], Math.min(1, model[i]) * C.modelShare) : cc[i];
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

let caps = null; // { at, t }
/** Uhrzeit (s) des neuesten Satellitenbilds (SAT_MS.caps lang gemerkt) */
async function satLatest() {
  if (caps && Date.now() - caps.at < SAT_MS.caps) return caps.t;
  const t = satLatestTime(await fetchTimed(SAT.caps, (r) => r.text()));
  if (!t) throw new Error('Satellitenbild: keine Zeitangabe');
  caps = { at: Date.now(), t };
  return t;
}

const winds = new Map(); // ganze Grad -> { at, series }
let loads = 0;           // Nummer des geladenen Bildes (Schlüssel der gerechneten Wolkenbilder)
/** Höhenwind um den Ort (SAT_MS.wind lang gemerkt); ohne Antwort []: das Bild bleibt, wo es ist */
async function satWind(lat, lon) {
  const key = `${Math.round(lat)}|${Math.round(lon)}`, w = winds.get(key);
  if (w && Date.now() - w.at < SAT_MS.wind) return w.series;
  try {
    const series = windSeries(await fetchJSON(windUrl(lat, lon)));
    winds.set(key, { at: Date.now(), series });
    return series;
  } catch { return []; }
}

/**
 * Satellitenbild für den Ausschnitt view (Grad) bei Zoom zoom, so groß, dass es für alle Zeiten ts (s) – um seinen
 * Weg mit dem Wind verschoben – den Ausschnitt deckt.
 * Deckt prev (dasselbe Bild) schon alles, bleibt es.
 * @returns { id, t, region, W, H, zoom, wind, cov, at }
 */
export async function loadSat(view, zoom, ts, prev = null) {
  const t = await satLatest();
  if (Date.now() - t * 1000 > SAT_MS.maxAge) throw new Error('Satellitenbild zu alt');
  const wind = await satWind((view.s + view.n) / 2, (view.w + view.e) / 2);
  const region = satRegion(view, ts.map((x) => drift(wind, t, x)));
  // dasselbe Bild deckt noch alles: behalten (nur als geprüft markieren)
  if (prev && prev.t === t && prev.zoom === zoom && contains(prev.region, region)) return Object.assign(prev, { at: Date.now() });
  const { W, H } = satSize(region, zoom);
  const blob = await fetchTimed(satUrl(region, W, H, t), (r) => r.blob());
  if (!/^image\//.test(blob.type)) throw new Error('Satellitenbild: keine Bilddaten');
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, W, H);
  bmp.close?.();
  const id = ++loads;
  return { id, t, region, W, H, zoom, wind, cov: satCover(g.getImageData(0, 0, W, H).data, W, H, region, t), at: Date.now() };
}

/** Wolkenbild des Satelliten (um d verschoben; mit Modell m zur Zeit c nachts gemischt): Promise<{ url }> */
export async function renderSat(s, d, dark, m = null, c = null) {
  const model = m && c ? modelOnGrid(m, c, shifted(s.region, d), s.W, s.H, dark) : null;
  return { url: await rgbaToBlobUrl(satPaint(s.cov, dark, model), s.W, s.H) };
}
