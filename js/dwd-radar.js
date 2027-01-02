// DWD-Radar über Bright Sky (api.brightsky.dev/radar; Datenbasis: Deutscher Wetterdienst) als Radarquelle
// (Schnittstelle RadarSource, js/radar-source.js): Messungen alle 5 min in 1 km und die Vorhersage des DWD bis +2 h.
//
// Geladen wird je Ausschnitt des DWD-Rasters (Karte: sichtbar plus Rand DWD_RADAR.pad, Ort: DWD_RADAR.pointKm
// rundherum), alle Bilder in einer Antwort; danach nur die neuen. Gepackt im Speicher, entpackt wird ein Bild erst,
// wenn eine Kachel es braucht. Die Kacheln mischt js/dwd-grid.js: im DWD-Gebiet DWD, außerhalb RainViewer, am Rand
// fließend; Regen oder Schnee aus RainViewer. Die Vorhersage des DWD fließt über ext() in die Hochrechnung
// (js/nowcast.js): im DWD-Gebiet zählt sie, außerhalb die eigene Hochrechnung aus RainViewer.
// Fällt Bright Sky aus oder ist das neueste Bild zu alt, zeigt die App eine Weile wieder nur RainViewer.
import { fetchJSON } from './api.js';
import { lru } from './util.js';
import { cachedVals, peekTileVals, cpuRun, hurry, decodeQuad, TILE } from './radar-tiles.js';
import { gridBox, boxCells, unpack, boxContains, coverageDist, inCoverage, anyCovered, mixRegion, upscaleTile, fullyDwd, INSIDE } from './dwd-grid.js';
import { pointFromDwd } from './dwd-point.js';
import { berlinRadar } from './berlin.js';
import { frameDue } from './radar-frames.js';
import { BERLIN, BRIGHTSKY_RADAR_URL, DWD_RADAR as D, LIMITS } from './config/sources.js';
import { BERLIN_PACK, TIMEOUT_MS, DWD_POLL, TTL_MIN } from './config/timing.js';
import { RADAR_MAX_AGE_MIN, RADAR_SPAN_MIN } from './config/thresholds.js';
import { MIN_MS } from './time.js';
import { KM_PER_DEG, px2lat, px2lon } from './math.js';

const STEP = D.stepS;
const POLL = Object.freeze({ ...DWD_POLL, stepS: STEP, ttl: TTL_MIN.radarList * MIN_MS });
/** Neue DWD-Bilder fällig? (im 5-min-Takt, Bright Sky braucht einige Minuten: DWD_POLL.grace) */
export const dwdDue = (newest, fetchedAt, now = Date.now()) => frameDue(newest, fetchedAt, now, POLL);

// ---------------- Abdeckung ----------------

let dist = null, distP = null;
/** Abstand zum Rand des DWD-Gebiets je Rasterzelle (km); einmal geladen (js/dwd-coverage.js) */
export function dwdCoverage() {
  return (distP ||= (async () => {
    const { DWD_COVERAGE } = await import('./dwd-coverage.js');
    return (dist = coverageDist(DWD_COVERAGE));
  })().catch((e) => { distP = null; throw e; }));
}
/** Liegt der Ort im DWD-Gebiet? (Abdeckung muss geladen sein, sonst nein; auch für die Quellenzeile) */
export const dwdCovers = (lat, lon) => !!dist && inCoverage(dist, lat, lon);

/** DWD für diesen Ort bzw. Kartenausschnitt (mit Rand nicht zu groß, oder schon geladen) nehmen? Nach einem Ausfall eine
 *  Weile nicht (anyway: trotzdem – für den Hinweis, dass er fehlt). */
export function dwdWants({ view = null, lat, lon, now = Date.now(), anyway = false }) {
  if ((!anyway && now < failedUntil) || !dist) return false;
  if (!view) return dwdCovers(lat, lon);
  // Karte: sobald der Ausschnitt das DWD-Gebiet berührt (auch wenn die Mitte draußen liegt: Übergang am Rand)
  const want = gridBox(view, D.pad), need = gridBox(view);
  return !!need && anyCovered(dist, need) && (dwdHolds(view) || (!!want && boxCells(want) <= D.maxCells));
}

