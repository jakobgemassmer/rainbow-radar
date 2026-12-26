// Landschaft in der Sichtweite-Kachel, passend zum Ort: Berge, Küste, Stadt oder Land mit Dorf und Wald. Großstädte stehen in
// js/cities.js; für den Rest fragt die App einmal je Ort die Höhen rundherum ab (Open-Meteo Elevation, Copernicus DEM: das Meer
// liegt dort genau auf 0 m). Bis dahin oder ohne Netz entscheiden Stadtliste und Höhe des Orts.
import { fetchJSON } from './api.js';
import { placeCache } from './place-cache.js';
import { placeKey } from './state.js';
import { loadCities, nearest } from './towns.js';
import { coord } from './util.js';
import { KM_PER_DEG, wrapLon } from './math.js';
import { ELEVATION_URL } from './config/sources.js';
import { SCENE } from './config/thresholds.js';
import { TIMEOUT_MS, TTL_MIN } from './config/timing.js';

// ---------- Welche Landschaft? ----------

const POLE = 90;
/** Punkte, deren Höhe zählt: der Ort und Ringe darum (SCENE.rings: [km, Anzahl]) */
export function ringPoints({ lat, lon }) {
  const k = Math.cos((lat * Math.PI) / 180) || 1;
  return [{ lat, lon }, ...SCENE.rings.flatMap(([km, n]) => Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n, d = km / KM_PER_DEG;
    return { lat: Math.max(-POLE, Math.min(POLE, lat + d * Math.cos(a))), lon: wrapLon(lon + (d * Math.sin(a)) / k) };
  }))];
}

/** Größe der Stadt am Ort: 2 – Großstadt (SCENE.city), 1 – kleinere Großstadt (SCENE.town), 0 – keine */
export function citySize(lists, at) {
  const near = (list, km) => { const all = []; for (let i = 0; i < list.length; i += 2) all.push({ lat: list[i], lon: list[i + 1] }); return !!nearest(all, at, km); };
  return near(lists[0], SCENE.cityKm) ? 2 : near(lists[1], SCENE.townKm) ? 1 : 0;
}

/**
 * 'city', 'sea', 'hills' oder 'land'. city: citySize, h: Höhen von ringPoints (oder nur die des Orts). Polder und Marschen liegen
 * auch um 0 m, aber mal darüber und mal darunter – am Meer sind die Punkte mit genau 0 m in der Überzahl.
 */
export function sceneKind(city, h) {
  const near = h.slice(0, 1 + SCENE.rings.slice(0, -1).reduce((n, [, k]) => n + k, 0));
  const zero = near.filter((x) => x === 0).length, below = near.filter((x) => x < 0).length, relief = Math.max(...h) - Math.min(...h);
  if (city === 2) return 'city';
  if (zero >= SCENE.seaPoints && zero > below) return 'sea';
  if (relief >= SCENE.relief || (h[0] >= SCENE.high && (h.length === 1 || relief >= SCENE.highRelief))) return 'hills';
  return city ? 'city' : 'land';
}

const cache = placeCache('scene', async (place) => {
  const pts = ringPoints(place), list = (k) => pts.map((p) => coord(p[k])).join(',');
  const [lists, raw] = await Promise.all([loadCities(), fetchJSON(`${ELEVATION_URL}?latitude=${list('lat')}&longitude=${list('lon')}`, { timeout: TIMEOUT_MS.scene })]);
  const h = raw?.elevation;
  if (!Array.isArray(h) || h.length !== pts.length || !h.every(Number.isFinite)) throw new Error('Höhen fehlen');
  return sceneKind(citySize(lists, place), h);
}, TTL_MIN.scene);
/** Landschaft des Orts; ohne Höhen nach Stadtliste und Höhe des Orts (elevation) */
export const fetchScene = (place, elevation) => cache.get(placeKey(place), {}, place)
  .catch(async () => sceneKind(citySize(await loadCities(), place), [elevation ?? 0]));
export const peekScene = (place) => cache.peek(placeKey(place));

// ---------- Bild (viewBox 0 0 160 70, breit 0 0 320 70) ----------

const PINE = [[-0.3, 0], [-0.12, 0.38], [-0.22, 0.38], [0, 1], [0.22, 0.38], [0.12, 0.38], [0.3, 0]]; // Umriss einer Tanne, Höhe 1
const pine = (x, y, h) => `M${PINE.map(([a, b]) => `${(x + a * h).toFixed(1)} ${(y - b * h).toFixed(1)}`).join('L')}z`;
const TREE = { trunk: 1.4, top: 2.6, oval: 1.1 }; // Stamm, Höhe und Form der Krone, in Kronenradien
const tree = (x, y, r) => `M${x - TREE.trunk / 2} ${y}v${-r}h${TREE.trunk}v${r}zM${x} ${(y - r * TREE.top).toFixed(1)}a${r} ${(r * TREE.oval).toFixed(1)} 0 1 1-.01 0z`;
const all = (draw, list) => list.map((x) => draw(...x)).join('');
const BASE = 70, WIDTH = 160;
const block = (x, w, h) => `M${x} ${BASE}v${-h}h${w}v${h}z`;
/** Fenster eines Hauses: Spalten, Reihen; einige bleiben dunkel */
const WIN = { dx: 3, dy: 4, off: 4 };
const lights = (x, y, cols, rows) => Array.from({ length: cols * rows }, (_, k) => [k % cols, Math.floor(k / cols)])
  .filter(([i, j]) => (i * 3 + j + x) % WIN.off).map(([i, j]) => `M${x + i * WIN.dx} ${y + j * WIN.dy}h1.3v1.9h-1.3z`).join('');

