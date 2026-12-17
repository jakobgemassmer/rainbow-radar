// Modell-Raster der Radarkarte (Open-Meteo, ein Aufruf mit Mehrfachkoordinaten): Punktdaten mit
// Zwischenspeicher (nur fehlende Gitterpunkte werden abgefragt) und die Bilder daraus – Niederschlag im
// Radar-Look (Modus „Morgen“ und Rückfall ohne Hochrechnung) und Wolken (Ebene „Wolken“).
import { fetchJSON, backgroundPaused, quotaError } from './api.js';
import { snowMask } from './nowcast.js';
import { lon2px, lat2px } from './math.js';
import { FORECAST_URL, MODEL_PAST_H, MODEL_AHEAD_H, MODEL_M15_AHEAD, M15_S } from './config/sources.js';
import { TTL_MIN, MODEL_MIN_INTERVAL_MS, TIMEOUT_MS } from './config/timing.js';
import { MIN_MS, HOUR_S } from './time.js';
import { MODEL_ZOOM, MODEL_GRID, MODEL_CLOUDS, STORE } from './config/tuning.js';
import { paintSmooth } from './radar-tiles.js';
import { modelImage, modelLattice, pointEntry, assembleModel, cloudImage } from './model-render.js';
import { rgbaToBlobUrl, revokeLater, lru } from './util.js';

export const MODEL_TTL = TTL_MIN.model * MIN_MS;
const MODEL_MIN_INTERVAL = MODEL_MIN_INTERVAL_MS;
const MAX_CACHED_POINTS = STORE.modelPoints;
const PER_REQUEST = MODEL_GRID.perRequest;
const MS = MODEL_GRID.snowMaskPx; // Pixel je Feld der Schnee-Maske im Modellbild (für die Schneeflocken)
const Z = MODEL_ZOOM;

const pointCache = lru(MAX_CACHED_POINTS); // Gitterschlüssel -> Eintrag (model-render.js: pointEntry)
let lastFetch = 0;
const cachedPoint = (key) => { const e = pointCache.peek(key); return e && Date.now() - e.at < MODEL_TTL ? e : null; };

/** Modellwerte (Niederschlag, Höhenwind, Bewölkung) für mehrere Gitterpunkte; MODEL_PAST_H zurück für die Radarbilder */
export function modelPointsUrl(pts) {
  const p = new URLSearchParams({
    latitude: pts.map((x) => x.lat).join(','), longitude: pts.map((x) => x.lon).join(','),
    minutely_15: 'precipitation', hourly: 'precipitation,showers,snowfall,wind_speed_700hPa,wind_direction_700hPa,cloud_cover',
    forecast_minutely_15: String(MODEL_M15_AHEAD), past_hours: String(MODEL_PAST_H), forecast_hours: String(MODEL_AHEAD_H), timeformat: 'unixtime', timezone: 'GMT',
  });
  return `${FORECAST_URL}?${p}`;
}

async function fetchPoints(pts) {
  for (let o = 0; o < pts.length; o += PER_REQUEST) {
    const part = pts.slice(o, o + PER_REQUEST);
    let res = await fetchJSON(modelPointsUrl(part), { timeout: TIMEOUT_MS.model });
    if (!Array.isArray(res)) res = [res];
    // unvollständige Antwort nicht speichern: fehlende Punkte gälten sonst MODEL_TTL lang als trocken
    if (res.length !== part.length || !res.every((r) => Array.isArray(r?.hourly?.time) && r.hourly.time.length)) throw new Error('Modelldaten unvollständig');
    const at = Date.now();
    part.forEach((x, i) => pointCache.set(x.key, pointEntry(res[i], at)));
  }
  // abgelaufene Einträge entfernen (überzählige, älteste fallen beim Eintragen heraus)
  for (const [k, e] of [...pointCache.entries()]) if (Date.now() - e.at >= MODEL_TTL) pointCache.delete(k);
}

/**
 * Modellraster für einen Ausschnitt bb { s, w, n, e } beim Kartenzoom zoom; lädt nur Gitterpunkte, die noch
 * nicht (frisch) vorliegen, und höchstens alle MODEL_MIN_INTERVAL
 */
export async function modelFor(bb, maxPoints, zoom) {
  const lat = modelLattice(bb, maxPoints);
  const missing = lat.points.filter((p) => !cachedPoint(p.key));
  if (missing.length) {
    if (backgroundPaused()) throw quotaError(); // Kontingent schonen: Vorhersage und Radar gehen vor
    const wait = lastFetch + MODEL_MIN_INTERVAL - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastFetch = Date.now();
    await fetchPoints(missing);
  }
  const entries = lat.points.map((p) => cachedPoint(p.key) || pointCache.get(p.key));
  if (entries.some((e) => !e)) throw new Error('Modelldaten unvollständig');
  const m = assembleModel(lat, entries);
  // Bildgröße: etwa ein Bildpixel je Kartenpixel (begrenzt)
  const b = m.bounds, { maxImagePx, minImagePx } = MODEL_GRID;
  const pw = lon2px(b.e, zoom) - lon2px(b.w, zoom), ph = lat2px(b.s, zoom) - lat2px(b.n, zoom);
  const sc = Math.min(1, maxImagePx / Math.max(pw, ph));
  return Object.assign(m, { zoom, W: Math.max(minImagePx, Math.round(pw * sc)), H: Math.max(minImagePx, Math.round(ph * sc)) });
}