/** Liegt der Kartenausschnitt ganz in einem schon geladenen DWD-Ausschnitt (dann lädt er nichts nach)? */
export function dwdHolds(view) {
  const need = gridBox(view);
  return !!need && stores.some((s) => !s.point && boxContains(s.box, need));
}

/** Reicht der geladene Ausschnitt der Bildliste noch für den Kartenausschnitt? */
export function dwdFits(list, view) {
  const need = gridBox(view);
  return !!need && !!list.store && boxContains(list.store.box, need);
}

// ---------------- Antworten von Bright Sky ----------------

const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');
const floorStep = (t) => Math.floor(t / STEP) * STEP;
export const radarUrl = (box, from, to) =>
  `${BRIGHTSKY_RADAR_URL}?bbox=${box.top},${box.left},${box.bottom},${box.right}&date=${iso(from)}&last_date=${iso(to)}&format=compressed`;

/**
 * Antwort zerlegen: { past: [[t, b64]], fc: [[t, b64]], run } – gemessen, wenn der Lauf („source“, nach dem letzten
 * „::“) die Uhrzeit des Bildes hat; sonst Vorhersage dieses Laufs. Nur Einträge in erwarteter Form.
 */
export function parseRadar(j) {
  const past = [], fc = [];
  let run = 0;
  for (const r of (Array.isArray(j?.radar) ? j.radar : []).slice(0, LIMITS.dwdFrames)) {
    const t = Date.parse(r?.timestamp) / 1000, rt = Date.parse(String(r?.source ?? '').split('::').at(-1)) / 1000, b = r?.precipitation_5;
    if (!Number.isFinite(t) || !Number.isFinite(rt) || t % STEP || typeof b !== 'string' || !b.length || b.length > LIMITS.dwdB64) continue;
    if (rt === t) past.push([t, b]);
    else if (rt < t) { fc.push([t, b]); run = Math.max(run, rt); }
  }
  return { past, fc, run };
}

// ---------------- Ausschnitte im Speicher ----------------

let seq = 0;
const stores = []; // zuletzt benutzt am Ende
const unpacked = lru(D.frames); // `${Ausschnitt}|${Uhrzeit}|p/f` -> Promise<{ box, vals }|null>
let failedUntil = 0;
let failed = false; // letzter Abruf gescheitert (bis einer klappt): Hinweis „DWD-Radar nicht erreichbar“

/** Ist der DWD-Radar gerade nicht erreichbar (der letzte Abruf scheiterte; keine neuen Bilder zählt nicht dazu)? */
export const dwdDown = () => failed;
const fail = (now, unreachable) => { failedUntil = now + DWD_POLL.failMin * MIN_MS; failed = unreachable; };

/** Ausschnitt, der need enthält (zuletzt benutzt nach hinten), sonst ein neuer mit want; fcMin: Vorhersage so weit (min);
 *  point: nur für „Regen in X Minuten“ (weniger Vergangenheit, DWD_RADAR.pointPastMin – der Karte genügt das nicht) */
function storeFor(need, want, fcMin, point) {
  let st = stores.find((s) => (point || !s.point) && boxContains(s.box, need));
  if (st) stores.splice(stores.indexOf(st), 1);
  else st = { id: ++seq, box: want, point, past: new Map(), fc: new Map(), fcRun: 0, fcMin, at: 0, pending: null, fcPending: null };
  if (fcMin > st.fcMin) { st.fcMin = fcMin; st.fcRun = 0; } // ein Ort braucht weiter voraus als die Karte
  stores.push(st);
  if (stores.length > D.stores) stores.shift();
  return st;
}
const newestOf = (st) => Math.max(0, ...st.past.keys());

/** Neue Messungen laden (beim ersten Mal DWD_RADAR.pastMin zurück). Für einen Ort die Vorhersage in derselben Antwort:
 *  „Regen in X Minuten“ braucht beides und wartet so nur auf einen Abruf */
