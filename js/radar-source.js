// Gemeinsame Radarquelle für die Radar-Ansicht (js/radar.js) und „Regen in X Minuten“ (js/rain-soon.js):
// die Liste der Radarbilder wird einmal geladen und von allen genutzt (auch beim Vorladen mehrerer Orte),
// laufende Abrufe werden geteilt. Die Kacheln selbst lädt js/radar-tiles.js (mit Cache).
//
// Schnittstelle RadarSource – alles, was die App über einen Radardienst wissen muss: RainViewer (weltweit, hier)
// und DWD über Bright Sky (js/dwd-radar.js, im DWD-Gebiet; mischt am Rand und außerhalb RainViewer bei).
// Welche gilt, entscheidet radarList je Kartenausschnitt bzw. Ort; jede Bildliste nennt ihre Quelle (list.src).
//   id, name       Kennung und Quellenangabe
//   stepS          Takt der Bilder (s)
//   maxZoom        höchste Kachelstufe, die die Quelle liefert
//   due(list)      Bildliste neu laden? (im Takt der Quelle, js/radar-frames.js: frameDue)
//   key(list, path, z, x, y)   Schlüssel einer Kachel im Zwischenspeicher (js/radar-tiles.js)
//   load(list, path, z, x, y, urgent)  Promise<kodierte dBZ-Kachel|null> (js/radar-tiles.js: enc), Schnee im obersten Bit;
//                    urgent: die Karte zeigt sie jetzt (vor dem Vorladen rechnen)
//   ext(list, urgent)  nur DWD: Vorhersage des DWD für die Hochrechnung (js/nowcast.js)
//   point(list, lat, lon, leads, urgent)  nur DWD: „Regen in X Minuten“ auf kurzem Weg (js/dwd-point.js) oder null
//   coverageZoom, coverageUrl(list, z, x, y)  nur RainViewer: Abdeckungskarte, durchsichtig = Radar vorhanden
//   coarse(list, path, z, x, y)  nur RainViewer: grobe Fassung aus der Kachel eine Stufe tiefer (synchron) oder null
//   fetches(list, path, z, x, y)  nur RainViewer: Adresse, die load abrufen müsste, oder null (liegt vor)
import { fetchJSON } from './api.js';
import { decodeRGBA, loadDbzTile, loadQuarter, peekTileVals, cachedVals, pruneTileStore, coarseKey, coarseQuarter, quarterDry } from './radar-tiles.js';
import { frameDue } from './radar-frames.js';
import { dwdFrames, dwdCoverage, dwdWants, dwdHolds, dwdFits, dwdDue, dwdDown } from './dwd-radar.js';
import { RV_URL, RV_DEFAULT_HOST, RV_STEP_S as RV_STEP, RV_TILE, TILE_PX, LIMITS, RV_COVERAGE_ZOOM, DWD_RADAR } from './config/sources.js';
import { TTL_MIN, RV_POLL, TIMEOUT_MS } from './config/timing.js';
import { MIN_MS } from './time.js';

// Antwortfelder nur in erwarteter Form übernehmen (Kacheln nur von RainViewer)
export const RV_HOST = /^https:\/\/([a-z0-9-]+\.)*rainviewer\.com$/;
export const RV_PATH = new RegExp(`^/[\\w/.-]{1,${LIMITS.rvPath}}$`);
/** Kachel im Farbschema aus RV_TILE (radar-tiles.js rechnet Regen- und Schneefarben zurück); size: Pixel je Seite */
const { scheme, smooth, snow } = RV_TILE;
export const rvTileUrl = (host, path, z, x, y, size = TILE_PX) => `${host}${path}/${size}/${z}/${x}/${y}/${scheme}/${smooth}_${snow}.png`;

/** Kachel aus ihren vier schon geladenen Kindern eine Zoomstufe höher (jedes zweite Pixel), sonst null */
function fromChildren(l, path, z, x, y) {
  const kids = [0, 1, 2, 3].map((q) => peekTileVals(rvTileUrl(l.host, path, z + 1, 2 * x + (q & 1), 2 * y + (q >> 1))));
  if (kids.some((k) => !k)) return null;
  const T = TILE_PX, H = T / 2, out = new Uint8Array(T * T);
  kids.forEach((k, q) => {
    const ox = (q & 1) * H, oy = (q >> 1) * H;
    for (let j = 0; j < H; j++) for (let i = 0; i < H; i++) out[(oy + j) * T + ox + i] = k[2 * j * T + 2 * i];
  });
  return out;
}