/** Modellbild im Radar-Look (js/model-render.js): Promise<{ url (Blob), mask }> mit grober Schnee-Maske */
export async function renderModel(m, seriesName, k) {
  const { W, H, nx, ny, bounds: b } = m;
  const hourly = m.hourly;
  let rate, conv = null, snow = null, off = { ox: 0, oy: 0 };
  if (seriesName === 'hourly') {
    rate = hourly.v[k]; conv = hourly.conv?.[k] || null; snow = hourly.snow?.[k] || null; off = hourly.off?.[k] || off;
  } else {
    const t = m.minutely.t[k];
    rate = m.minutely.v[k].map((x) => (x * HOUR_S) / M15_S); // mm je Viertelstunde -> mm/h
    // Schaueranteil und Windversatz aus der nächstgelegenen Stunde (+ Anteil innerhalb der Stunde)
    const h = hourly.t.findIndex((x) => x >= t);
    const hk = Math.max(0, h < 0 ? hourly.t.length - 1 : h);
    conv = hourly.conv?.[hk] || null;
    snow = hourly.snow?.[hk] || null;
    const o0 = hourly.off?.[Math.max(0, hk - 1)], o1 = hourly.off?.[hk];
    if (o0 && o1 && hk > 0) { const f = Math.max(0, Math.min(1, 1 - (hourly.t[hk] - t) / HOUR_S)); off = { ox: o0.ox + (o1.ox - o0.ox) * f, oy: o0.oy + (o1.oy - o0.oy) * f }; }
  }
  const wx0 = lon2px(b.w, Z), wy0 = lat2px(b.n, Z);
  const vals = modelImage({ rate, conv, snow, nx, ny, W, H, wx0, wy0, wpp: (lon2px(b.e, Z) - wx0) / W, ox: off.ox, oy: off.oy });
  const mask = { ...snowMask(vals, W, H, MS), b, W, H };
  return { url: await rgbaToBlobUrl(paintSmooth(vals, W, H), W, H), mask };
}

/** Wolkenbild in geringerer Auflösung (die Bedeckung ist ohnehin grob; der Browser glättet): Promise<{ url }> */
export async function renderClouds(m, c, dark) {
  const { nx, ny, bounds: b } = m, { scale, minPx } = MODEL_CLOUDS;
  const W = Math.max(minPx, Math.round(m.W / scale)), H = Math.max(minPx, Math.round(m.H / scale));
  const wx0 = lon2px(b.w, Z), wy0 = lat2px(b.n, Z);
  const px = cloudImage({ cover: c.cover, nx, ny, W, H, wx0, wy0, wpp: (lon2px(b.e, Z) - wx0) / W, ox: c.off.ox, oy: c.off.oy, dark });
  return { url: await rgbaToBlobUrl(px, W, H) };
}

/** Schnee im gezeigten Modellbild am Ort? */
export function modelSnowAt(img, lat, lon) {
  const m = img?.mask;
  if (!m) return false;
  const { b, W, H } = m;
  const x = ((lon2px(lon, Z) - lon2px(b.w, Z)) / (lon2px(b.e, Z) - lon2px(b.w, Z))) * W;
  const y = ((lat2px(lat, Z) - lat2px(b.n, Z)) / (lat2px(b.s, Z) - lat2px(b.n, Z))) * H;
  if (x < 0 || y < 0 || x >= W || y >= H) return false;
  return m.data[Math.floor(y / MS) * m.w + Math.floor(x / MS)] === 1;
}

/**
 * Zwischenspeicher für gerechnete Bilder (Promise<{ url, … }>), höchstens max Stück. Verdrängte Bilder werden
 * verzögert freigegeben (Blob-URL); ein fehlgeschlagenes Bild wird beim nächsten Mal neu gerechnet.
 */
export function imageCache(max = STORE.images) {
  const m = new Map();
  const free = (p) => p.then((x) => revokeLater(x?.url), () => {});
  return {
    get(key, make) {
      let p = m.get(key);
      if (!p) {
        p = make();
        p.then((x) => { if (!x?.url && m.get(key) === p) m.delete(key); }, () => { if (m.get(key) === p) m.delete(key); });
        m.set(key, p);
        if (m.size > max) { const k = m.keys().next().value; free(m.get(k)); m.delete(k); }
      }
      return p;
    },
    clear() { for (const p of m.values()) free(p); m.clear(); },
  };
}
