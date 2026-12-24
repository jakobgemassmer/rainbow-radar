// Formeln ohne Einstellungen: Kartenprojektion, Gebiet der DWD-Dienste, Farbräume, Interpolation, Zufallszahlen.
// Die Zahlen hier sind Teil der jeweiligen Formel (Koeffizienten, Normierungen) und keine Stellschrauben –
// darum gehören sie nicht nach js/config/. tests/config.test.mjs nimmt diese Datei von der Zahlenprüfung aus.
import { TILE_PX } from './config/sources.js';
import { DWD_AREA } from './config/thresholds.js';

/** km – Erdumfang am Äquator (Kilometer je Kartenpixel) */
export const EARTH_CIRCUMFERENCE_KM = 40075;
/** Grad – Web-Mercator reicht bis ±85,05° (darüber/darunter wird begrenzt) */
const MERCATOR_MAX_LAT = 85;

const RAD = Math.PI / 180;

// ---------------- Web-Mercator (Weltpixel bei Zoom z) ----------------

const world = (z) => TILE_PX * 2 ** z;
export const lon2px = (lon, z) => ((lon + 180) / 360) * world(z);
export const lat2px = (lat, z) => {
  const s = Math.sin(Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat)) * RAD);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world(z);
};
export const px2lon = (x, z) => (x / world(z)) * 360 - 180;
export const px2lat = (y, z) => Math.atan(Math.sinh(Math.PI - (2 * Math.PI * y) / world(z))) / RAD;
/** Kilometer je Pixel bei Zoom z und Breite lat */
export const kmPerPx = (lat, z) => (EARTH_CIRCUMFERENCE_KM * Math.cos(lat * RAD)) / world(z);
/** km je Breitengrad (und je Längengrad am Äquator) */
export const KM_PER_DEG = EARTH_CIRCUMFERENCE_KM / 360;
/** Name der Zelle von 1° × 1° (Südwestecke) eines Punkts im Zweig „data“, z. B. „52_13“; negative Werte mit „m“ */
export const cellName = (lat, lon) => `${Math.floor(lat)}_${Math.floor(lon)}`.replaceAll('-', 'm');
/** km – mittlerer Erdradius */
const EARTH_RADIUS_KM = 6371;
/** Abstand zweier Orte ({ lat, lon }) in km (Großkreis) */
export function distKm(a, b) {
  const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Web-Mercator in Metern (EPSG:3857, für WMS-Abfragen) */
const MERCATOR_R = 6378137;
export const lon2m = (lon) => lon * RAD * MERCATOR_R;
export const lat2m = (lat) => MERCATOR_R * Math.log(Math.tan(Math.PI / 4 + (Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat)) * RAD) / 2));
/** Sonnenhöhe (Grad) am Ort zur Zeit t (s, UTC) – Näherung, auf etwa 1° genau */
export function sunElevation(lat, lon, t) {
  const d = t / 86400 - 10957.5; // Tage seit 1.1.2000, 12 Uhr UTC
  const g = (357.529 + 0.98560028 * d) * RAD, q = (280.459 + 0.98564736 * d) * RAD;
  const ecl = q + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.00000036 * d) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(ecl));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(ecl), Math.cos(ecl));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = (gmst * 15 + lon) * RAD - ra;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(ha)) / RAD;
}
/** Länge auf −180…180° */
export const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

// ---------------- Interpolation ----------------

/** Weicher Übergang 0…1 (Hermite) */
export const smoothstep = (t) => t * t * (3 - 2 * t);

/** Catmull-Rom zwischen p1 und p2 (t 0…1) */
export const catmullRom = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
  + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);

/** Lage des Minimums einer Parabel durch (−1, m), (0, z), (1, p): −0,5…0,5 (0, wenn nicht gekrümmt) */
export const parabolaMin = (m, z, p) => {
  const d = m - 2 * z + p;
  return Number.isFinite(d) && d > 1e-9 ? Math.max(-0.5, Math.min(0.5, (m - p) / (2 * d))) : 0;
};

/** Schritte bis L in Teilschritten von höchstens maxSub (Rundungsfehler bei Vielfachen ausgeglichen) */
export const substeps = (L, maxSub) => Math.ceil(L / maxSub - 1e-9);

/** Knapp unter n − 1 (Index für bilineares Lesen, damit i + 1 im Raster bleibt) */
export const lastCell = (n) => n - 1.001;

/** Monotone kubische Interpolation (Fritsch–Carlson) als SVG-Pfad */
export function smoothPath(pts) {
  const n = pts.length;
  if (n === 0) return '';
  if (n < 3) return 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L');
  const dx = [], dy = [], m = [], t = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    dy[i] = pts[i + 1][1] - pts[i][1];
    m[i] = dy[i] / dx[i];
  }
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${(pts[i][0] + h).toFixed(1)} ${(pts[i][1] + t[i] * h).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)} ${(pts[i + 1][1] - t[i + 1] * h).toFixed(1)} ${pts[i + 1][0].toFixed(1)} ${pts[i + 1][1].toFixed(1)}`;
  }
  return d;
}
/** Fläche zwischen Ober- und Unterkante (beide von links nach rechts) */
export const bandPath = (up, dn) => `${smoothPath(up)}L${smoothPath([...dn].reverse()).slice(1)}Z`;

// ---------------- Farbe: sRGB ↔ OKLCH ----------------

const toLin = (c) => (c /= 255, c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));
/** [r, g, b] (0…255) → [L, C, H°] */
export function rgbToLch([r, g, b]) {
  r = toLin(r); g = toLin(g); b = toLin(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q;
  return [L, Math.hypot(A, B), Math.atan2(B, A) / RAD];
}
/** [L, C, H°] → [r, g, b] (0…255) */
export function lchToRgb([L, C, H]) {
  const A = C * Math.cos(H * RAD), B = C * Math.sin(H * RAD);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const q = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * q),
    toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * q),
    toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * q)];
}
/** Zwischen zwei OKLCH-Farben (Farbton auf dem kürzeren Weg) */
export function mixLch(a, b, f) {
  let dh = b[2] - a[2];
  if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + dh * f];
}

// ---------------- Zufall (reproduzierbar) ----------------

/** Pseudozufall 0…1 mit festem Startwert (lineare Kongruenz, Numerical Recipes) */
export function lcg(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Grober Rahmen um Deutschland – außerhalb wird der DWD nicht abgefragt */
export const inGermany = (lat, lon) => lat > DWD_AREA.lat[0] && lat < DWD_AREA.lat[1] && lon > DWD_AREA.lon[0] && lon < DWD_AREA.lon[1];

// ---------------- Feuchte ----------------

// Magnus-Formel über Wasser (Koeffizienten nach Sonntag)
const MAGNUS_A = 17.62, MAGNUS_B = 243.12;
const magnus = (t) => (MAGNUS_A * t) / (MAGNUS_B + t);
/** Relative Feuchte (%) aus Temperatur und Taupunkt (°C) */
export function relHumidity(t, dew) {
  return Math.min(100, Math.max(0, 100 * Math.exp(magnus(dew) - magnus(t))));
}
/** Taupunkt (°C) aus Temperatur (°C) und relativer Feuchte (%), nie über der Temperatur */
export function dewPoint(t, rh) {
  const x = Math.log(Math.min(100, Math.max(1, rh)) / 100) + magnus(t);
  return Math.min(t, (MAGNUS_B * x) / (MAGNUS_A - x));
}