/** Die Kachel eine Zoomstufe tiefer, die (z, x, y) enthält, falls geladen; q: welches Viertel */
function parentOf(l, path, z, x, y) {
  const vals = z >= 1 ? peekTileVals(rvTileUrl(l.host, path, z - 1, x >> 1, y >> 1)) : null;
  return vals && { vals, q: (x & 1) + 2 * (y & 1) };
}
/** Grobe Fassung (radar-tiles.js: coarseQuarter) aus der geladenen Kachel eine Stufe tiefer, sonst null */
function rvCoarse(l, path, z, x, y) {
  const key = coarseKey(rvTileUrl(l.host, path, z, x, y)), have = peekTileVals(key);
  if (have) return have;
  const p = parentOf(l, path, z, x, y);
  if (!p) return null;
  const vals = coarseQuarter(p.vals, p.q);
  cachedVals(key, () => vals);
  return vals;
}
/** Ganz trocken laut der Kachel eine Stufe tiefer (dann auch fein trocken: kein Abruf nötig) */
const rvDry = (l, path, z, x, y) => { const p = parentOf(l, path, z, x, y); return !!p && quarterDry(p.vals, p.q); };
const kidsLoaded = (l, path, z, x, y) => [0, 1, 2, 3].every((q) => peekTileVals(rvTileUrl(l.host, path, z + 1, 2 * x + (q & 1), 2 * y + (q >> 1))));
/** Adresse, die rvLoad für diese Kachel abrufen müsste, oder null (geladen, aus Kindern, trocken) */
function rvFetches(l, path, z, x, y) {
  const url = rvTileUrl(l.host, path, z, x, y);
  if (peekTileVals(url) || kidsLoaded(l, path, z, x, y) || rvDry(l, path, z, x, y)) return null;
  return RV_TILE.quad && z >= 1 ? rvTileUrl(l.host, path, z - 1, x >> 1, y >> 1, 2 * TILE_PX) : url;
}

/**
 * Kodierte RainViewer-Kachel. Mit RV_TILE.quad als Viertel der großen Kachel eine Zoomstufe tiefer (doppelte Größe,
 * gleich fein): ein Abruf für vier Kacheln – so reicht die Abrufgrenze (TILE_RATE) für Hochrechnung und Vorladen.
 * Liegen die vier Kinder eine Stufe höher schon vor (Herauszoomen), daraus ohne Abruf; ist sie laut der Kachel eine
 * Stufe tiefer ganz trocken („grob zuerst“ hat sie geladen), ebenso.
 */
function rvLoad(l, path, z, x, y, urgent = false, alive = null) {
  const url = rvTileUrl(l.host, path, z, x, y);
  if (!peekTileVals(url)) {
    const kids = fromChildren(l, path, z, x, y);
    if (kids) return cachedVals(url, () => kids);
    if (rvDry(l, path, z, x, y)) return cachedVals(url, () => new Uint8Array(TILE_PX * TILE_PX));
  }
  if (!RV_TILE.quad || z < 1) return loadDbzTile(url, decodeRGBA, urgent, alive);
  const bx = x >> 1, by = y >> 1;
  const keys = [0, 1, 2, 3].map((q) => rvTileUrl(l.host, path, z, 2 * bx + (q & 1), 2 * by + (q >> 1)));
  return loadQuarter(rvTileUrl(l.host, path, z - 1, bx, by, 2 * TILE_PX), keys, (x & 1) + 2 * (y & 1), decodeRGBA, urgent, alive);
}

const RV_TTL = TTL_MIN.radarList * MIN_MS; // Radarliste höchstens so alt
// RainViewer liefert alle RV_STEP s ein Bild, meist schon unter einer Minute nach seiner Uhrzeit (js/config/timing.js: RV_POLL)

const RV_POLL_ALL = Object.freeze({ ...RV_POLL, stepS: RV_STEP, ttl: RV_TTL });
/** Radarliste von RainViewer neu laden? (js/radar-frames.js: frameDue, im 10-min-Takt) */
export const radarDue = (newest, fetchedAt, now = Date.now()) => frameDue(newest, fetchedAt, now, RV_POLL_ALL);

/** Neues Bild der Quelle id ('dwd' oder RainViewer) fällig? newest: neuestes Bild (s), fetchedAt: zuletzt nachgesehen (ms) */
export const sourceDue = (id, newest, fetchedAt, now = Date.now()) => (id === 'dwd' ? dwdDue : radarDue)(newest, fetchedAt, now);

let list = null;     // { host, past:[{ time, path }], at }
let pending = null;

/** Muss die gemeinsame Liste neu geladen werden? */
const radarListDue = () => !list || radarDue(list.past.at(-1)?.time, list.at);