function refresh(st, now) {
  return (st.pending ||= (async () => {
    const newest = newestOf(st), to = floorStep(now), pastS = (st.point ? D.pointPastMin : D.pastMin) * 60;
    const from = newest ? newest + STEP : floorStep(now - pastS);
    if (from <= to) {
      const { past, fc } = parseRadar(await fetchJSON(radarUrl(st.box, from, st.point ? to + st.fcMin * 60 : to), { timeout: TIMEOUT_MS.dwdRadar }));
      for (const [t, b] of past) st.past.set(t, b);
      for (const t of st.past.keys()) if (t < to - pastS) st.past.delete(t);
      if (st.point && fc.length) { st.fc = new Map(fc); st.fcRun = newestOf(st); }
    }
    st.at = Date.now();
  })().finally(() => { st.pending = null; }));
}

/** Vorhersage des DWD ab dem neuesten Bild (einmal je Lauf) */
function loadForecast(st) {
  const t0 = newestOf(st);
  if (!t0 || st.fcRun >= t0) return Promise.resolve(st);
  return (st.fcPending ||= fetchJSON(radarUrl(st.box, t0 + STEP, t0 + st.fcMin * 60), { timeout: TIMEOUT_MS.dwdRadar })
    .then((j) => { const { fc } = parseRadar(j); st.fc = new Map(fc); st.fcRun = t0; return st; })
    .finally(() => { st.fcPending = null; }));
}

/** Entpacktes Bild (gemessen 'p' oder Vorhersage 'f') zur Uhrzeit t, sonst null */
function frameOf(st, t, kind) {
  const b = (kind === 'p' ? st.past : st.fc).get(t);
  if (!b) return Promise.resolve(null);
  const key = `${st.id}|${t}|${kind}${kind === 'f' ? st.fcRun : ''}`;
  return unpacked.get(key) ?? unpacked.set(key, unpack(b, st.box).catch(() => null));
}

// ---------------- Radarquelle ----------------

/**
 * Bildliste für einen Kartenausschnitt (view { s, w, n, e }, Rand pad) bzw. einen Ort (lat/lon, ohne view).
 * rv: Bildliste von RainViewer (für außerhalb und Schnee; auch als Promise, dann lädt beides zugleich) mit ihrer Quelle rvSrc. Fehler werden geworfen.
 * @returns { src, past:[{ time, path }], at, store, rv, rvSrc }
 */
export async function dwdFrames({ view = null, lat, lon, rv = null, rvSrc = null, now = Date.now() }) {
  if (now < failedUntil) throw new Error('DWD-Radar vorübergehend nicht verfügbar');
  await dwdCoverage();
  const km = D.pointKm, dLat = km / KM_PER_DEG, dLon = km / (KM_PER_DEG * Math.cos((lat * Math.PI) / 180));
  // Karte: gebraucht wird der sichtbare Ausschnitt, geladen mit Rand (so lädt leichtes Verschieben/Zoomen nichts nach)
  const area = view || { s: lat - dLat, n: lat + dLat, w: lon - dLon, e: lon + dLon };
  const need = gridBox(area), want = view ? gridBox(area, D.pad) : need;
  if (!need || (boxCells(want) > D.maxCells && !stores.some((s) => !s.point && boxContains(s.box, need)))) throw new Error('Ausschnitt zu groß für das DWD-Radar');
  const st = storeFor(need, want, view ? RADAR_SPAN_MIN : D.fcMin, !view);
  try {
    if (dwdDue(newestOf(st) || null, st.at, now)) await refresh(st, now / 1000);
    loadForecast(st).catch(() => {}); // gleich mitladen: die Hochrechnung braucht sie (ext), so wartet sie nicht darauf
  } catch (e) {
    if (!(now / 1000 - newestOf(st) < RADAR_MAX_AGE_MIN * 60)) { fail(now, true); throw e; }
  }
  const past = [...st.past.keys()].sort((a, b) => a - b).map((time) => ({ time, path: 'd' + time }));
  if (!past.length || now / 1000 - past.at(-1).time > RADAR_MAX_AGE_MIN * 60) {
    fail(now, false);
    throw new Error('keine aktuellen DWD-Radarbilder');
  }
  failed = false;
  return { src: dwdSource, past, at: st.at, store: st, rv: await rv, rvSrc };
}

/** Kodierte RainViewer-Kachel zur Uhrzeit t (letztes Bild davor; t = Infinity: neuestes), D.rvCoarser Stufen gröber
 *  geladen und auf Zoom z vergrößert */
