// Radar bereitlegen: Bildliste, Kacheln der Messungen und Hochrechnung laden, bevor man sie braucht – solange das Radar zu ist
// (prepare) und vor dem Abspielen (warmTiles).
import { isOffline } from './util.js';
import { nowcastZoom, nowcastRegion } from './nowcast.js';
import { lon2px, lat2px, px2lon, px2lat } from './math.js';
import { radarListKey } from './radar-source.js';
import { TILE, prepaintTile, tileBudget, tileStored, favorTile } from './radar-tiles.js';
import { fromServer } from './europe-tiles.js';
import { radarFrames } from './radar-frames.js';
import { satPrefetch } from './radar-satellite.js';
import { storage } from './state.js';
import { PRELOAD_MS } from './config/timing.js';
import { RADAR_MAP as RM } from './config/display.js';

/** Größe der Karte (px): zuletzt gemessen (beim Öffnen gespeichert), sonst das Fenster ohne Zeitleiste und Tableiste */
function mapSize() {
  const m = storage.read('mapSize', null);
  const ok = Array.isArray(m) && m.length === 2 && m.every((v) => Number.isFinite(v) && v > 0);
  const w = window.innerWidth, h = Math.max(1, window.innerHeight - RM.chromePx);
  return ok ? [Math.min(m[0], w), Math.min(m[1], h)] : [w, h];
}

/** Leerlauf abwarten (höchstens PRELOAD_MS.paintIdle): Malen im Hintergrund stört Wischen und Zeichnen nicht */
const idle = () => new Promise((res) => (typeof requestIdleCallback === 'function'
  ? requestIdleCallback(() => res(), { timeout: PRELOAD_MS.paintIdle }) : setTimeout(res, 0)));

/** Kachelquelle eines Bildes der Bildliste (wie die Kachelebenen der Karte) */
const frameTiles = (list, path, alive = null) => ({
  key: (z, x, y) => list.src.key(list, path, z, x, y), load: (z, x, y) => list.src.load(list, path, z, x, y, false, alive),
});

/** Abrufe für Kachelgruppen [{ paths, z, xy }] (gemeinsame zählen einmal), ohne die im eigenen Speicher und vom eigenen Server; host: Server */
async function fetchCount(list, groups) {
  const urls = new Set();
  for (const { paths, z, xy } of groups) for (const p of paths) for (const [x, y] of xy) { const u = list.src.fetches(list, p, z, x, y); if (u && !fromServer(u)) urls.add(u); }
  const stored = await Promise.all([...urls].map(tileStored));
  return { n: stored.filter((s) => !s).length, host: urls.size ? new URL([...urls][0]).host : '' };
}
/** Kacheln der Hochrechnung für den Ausschnitt q, gebaut für zoom (js/nowcast.js: nowcastRegion) */
function nowcastTiles(list, q, zoom) {
  const r = nowcastRegion(list.past, q.view, zoom), n = 2 ** r.z, xy = [];
  for (let j = 0; j < r.ny; j++) for (let i = 0; i < r.nx; i++) if (r.ty0 + j >= 0 && r.ty0 + j < n) xy.push([(((r.tx0 + i) % n) + n) % n, r.ty0 + j]);
  return { paths: [list.past.at(-1).path, ...r.pairs.map((p) => p.path)], z: r.z, xy };
}
/** „Grob zuerst“ (nur RainViewer: src.coarse)? Wenn die feinen Kacheln (Messbilder und Hochrechnung) mehr Abrufe
 *  brauchen, als das Vorladen jetzt sofort darf (js/radar-tiles.js: tileBudget): Das Kontingent wird nur nach und nach
 *  wieder frei (so, wie die Abrufe der letzten Minute kamen) – mit den groben läuft der ganze Film viel früher */
async function coarseFirst(list, q, frames, z, xy) {
  if (!list.src.coarse || z < 1) return false;
  const fine = await fetchCount(list, [{ paths: frames.map((f) => f.path), z, xy }, ...(list.past.length >= 2 ? [nowcastTiles(list, q, q.zoom)] : [])]);
  return fine.n > tileBudget(fine.host);
}