/**
 * Radarliste { host, past, at } – aus dem Speicher, solange laut radarDue kein neues Bild fällig ist,
 * sonst neu geladen. past enthält nur gültige Einträge (kann leer sein). Fehler werden geworfen.
 */
function getRadarList() {
  if (!radarListDue()) return Promise.resolve(list);
  return (pending ||= fetchJSON(RV_URL, { timeout: TIMEOUT_MS.radarList })
    .then((j) => {
      const raw = j?.radar?.past;
      // nach Uhrzeit geordnet (das neueste Bild ist überall das letzte)
      const past = (Array.isArray(raw) ? raw : []).filter((f) => RV_PATH.test(f?.path) && Number.isFinite(f.time)).sort((a, b) => a.time - b.time);
      const res = { src: rainViewer, host: RV_HOST.test(j?.host) ? j.host : RV_DEFAULT_HOST, past, at: Date.now() };
      // leere Liste nicht merken (beim nächsten Mal gleich wieder fragen); abgelegte Kacheln älterer Bilder löschen
      if (past.length) { list = res; pruneTileStore(past.map((f) => f.path)); }
      return res;
    })
    .finally(() => { pending = null; }));
}

/** RainViewer-Abdeckung: Kachel, die außerhalb der Radarreichweite schwarz ist */
export const coverageUrl = (host, z, x, y) => `${host}/v2/coverage/0/${TILE_PX}/${z}/${x}/${y}/0/0_0.png`;

/** @type RadarSource – RainViewer (weltweit, Farbschema RV_TILE, js/rv-palette.js) */
const rainViewer = Object.freeze({
  id: 'rainviewer', name: 'RainViewer', stepS: RV_STEP, maxZoom: RV_TILE.maxZoom,
  frames: getRadarList,
  due: (l, now = Date.now()) => radarDue(l.past.at(-1)?.time, l.at, now),
  key: (l, path, z, x, y) => rvTileUrl(l.host, path, z, x, y),
  load: rvLoad,
  coarse: rvCoarse,
  fetches: rvFetches,
  coverageZoom: RV_COVERAGE_ZOOM,
  coverageUrl: (l, z, x, y) => coverageUrl(l.host, z, x, y),
});

/** Die weltweite Radarquelle (Abdeckungskarte, außerhalb des DWD-Gebiets) */
export const RADAR = rainViewer;

/**
 * Die Quelle für einen Ort bzw. Kartenausschnitt: DWD (Karte erst ab DWD_RADAR.minZoom; herausgezoomt bis
 * DWD_RADAR.keepZoom, solange der geladene Ausschnitt reicht), sonst RainViewer
 */
const dwdFor = ({ view = null, zoom = null, ...o }, anyway = false) =>
  (!view || zoom >= DWD_RADAR.minZoom || (zoom >= DWD_RADAR.keepZoom && dwdHolds(view))) && dwdWants({ view, ...o, anyway });

/** Gehörte zum Ausschnitt q der DWD-Radar, und er ist gerade nicht erreichbar (dann zeigt die Karte RainViewer)? */
export const dwdMissing = (q) => dwdDown() && dwdFor(q, true);

/**
 * Bildliste der passenden Quelle (js/dwd-radar.js: DWD über Bright Sky, wo er misst; sonst RainViewer).
 * Karte: view { s, w, n, e } und zoom (DWD ab DWD_RADAR.minZoom, wenn der Ausschnitt das DWD-Gebiet berührt); Ort: lat/lon.
 * Fällt der DWD aus, RainViewer. Die Liste nennt ihre Quelle (list.src: due, key, load, ext, stepS, maxZoom).
 */
export async function radarList(q) {
  const rv = getRadarList().catch((e) => ({ error: e }));
  try {
    await dwdCoverage();
    // DWD-Bilder und RainViewer-Liste zugleich abrufen
    if (dwdFor(q)) return await dwdFrames({ view: q.view, lat: q.lat, lon: q.lon, rv: rv.then((r) => (r.error ? null : r)), rvSrc: rainViewer });
  } catch { /* weiter mit RainViewer */ }
  const r = await rv;
  if (r.error) throw r.error;
  return r;
}

/** Passt die Bildliste noch zum Kartenausschnitt (gleiche Quelle, DWD-Ausschnitt reicht)? Sonst radarList neu fragen. */
export function radarListFits(list, q) {
  const dwd = dwdFor(q);
  return list.src.id === 'dwd' ? dwd && dwdFits(list, q.view) : !dwd;
}

/** Kennung der Bildliste: Quelle und (beim DWD) geladener Ausschnitt – wechselt sie, gelten Kacheln und Hochrechnung nicht mehr */
export const radarListKey = (list) => (list ? `${list.src.id}:${list.store?.id ?? ''}` : '');