async function rvTile(list, t, z, x, y, urgent = false, alive = null) {
  const rv = list.rv, src = list.rvSrc;
  if (!rv?.past?.length || !src) return null;
  const p = [...rv.past].reverse().find((f) => f.time <= t) || rv.past[0];
  const zr = Math.max(0, Math.min(z, src.maxZoom) - D.rvCoarser), k = 2 ** (z - zr);
  const vals = await src.load(rv, p.path, zr, Math.floor(x / k), Math.floor(y / k), urgent, alive);
  return vals && upscaleTile(vals, zr, z, x, y);
}

/** Vorarbeit für das neueste DWD-Bild im Bereich { z, tx0, ty0, nx, ny }, während es noch lädt: die RainViewer-Kacheln
 *  (Regen oder Schnee) holen. rv: Bildliste von RainViewer, rvSrc: ihre Quelle */
export async function warmDwd(rv, rvSrc, { z, tx0, ty0, nx, ny }, now = Date.now()) {
  await dwdCoverage();
  const soon = floorStep(now / 1000 - POLL.grace); // Uhrzeit, die das neueste Bild haben dürfte
  for (let j = ty0; j < ty0 + ny; j++) for (let i = tx0; i < tx0 + nx; i++) {
    const all = fullyDwd(dist, z, i * TILE, j * TILE, TILE, TILE);
    rvTile({ rv, rvSrc }, all ? Infinity : soon, z, i, j, true).catch(() => {});
  }
}

/** „Regen in X Minuten“ auf kurzem Weg (js/dwd-point.js) aus der Bildliste list: { t0, steps, near } oder null, wenn er nicht reicht */
async function dwdPoint(list, lat, lon, leads, urgent = false) {
  const st = list.store, t0 = list.past.at(-1).time;
  await loadForecast(st);
  const r = await pointFromDwd({ lat, lon, leads, dist, frameAt: (lead) => frameOf(st, t0 + lead * 60, lead > 0 ? 'f' : 'p'),
    rvTile: (z, x, y) => rvTile(list, Infinity, z, x, y, urgent).catch(() => null) });
  return r && { t0, ...r };
}

/** Dasselbe für einen Ort in Berlin aus dem Vorrat des Servers (js/berlin.js); null, wenn der nichts Neueres als than (s) hat */
export async function berlinPoint(lat, lon, leads, than = 0) {
  const got = await berlinRadar(lat, lon);
  if (!got) return null;
  const { past, fc } = parseRadar(got.radar), [t0, now] = past.at(-1) ?? [0, null], ahead = new Map(fc), age = Date.now() / 1000 - t0;
  if (!(t0 > than) || age > BERLIN_PACK.rainMin * 60) return null;
  let quad = null; // erst entpacken, wenn es gebraucht wird
  const r = await pointFromDwd({ lat, lon, leads, dist: INSIDE,
    frameAt: async (lead) => { const b = lead > 0 ? ahead.get(t0 + lead * 60) : now; return b ? unpack(b, BERLIN.box) : null; },
    rvTile: async (z, x, y) => { const v = (await (quad ??= decodeQuad(got.snow, BERLIN.snow)))(z - 1, x >> 1, y >> 1); return v && upscaleTile(v, z - 1, z, x, y); } });
  return r && { t0, ...r };
}

/** Vorhersage des DWD für ein Rechteck der Hochrechnung; an Kacheln ausgerichtet Kachel für Kachel (je ein Schritt in
 *  der Warteschlange, cpuRun; die gemerkte Geometrie teilt sie sich mit den Kacheln der Karte) */
async function mixExt(r, frame, urgent = false) {
  const T = TILE, { W, H } = r;
  if (r.px0 % T || r.py0 % T || W % T || H % T) return cpuRun(() => mixRegion({ ...r, frame, dist, ext: true }), { urgent });
  const vals = new Uint8Array(W * H), w = new Uint8Array(W * H), jobs = [];
  for (let ty = 0; ty < H; ty += T) for (let tx = 0; tx < W; tx += T) jobs.push(cpuRun(() => {
    const part = mixRegion({ z: r.z, px0: r.px0 + tx, py0: r.py0 + ty, W: T, H: T, frame, dist, ext: true });
    for (let y = 0; y < T; y++) {
      const o = (ty + y) * W + tx;
      vals.set(part.vals.subarray(y * T, (y + 1) * T), o); w.set(part.w.subarray(y * T, (y + 1) * T), o);
    }
  }, { urgent }));
  await Promise.all(jobs);
  return { vals, w };
}