// Ebenen fern, mittel, nah; je Form [Klasse, Pfad, einmal]. einmal: im breiten Bild nicht gespiegelt (Dorf, Boot, Turm)
const ART = {
  hills: [
    [['far', 'M0 70V38L16 24 26 32 44 12 60 28 70 20 92 6 112 26 122 18 138 30 150 22 160 30V70z'], ['snow', 'M44 12l-9 10 5-1.500 3 3 4-3.500 5 2.500zM92 6l-12 9.500 5 .5 4 3.500 4-4 5 4 3-2 3 1zM122 18l-6 5h4l3 2 3-2 3 1z']],
    [['mid', 'M0 70V48L18 40 34 47 56 34 78 48 98 38 120 50 140 40 160 48V70z']],
    [['near', `M0 70V62C30 54 52 60 80 61S132 54 160 60V70z${all(pine, [[8, 63, 13], [16, 62, 17], [25, 61, 12], [58, 62, 9], [118, 60, 14], [127, 60, 19], [137, 60, 15], [147, 61, 11]])}`]],
  ],
  sea: [
    [['far', 'M0 42V34C10 29 20 30 30 34S48 39 56 42zM96 42c8-5 16-6 24-5l10 5z']],
    [['mid', 'M0 41H160V70H0z'], ['glint', 'M20 48h16M48 46h9M36 55h10M98 47h12M60 60h14M8 60h12'], ['white', 'M72 49V34.500l8.500 13zM70.800 49V37l-6.500 10.500z', 1], ['red', 'M62 50h20l-3 4H65z', 1]],
    [['near', 'M160 70V42C150 41 144 44 138 48S126 58 112 62 88 68 78 70z'], ['sand', 'M0 70V66C24 62 50 66 84 70z'],
      ['white', 'M143 44l1.800-22h6.400l1.800 22z', 1], ['red', 'M144.300 28.500h7.400l.4 4.800h-8.200zM143.500 38h9l.4 4h-9.800zM144.500 17l3.500-3.800 3.500 3.800z', 1], ['light', 'M145.300 17h5.400v5h-5.400z', 1]],
  ],
  land: [
    [['far', 'M0 70V40C22 30 40 32 62 37S108 26 132 33 152 38 160 36V70z']],
    [['mid', `M0 70V52C26 42 50 46 76 51S132 44 160 50V70z${all(tree, [[10, 49, 3.6], [17, 48, 4.4], [25, 47, 3.8], [122, 48, 4], [130, 48, 4.8], [139, 48, 3.8], [147, 49, 4.4]])}`],
      ['white', 'M54 54v-6h11v6zM67 55v-5.500h10V55zM91 55v-6h12v6zM105 55v-5h9v5zM80 55V38h7v17z', 1], ['red', 'M52.500 48.500l7-5.200 7 5.200zM65.700 50l6.300-4.600 6.300 4.600zM89.700 49.500l7.300-5.400 7.300 5.400zM103.800 50.500l5.700-4.200 5.700 4.200zM79 38.500l4.500-14 4.500 14z', 1]],
    [['near', `M0 70V62C34 54 66 60 96 62S140 56 160 59V70z${all(tree, [[14, 62, 5.5], [148, 61, 6]])}`], ['furrow', 'M36 70c8-5 18-8 30-9M58 70c6-4 14-7 24-8M80 70c5-3 12-6 22-7M102 70c4-3 10-5 18-7']],
  ],
  city: [
    [['far', all(block, [[4, 9, 34], [16, 7, 42], [30, 10, 30], [46, 8, 48], [60, 11, 36], [76, 7, 54], [92, 10, 40], [108, 8, 50], [121, 10, 34], [136, 8, 44], [149, 9, 32]])], ['far', 'M79 16l.5-8 .5 8z', 1]],
    [['mid', `${all(block, [[0, 11, 24], [13, 10, 33], [25, 13, 22], [52, 12, 38], [66, 9, 27], [86, 13, 32], [101, 11, 42], [114, 13, 25], [143, 13, 35]])}M101 28l5.500-6 5.500 6z`],
      ['mid', 'M41 70V36h2.400V70zM42.200 40a5.200 5.200 0 1 1 .01-10.400A5.200 5.200 0 0 1 42.200 40zM41.700 30l.5-15 .5 15z', 1],
      ['light', all(lights, [[15, 41, 3, 6], [54, 35, 3, 7], [88, 41, 4, 6], [103, 31, 3, 8], [145, 38, 4, 7], [27, 51, 4, 3]])]],
    [['near', all(block, [[0, 20, 12], [22, 16, 17], [40, 22, 10], [64, 18, 15], [84, 24, 9], [110, 17, 18], [129, 14, 11], [145, 15, 16]])], ['light', all(lights, [[24, 56, 5, 3], [66, 58, 5, 2], [112, 55, 5, 3], [147, 57, 4, 3]])]],
  ],
};

/** Landschaft bei der Sichtweite vis (m): Je schlechter die Sicht, desto mehr verschwindet, zuerst die Ferne. wide: doppelt breit */
export function sceneSvg(kind, vis, wide = false) {
  const shape = ([cls, d]) => `<path class="sc-${cls}" d="${d}"/>`;
  const layers = ART[kind].map((list, k) => {
    const clear = Math.min(1, Math.max(SCENE.faint[k], vis / SCENE.clearM[k])).toFixed(2);
    return `<g style="opacity:${clear}">${list.map(shape).join('')}${wide ? `<g transform="matrix(-1 0 0 1 ${2 * WIDTH} 0)">${list.filter((x) => !x[2]).map(shape).join('')}</g>` : ''}</g>`;
  });
  return `<svg class="scene scene-${kind}" viewBox="0 0 ${wide ? 2 * WIDTH : WIDTH} ${BASE}" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${layers.join('')}</svg>`;
}