/**
 * @param st        Zustand der Karte (js/radar-state.js)
 * @param o.nc      Hochrechnung (js/radar-nowcast.js)
 * @param o.query   () => Ausschnitt der Karte, null ohne Karte
 * @param o.listDue (q) => Bildliste neu holen?
 * @param o.needList (q) => Promise – Bildliste holen, wenn nötig
 */
export function createPreload(st, { nc, query, listDue, needList }) {
  /** Ausschnitt, mit dem das Radar für den Ort öffnen wird: wie zuletzt, wenn die Karte schon dort war; sonst Mitte am Ort,
   *  Zoom RM.zoom, so groß wie die Karte (vor dem ersten Öffnen: das Fenster – eher etwas mehr als nötig) */
  function expectedQuery(p) {
    if (st.centered && st.centered.lat === p.lat && st.centered.lon === p.lon) { const q = query(); if (q) return q; }
    const [w, h] = mapSize();
    const z = RM.zoom, cx = lon2px(p.lon, z), cy = lat2px(p.lat, z);
    return { view: { s: px2lat(cy + h / 2, z), n: px2lat(cy - h / 2, z), w: px2lon(cx - w / 2, z), e: px2lon(cx + w / 2, z) }, zoom: z, lat: p.lat, lon: p.lon };
  }

  /** Kacheln aller gemessenen Bilder der Zeitleiste für den Ausschnitt q laden und vorab malen (wie die Karte sie zeigt).
   *  Ab from (so läuft der Film weiter), sonst Ältestes zuerst.
   *  Reicht die Abrufgrenze nicht für alle (weiter Ausschnitt), erst alle Bilder grob (src.coarse: eine Zoomstufe tiefer,
   *  ein Abruf für viermal so viel Fläche) – der Film läuft damit schon; die feinen ersetzen sie nach und nach, ganz
   *  trockene braucht es dann nicht. then: sobald das erste Bild geladen ist bzw. alle grob (dann darf anderes, z. B. die
   *  Hochrechnung, mitladen) – steht der Film schon dahinter (from), gleich; nach „grob zuerst“ noch einmal, wenn alle
   *  fein geladen sind (Hochrechnung jetzt fein) */
  async function warmTiles(list, q, still = () => true, then = null, from = 0) {
    const { src } = list, v = q.view;
    const z = Math.min(src.maxZoom, Math.max(RM.minZoom, Math.round(q.zoom))), n = 2 ** z;
    const x0 = Math.floor(lon2px(v.w, z) / TILE), x1 = Math.floor(lon2px(v.e, z) / TILE);
    const y0 = Math.max(0, Math.floor(lat2px(v.n, z) / TILE)), y1 = Math.min(n - 1, Math.floor(lat2px(v.s, z) / TILE));
    const xy = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) xy.push([((x % n) + n) % n, y]);
    const { frames } = radarFrames(list.past, { now: Math.floor(Date.now() / 1000), stepS: src.stepS });
    // ab dem Bild zur Zeit from (so läuft der Film weiter), die älteren danach
    const radar = frames.filter((fr) => fr.kind === 'radar'), i0 = Math.max(0, radar.findIndex((fr) => fr.t >= from));
    const order = [...radar.slice(i0), ...radar.slice(0, i0)];
    const coarse = await coarseFirst(list, q, order, z, xy);
    if (!still()) return false;
    nc.coarseZoom = coarse ? nowcastZoom(q.zoom) : -1;
    // steht der Film schon in der Hochrechnung, sie zuerst
    let ncDue = !(from > (radar.at(-1)?.t ?? Infinity));
    if (!ncDue) then?.();
    if (coarse) {
      const up = [...new Map(xy.map(([x, y]) => [`${x >> 1}:${y >> 1}`, [x >> 1, y >> 1]])).values()]; // eine Stufe tiefer
      // alle zugleich anmelden: sie gehen in dieser Reihenfolge vor allen anderen Abrufen (js/radar-tiles.js: favorTile)
      await Promise.all(order.flatMap((f) => {
        const tiles = frameTiles(list, f.path, still);
        return up.map(([x, y]) => {
          const url = src.fetches(list, f.path, z - 1, x, y);
          if (url) favorTile(url);
          return tiles.load(z - 1, x, y);
        });
      }));
      if (!still()) return false;
      if (ncDue) then?.();
      ncDue = false;
    }
    let paint = true;
    for (const f of order) {
      if (!still()) return false;
      const tiles = frameTiles(list, f.path, still); // abgelöstes Vorladen: noch wartende Abrufe verfallen
      await Promise.all(xy.map(([x, y]) => tiles.load(z, x, y))); // Fehler liefern null (js/radar-tiles.js)
      if (ncDue) then?.();
      ncDue = false;
      for (const [x, y] of paint ? xy : []) {
        if (!still()) return false;
        await idle();
        if (!(await prepaintTile(tiles, z, x, y).catch(() => true))) paint = false; // Speicher voll: nur noch laden
      }
    }
    if (coarse) nc.coarseZoom = -1;
    if (coarse || ncDue) then?.(); // Hochrechnung jetzt fein bzw. keine Messbilder
    return true;
  }

  let prepRun = 0, prepAt = '', prepDone = ''; // laufendes Vorladen: Ort; fertig: Bildliste und Ort
  /**
   * Radar für den gewählten Ort bereitlegen, solange das Radar zu ist: Bildliste, Hochrechnung samt aller Bilder und die
   * Kacheln der Messungen (-RADAR_PAST_MIN … +RADAR_SPAN_MIN). Öffnet man das Radar danach, läuft Abspielen sofort.
   * Mehrfach aufrufbar (js/app.js: bei Ortswechsel und regelmäßig): tut nur etwas, wenn ein neues Bild fällig ist
   * oder der Ort gewechselt hat. Kein Vorladen offline, mit Datensparmodus oder im Modus „Bis morgen“.
   * ncAfter: () => Promise – die Hochrechnung erst danach anstoßen (js/app.js: erst „Regen in X Minuten“ für Heute)
   */
  function prepare(p, { ncAfter = null } = {}) {
    if (!p || st.visible || st.mode !== 'radar' || isOffline() || navigator.connection?.saveData === true) return;
    const q = expectedQuery(p);
    const at = `${p.lat},${p.lon}`, key = (l) => `${radarListKey(l)}|${l?.past.at(-1)?.time}|${at}`;
    // läuft schon für diesen Ort, oder alles liegt bereit; ein anderer Ort löst ein laufendes Vorladen ab
    if (prepAt === at || (st.rv && !listDue(q) && nc.covers(q) && prepDone === key(st.rv))) return;
    const run = ++prepRun, still = () => run === prepRun;
    prepAt = at;
    if (st.layers.cloud) idle().then(satPrefetch); // Wolken an: neueste Uhrzeit des Satellitenbilds schon bereit
    (async () => {
      await needList(q);
      if (!st.rv || !still()) return;
      if (nc.pending) await nc.pending.catch(() => {}); // läuft noch eine für einen anderen Ausschnitt: abwarten
      if (!still()) return;
      // Messbilder (Kacheln laden und malen), ab dem ersten zugleich die Hochrechnung (rechnet meist im Web Worker): der
      // Film beginnt mit den Messbildern, bis er bei „jetzt“ ist, steht meist die Hochrechnung
      const list = st.rv;
      let built = null;
      const startNc = () => {
        built = (async () => {
          await ncAfter?.();
          if (still() && !nc.covers(q, true) && list.past.length >= 2) await nc.load(q);
        })().catch(() => {});
      };
      const warm = await warmTiles(list, q, () => still() && st.rv === list, startNc);
      await built;
      if (warm && st.rv === list) prepDone = key(list);
    })().catch(() => {}).finally(() => { if (run === prepRun) prepAt = ''; });
  }

  return { warmTiles, prepare };
}