/**
 * Liegt die Kachel samt Nachbarzellen ganz im Ausschnitt des Speichers? Dann rechnet sie in jedem Ausschnitt, der sie
 * enthält, gleich – ihr Schlüssel gilt über Ausschnitte hinweg (nach Verschieben oder Zoomen nichts neu rechnen)
 */
function tileInside(st, z, x, y) {
  const k = `${z}/${x}/${y}`, memo = (st.inside ||= new Map());
  let v = memo.get(k);
  if (v === undefined) {
    const b = gridBox({ n: px2lat(y * TILE, z), s: px2lat((y + 1) * TILE, z), w: px2lon(x * TILE, z), e: px2lon((x + 1) * TILE, z) });
    memo.set(k, (v = !!b && boxContains(st.box, b)));
  }
  return v;
}

/** @type RadarSource – DWD über Bright Sky, außerhalb RainViewer (Liste aus dwdFrames) */
export const dwdSource = Object.freeze({
  id: 'dwd', name: 'DWD', stepS: STEP, maxZoom: D.maxZoom,
  due: (list, now = Date.now()) => dwdDue(list.past.at(-1)?.time ?? null, list.at, now),
  key: (list, path, z, x, y) => `dwd:${tileInside(list.store, z, x, y) ? '' : list.store.id}:${path}/${z}/${x}/${y}`,
  load(list, path, z, x, y, urgent = false, alive = null) {
    const key = dwdSource.key(list, path, z, x, y), t = +path.slice(1);
    // ganz im DWD-Gebiet zählt von RainViewer nur Regen/Schnee: neuestes Bild für alle Zeiten (schont RainViewers
    // Abrufgrenze, js/radar-tiles.js: TILE_RATE); am Rand und außerhalb das Bild zur selben Zeit (gemischte Regenstärke)
    let rvP = null;
    const rvFor = () => (rvP ||= rvTile(list, fullyDwd(dist, z, x * TILE, y * TILE, TILE, TILE) ? Infinity : t, z, x, y, urgent, alive));
    // schon angefragt: den eigenen Bedarf an der RainViewer-Kachel anmelden (und eilig vorziehen)
    if (!peekTileVals(key)) { if (urgent) hurry(key); rvFor().catch(() => {}); }
    return cachedVals(key, async () => {
      const st = list.store;
      const [frame, rv] = await Promise.all([frameOf(st, t, 'p'), rvFor()]);
      // RainViewer-Abruf verfallen (keiner braucht die Kachel mehr): nicht ohne ihn mischen und merken
      if (!rv && alive && !alive()) return null;
      const stale = fullyDwd(dist, z, x * TILE, y * TILE, TILE, TILE);
      return cpuRun(() => mixRegion({ z, px0: x * TILE, py0: y * TILE, W: TILE, H: TILE, frame, dist, rv, stale }), { key, urgent });
    });
  },
  point: dwdPoint,
  /** Vorhersage des DWD für die Hochrechnung: (lead, { z, px0, py0, W, H }) -> { vals, w } oder null (js/nowcast.js);
   *  urgent: für die sichtbare Ansicht (vor dem Vorladen rechnen).
   *  alone(r, leads): Zählt im Rechteck r zu allen Vorlaufzeiten allein diese Vorhersage (überall volles Gewicht)? */
  ext(list, urgent = false) {
    const st = list.store, t0 = list.past.at(-1).time;
    const at = (lead) => t0 + lead * 60;
    const ext = async (lead, r) => {
      await loadForecast(st);
      const frame = await frameOf(st, at(lead), 'f');
      return frame && mixExt(r, frame, urgent);
    };
    ext.alone = async (r, leads) => {
      if (!fullyDwd(dist, r.z, r.px0, r.py0, r.W, r.H)) return false;
      await loadForecast(st);
      return leads.every((lead) => lead <= 0 || st.fc.has(at(lead)));
    };
    return ext;
  },
});
