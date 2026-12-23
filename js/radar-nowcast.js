// Die Hochrechnung der Radarkarte: höchstens eine gilt, höchstens eine wird gebaut (ohne DOM, testbar:
// tests/radar-state.test.mjs). Rechnen: js/nowcast.js; zeigen: js/radar-show.js.
import { buildNowcast, nowcastZoom } from './nowcast.js';
import { favorTile, weakened } from './radar-tiles.js';
import { NC_LEADS, radarFrames } from './radar-frames.js';
import { ncListKey } from './radar-state.js';

/**
 * @param st      Zustand der Karte (js/radar-state.js): die Bildliste st.rv
 * @param o.query () => { view, zoom } – Ausschnitt der Karte (ungerückt)
 * @param o.busy  (±1) – lädt
 */
export function createNowcast(st, { query, busy, build = buildNowcast }) {
  let nowcast = null, key = '';               // gültige Hochrechnung; Bildliste, aus der sie gebaut ist (ncListKey)
  let pending = null, abort = null, zoom = -1; // im Bau: Promise, Abbruch, Zoomstufe
  let coarseZoom = -1;                        // „grob zuerst“ läuft (js/radar-preload.js: warmTiles) für diese Zoomstufe

  /** Deckt sie den Ausschnitt q ab (Vorgabe: die Karte) und gehört sie zur aktuellen Bildliste? Eine grobe
   *  (eine Zoomstufe tiefer, solange „grob zuerst“ läuft) gilt auch – außer mit fine */
  function covers(q = query(), fine = false) {
    if (!nowcast || !st.rv || nowcast.t0 !== st.rv.past.at(-1)?.time || key !== ncListKey(st.rv)) return false;
    if (nowcastZoom(q.zoom) !== nowcast.z + (nowcast.coarse ? 1 : 0) || (fine && nowcast.coarse)) return false;
    const v = q.view, inside = (r) => v.s >= r.s && v.n <= r.n && v.w >= r.w && v.e <= r.e;
    // Sehr große Ausschnitte deckt die Hochrechnung nicht ganz ab (begrenzte Kachelzahl):
    // dann gilt der Ausschnitt, für den sie gebaut wurde (sonst würde sie endlos neu gebaut)
    return inside(nowcast.region) || inside(nowcast.view);
  }

  /** Alle Bilder im Hintergrund vorbereiten, damit das Abspielen flüssig läuft; Zwischenbilder vom neuesten rückwärts */
  function prepareFrames(nc, list) {
    const chain = (jobs, k = 0) => {
      if (nowcast === nc && k < jobs.length) jobs[k]().then(() => setTimeout(() => chain(jobs, k + 1), 0), () => {});
    };
    chain(NC_LEADS.map((lead) => () => nc.frame(lead)));
    const { frames } = radarFrames(list.past, { now: Math.floor(Date.now() / 1000), stepS: list.src.stepS });
    chain(frames.filter((f) => f.kind === 'inter').reverse().map((f) => () => nc.between(f.a, f.b)));
  }

  /** Hochrechnung für den Ausschnitt q (Vorgabe: die Karte) bauen, wenn keine passende da ist.
   *  Solange „grob zuerst“ läuft, eine Zoomstufe gröber aus den groben Kacheln (schon geladen, ebenso
   *  schwächer, js/radar-tiles.js: weakened); danach fein */
  function load(q = query()) {
    const zf = nowcastZoom(q.zoom), coarse = !!st.rv?.src.coarse && coarseZoom === zf && nowcastZoom(q.zoom - 1) < zf;
    if (covers(q, !coarse)) return Promise.resolve(nowcast);
    // läuft schon eine: dieselbe Zoomstufe abwarten; eine für eine andere (beim Durchzoomen) abbrechen – ihre noch
    // wartenden Kachelabrufe verfallen, statt das Kontingent vor der jetzt gebrauchten aufzubrauchen
    const zn = coarse ? zf - 1 : zf;
    if (pending && zoom === zn) return pending;
    abort?.abort();
    abort = new AbortController();
    zoom = zn;
    busy(+1);
    const list = st.rv, { src } = list, { signal } = abort, alive = () => !signal.aborted;
    const tile = (path, z, x, y) => src.load(list, path, z, x, y, false, alive);
    const mine = build({
      loadTile: coarse ? (path, z, x, y) => {
        const url = src.fetches(list, path, z, x, y);
        if (url) favorTile(url); // wie die groben Kacheln vor allen anderen
        return tile(path, z, x, y).then((v) => v && weakened(v));
      } : tile,
      past: list.past, zoom: coarse ? q.zoom - 1 : q.zoom, leads: NC_LEADS, signal, view: q.view, ext: src.ext ? src.ext(list) : null,
    }).then((nc) => {
      if (signal.aborted) { nc.dispose(); throw new DOMException('abgebrochen', 'AbortError'); }
      nowcast?.dispose();
      nowcast = Object.assign(nc, { coarse });
      key = ncListKey(list);
      prepareFrames(nc, list);
      return nc;
    }).finally(() => { if (pending === mine) pending = null; busy(-1); });
    pending = mine;
    return mine;
  }

  /** Verwerfen (Rechenfehler) */
  function drop() { nowcast?.dispose(); nowcast = null; }
  /** Andere Bildliste: verwerfen, auch die im Bau – der nächste Aufruf von load baut neu, statt auf die abgebrochene zu warten */
  function reset() { abort?.abort(); pending = null; drop(); }

  return { covers, load, drop, reset, get current() { return nowcast; }, get pending() { return pending; }, set coarseZoom(z) { coarseZoom = z; } };
}
