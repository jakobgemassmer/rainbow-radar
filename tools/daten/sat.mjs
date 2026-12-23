// Satellitenbild als Kacheln: neueste Uhrzeit aus den Capabilities, dann je Zoomstufe alle Kacheln des Gebiets als
// JPEG (256 × 256, Web-Mercator) vom Geodienst des DWD. Ablage: sat/<Uhrzeit>/<z>/<x>/<y>.jpg; Uhrzeit und Kachelbereiche
// gibt run.mjs in meta.json an. Das vorige Bild bleibt daneben liegen: Wer meta.json noch aus einem Zwischenspeicher hat,
// findet dessen Kacheln – nie Kacheln zweier Zeiten in einem Bild. Ist die Uhrzeit unverändert, bleibt alles, wie es ist.
// Alles oder nichts: Fehlt nach den Wiederholungen eine Kachel, bleibt der vorige Stand (Löcher im Bild wären schlimmer).
import { rmSync, renameSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { satLatestTime, satUrl } from '../../js/radar-satellite.js';
import { px2lon, px2lat, lon2px, lat2px } from '../../js/math.js';
import { SAT, TILE_PX } from '../../js/config/sources.js';
import { DATEN } from './config.mjs';
import { get, getText, pool, writeFile } from './lib.mjs';

const C = DATEN.sat;

/** Kachelbereich [x0, x1, y0, y1] (jeweils einschließlich) eines Gebiets (Grad) bei Zoom z */
export function tileRange(a, z) {
  const t = (v) => Math.floor(v / TILE_PX), max = 2 ** z - 1, clamp = (v) => Math.max(0, Math.min(max, v));
  return [clamp(t(lon2px(a.w, z))), clamp(t(lon2px(a.e, z))), clamp(t(lat2px(a.n, z))), clamp(t(lat2px(a.s, z)))];
}

/** Bereiche je Zoomstufe: grob über das ganze Satellitengebiet, fein über Mitteleuropa */
export function tileRanges() {
  const out = {};
  for (const z of C.zoomsAll) out[z] = tileRange(SAT.area, z);
  for (const z of C.zoomsFine) out[z] = tileRange(C.fineArea, z);
  return out;
}

/** Alle Kacheln der Bereiche als [{ z, x, y }] */
export function tileList(ranges) {
  const out = [];
  for (const [z, [x0, x1, y0, y1]] of Object.entries(ranges)) {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z: +z, x, y });
  }
  return out;
}

/** WMS-Abfrage einer Kachel zur Zeit t (s) – dieselbe Abfrage wie in der App (satUrl), nur mit festem Gebiet */
export function tileUrl({ z, x, y }, t) {
  const p = (v) => v * TILE_PX;
  const region = { w: px2lon(p(x), z), e: px2lon(p(x + 1), z), n: px2lat(p(y), z), s: px2lat(p(y + 1), z) };
  return satUrl(region, TILE_PX, TILE_PX, t);
}

/** Neueste Uhrzeit (s) des Satellitenbilds */
export async function satTime() {
  const t = satLatestTime(await getText(SAT.caps, { tries: C.tries, timeoutMs: C.timeoutMs }));
  if (!t) throw new Error('Satellit: keine Uhrzeit in den Capabilities');
  return t;
}

/**
 * Kacheln neu holen, wenn es ein neueres Bild gibt.
 * @param dir Ordner des Datenzweigs; prev: bisheriger Eintrag aus meta.json
 * @returns { t, ranges, tiles } – unverändert prev, wenn das Bild dasselbe ist
 */
export async function buildSat(dir, prev) {
  const t = await satTime();
  if (prev?.t === t && existsSync(join(dir, 'sat', String(t)))) return prev;
  const ranges = tileRanges(), list = tileList(ranges), tmp = join(dir, 'sat.neu');
  rmSync(tmp, { recursive: true, force: true });
  const isJpeg = (buf, h) => {
    const type = h.get('content-type') || '';
    if (!type.startsWith('image/jpeg') || buf.length < C.minBytes) throw new Error(`kein Bild (${type}, ${buf.length} B)`);
  };
  let done = 0;
  const started = Date.now();
  await pool(list, C.parallel, async (k) => {
    const { buf } = await get(tileUrl(k, t), { tries: C.tries, timeoutMs: C.timeoutMs, check: isJpeg })
      .catch((e) => { throw new Error(`Satellit: Kachel ${k.z}/${k.x}/${k.y} nach ${done} von ${list.length} – ${e.message.split(': ').at(-1)}`); });
    writeFile(join(tmp, String(k.z), String(k.x), `${k.y}.jpg`), buf);
    if (++done % C.logEvery === 0) console.log(`sat: ${done}/${list.length} Kacheln (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  }).catch((e) => { rmSync(tmp, { recursive: true, force: true }); throw e; });
  const sat = join(dir, 'sat'), keep = new Set([String(prev?.t)]);
  mkdirSync(sat, { recursive: true });
  for (const f of readdirSync(sat)) if (!keep.has(f)) rmSync(join(sat, f), { recursive: true, force: true });
  renameSync(tmp, join(sat, String(t)));
  return { t, ranges, tiles: list.length };
}
