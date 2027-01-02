// „Regen in X Minuten“ im DWD-Gebiet auf kurzem Weg: Zählt am Ort allein der DWD (Messung und Vorhersage), genügen die paar
// Rasterzellen um ihn herum – ohne Kacheln, Zugrichtung und Rechenwerk. Gleiche Werte wie js/nowcast.js: pointNowcast.
// Ohne Browser testbar (tests/berlin.test.mjs).
import { fullyDwd, mixRegion } from './dwd-grid.js';
import { nowcastZoom, pointSeries, snowGrid } from './nowcast.js';
import { SNOW, TILE } from './radar-tiles.js';
import { snowMostly } from './wx.js';
import { kmPerPx, lat2px, lon2px } from './math.js';
import { NOWCAST } from './config/tuning.js';

const P = NOWCAST.point, CELL = NOWCAST.snowCell, FULL = 255;

/** Quadrat um den Kreis mit Radius r Pixel um den Ort, in Weltpixeln: { z, px0, py0, W, H } */
function around(lat, lon, z, r) {
  const x = lon2px(lon, z), y = lat2px(lat, z), px0 = Math.floor(x - r), py0 = Math.floor(y - r);
  return { z, px0, py0, W: Math.ceil(x + r) - px0 + 1, H: Math.ceil(y + r) - py0 + 1 };
}
const scale = (lat) => { const z = nowcastZoom(P.zoom), kmPx = kmPerPx(lat, z); return { z, r: Math.max(P.minRadiusPx, P.radiusKm / kmPx), near: P.nearKm / kmPx }; };
/** Kacheln, aus denen Regen oder Schnee am Ort kommt: { z, tx0, ty0, nx, ny } */
export function pointTiles(lat, lon) {
  const { z, near } = scale(lat), { px0, py0, W, H } = around(lat, lon, z, near), t = (v) => Math.floor(v / TILE);
  return { z, tx0: t(px0), ty0: t(py0), nx: t(px0 + W - 1) - t(px0) + 1, ny: t(py0 + H - 1) - t(py0) + 1 };
}

/**
 * @param o.leads   Vorlaufzeiten (min) ab dem neuesten Bild (0 = das Bild selbst)
 * @param o.frameAt (lead) -> Promise<{ box, vals }|null> Bild des DWD
 * @param o.rvTile  (z, x, y) -> Promise<kodierte RainViewer-Kachel|null> für Regen oder Schnee (null: kein Schnee)
 * @param o.dist    Abstand zum Rand (js/dwd-grid.js: coverageDist) oder INSIDE
 * @returns { steps, near } wie pointNowcast; dazu open: true, wenn nicht feststeht, ob es schneit (Schnee in der Gegend, aber kein Echo
 *  am Ort: dann steht hier Regen, und nur die Zugrichtung in pointNowcast weiß mehr). null am Rand des DWD-Gebiets oder wenn ein Bild fehlt
 */
export async function pointFromDwd({ lat, lon, leads, frameAt, rvTile, dist }) {
  const { z, r, near } = scale(lat), small = around(lat, lon, z, r), wide = around(lat, lon, z, near);
  if (!fullyDwd(dist, z, wide.px0, wide.py0, wide.W, wide.H)) return null;
  const frames = await Promise.all(leads.map(frameAt)), x = lon2px(lon, z), y = lat2px(lat, z);
  /** Werte des Bilds frame im Rechteck, null, wenn nicht überall allein der DWD zählt */
  const valsIn = (frame, rect) => { const m = frame && mixRegion({ ...rect, frame, dist, ext: true }); return m && m.w.every((v) => v === FULL) ? m.vals : null; };
  const vals = frames.map((f) => valsIn(f, small));
  // Regen oder Schnee nur klären, wenn am Ort etwas fällt: Das Schneebild zu entpacken dauert länger als alles andere
  const snow = vals.some((v) => v?.some(Boolean)) ? await snowAround(pointTiles(lat, lon), rvTile) : null;
  let open = false;
  const circle = (cur, rect, rad) => cur && pointSeries({ W: rect.W, H: rect.H, cur, snow: null }, x - rect.px0, y - rect.py0, [0], rad)[0];
  if (snow) for (const v of vals) for (let k = 0; v && k < v.length; k++) {
    if (!v[k]) continue;
    const q = snow.at(small.px0 + (k % small.W), small.py0 + Math.floor(k / small.W));
    if (q < 0) open = true;
    else if (snowMostly(q)) v[k] |= SNOW;
  }
  const steps = leads.map((lead, i) => { const s = circle(vals[i], small, r); return s && { ...s, lead }; });
  const around30 = circle(valsIn(frames[leads.indexOf(0)], wide), wide, near);
  return around30 && steps.every(Boolean) ? { steps, near: around30.cover, ...(open && { open }) } : null;
}

/** Schneeanteil (js/nowcast.js: snowGrid) in den Kacheln area: { at(Weltpixel x, y) } oder null, wenn es dort nirgends schneit */
async function snowAround({ z, tx0, ty0, nx, ny }, rvTile) {
  const W = nx * TILE, H = ny * TILE, vals = new Uint8Array(W * H), jobs = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) jobs.push(rvTile(z, tx0 + i, ty0 + j).then((t) => {
    if (t) for (let r = 0; r < TILE; r++) vals.set(t.subarray(r * TILE, (r + 1) * TILE), (j * TILE + r) * W + i * TILE);
  }));
  await Promise.all(jobs);
  if (!vals.some((v) => v >= SNOW)) return null;
  const g = snowGrid(vals, W, H);
  return { at: (x, y) => g.f[Math.floor((y - ty0 * TILE) / CELL) * g.sw + Math.floor((x - tx0 * TILE) / CELL)] };
}
