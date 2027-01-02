// Ein Bild der Zeitleiste auf die Karte bringen: Messbild (Kachelebene), Zwischenbild und Hochrechnung (Bild über der Karte)
// oder Modell – ohne Flackern: Was darunter liegt, verschwindet erst, wenn das neue Bild steht.
import { HOUR_S } from './time.js';
import { lon2px, lat2px } from './math.js';
import { TILE, peekTileVals, isSnow, radarGridLayer } from './radar-tiles.js';
import { renderModel, modelSnowAt } from './radar-model.js';
import { TILE_ERROR } from './radar-status.js';
import { M15_S } from './config/sources.js';
import { RADAR_MAP as RM, TIMELINE } from './config/display.js';

const RADAR_OPACITY = RM.opacity;

/** Promise, erfüllt, sobald das Bild geladen ist – oder gescheitert (sonst blieben die Radarkacheln darunter stehen) */
function imageShown(img) {
  if (!img || img.complete) return Promise.resolve();
  return new Promise((res) => {
    const once = () => { img.removeEventListener('load', once); img.removeEventListener('error', once); res(); };
    img.addEventListener('load', once);
    img.addEventListener('error', once);
  });
}

/**
 * @param st  Zustand der Karte (js/radar-state.js)
 * @param o   { L, map, tl (Zeitleiste), nc (Hochrechnung), stat (Hinweise), imgs (Bildspeicher), modelCovers, loadModel,
 *              query () => Ausschnitt, changed () => void – anderes Bild steht (Schnee-Maske), ncFailed () => void }
 */
export function createFrames(st, { L, map, tl, nc, stat, imgs, modelCovers, loadModel, query, changed, ncFailed }) {
  const image = (className) => L.imageOverlay('data:,', [[0, 0], [1, 1]], { pane: 'wx', className, interactive: false, opacity: RADAR_OPACITY });
  const modelImg = image('model-overlay'), ncImg = image('nowcast-overlay');
  const layers = new Map();   // Kachelebene je Messbild (path)
  let shownLayer = null;      // zuletzt fertig gezeigtes Messbild
  let leftover = null;        // letztes Messbild der vorigen Bildliste: bleibt, bis ein Bild der neuen steht
  let shownModel = null;      // gezeigtes Modellbild { url, mask }
  let errors = 0, cleanupT = 0;

  const onMap = (l) => map.hasLayer(l);
  const add = (l) => { if (!onMap(l)) l.addTo(map); };
  const remove = (l) => { if (onMap(l)) l.remove(); };
  /** Alle Messbilder auf der Karte (außer keep) entfernen bzw. unsichtbar machen */
  const removeRadar = () => { for (const l of layers.values()) remove(l); dropLeftover(); };
  const dropLeftover = () => { if (leftover) remove(leftover); leftover = null; };
  const hideRadar = (...keep) => { for (const l of layers.values()) if (!keep.includes(l) && onMap(l)) l.setOpacity(0); };

  // ---------- Messbilder ----------

  function radarLayer(path) {
    let l = layers.get(path);
    if (l) return l;
    const list = st.rv, { src } = list;
    l = radarGridLayer(L, {
      key: (z, x, y) => src.key(list, path, z, x, y), load: (z, x, y, urgent, alive) => src.load(list, path, z, x, y, urgent, alive),
      coarse: src.coarse && ((z, x, y) => src.coarse(list, path, z, x, y)),
    }, {
      pane: 'wx', opacity: 0, maxNativeZoom: src.maxZoom, maxZoom: RM.maxZoom, updateWhenIdle: true, keepBuffer: 0, tileSize: TILE,
      className: 'radar-tiles',
    });
    l.on('loading', () => stat.layerBusy(l, true));
    l.on('load remove', () => stat.layerBusy(l, false));
    l.on('tileload', () => { // Schnee-Maske: neue Kacheln einbeziehen; laden Kacheln wieder, verschwindet der Hinweis
      errors = 0;
      stat.clear(TILE_ERROR);
      changed();
    });
    l.on('tileerror', () => { if (++errors >= RM.errors.radar) stat.status(TILE_ERROR, 'error'); });
    layers.set(path, l);
    return l;
  }

  /** Nächstes gemessenes Bild nach dem gewählten (höchstens TIMELINE.radarLookahead Schritte weiter) */
  function nextRadar() {
    const { frames, idx } = tl;
    for (let k = idx + 1; k <= idx + TIMELINE.radarLookahead && k < frames.length; k++) if (frames[k].kind === 'radar') return frames[k];
    return null;
  }
  /** Nächstes Messbild unsichtbar vorladen, damit der Wechsel nicht flackert */
  function warmNext() {
    const f = nextRadar(), next = f && radarLayer(f.path);
    if (next && !onMap(next)) next.setOpacity(0).addTo(map);
  }

  /** Gemessenes Bild zeigen; owner: das Bild der Zeitachse, für das es steht (ein Zwischenbild zeigt ersatzweise die vorige Messung) */
  function showRadar(f, owner = f) {
    remove(modelImg);
    const cur = radarLayer(f.path);
    add(cur);
    cur.setOpacity(RADAR_OPACITY);
    // bis es steht, bleibt nur das zuletzt fertig gezeigte Bild darunter sichtbar (sonst lägen bei langsamem Laden die
    // Bilder mehrerer Zeiten übereinander)
    hideRadar(cur, shownLayer);
    stat.busy(0);
    if (tl.playing) warmNext(); // dazwischen liegt meist ein Zwischenbild
    // Zwischenbild bzw. Hochrechnung darüber und vorige Bilder erst wegnehmen, wenn das Messbild ganz gemalt ist (kein
    // Flackern, nichts wirkt abgeschnitten)
    const hideOthers = () => {
      if (tl.current !== owner) return;
      shownLayer = cur;
      dropLeftover();
      remove(ncImg);
      hideRadar(cur);
      stat.busy(0);
      clearTimeout(cleanupT);
      cleanupT = setTimeout(cleanup, RM.cleanupMs);
    };
    const ready = cur.isLoading && cur.isLoading() ? new Promise((res) => cur.once('load', res)) : Promise.resolve();
    ready.then(hideOthers);
    return ready;
  }

  function cleanup() {
    const f = tl.current, nf = tl.playing && nextRadar();
    const keep = [f?.kind === 'radar' && f, nf].filter(Boolean).map((x) => radarLayer(x.path));
    // das Zwischenbild wird noch gerechnet: bis es steht, bleibt das Messbild davor (sonst wäre die Karte kurz leer)
    if (f?.kind !== 'radar' && shownLayer && !onMap(ncImg) && !onMap(modelImg)) keep.push(shownLayer);
    for (const l of layers.values()) if (!keep.includes(l)) remove(l);
  }

  /** Alles von der Karte nehmen; forget: auch die Ebenen vergessen (andere Bildliste) – was gerade zu sehen ist, bleibt dann
   *  liegen, bis ein Bild der neuen Liste steht (sonst wäre die Karte beim Herauszoomen kurz leer) */
  function clear(forget = false) {
    const last = forget && !onMap(ncImg) && shownLayer && onMap(shownLayer) ? shownLayer : null;
    if (last) layers.forEach((l, p) => { if (l === last) layers.delete(p); });
    shownLayer = null;
    removeRadar();
    leftover = last;
    if (forget) layers.clear(); else remove(ncImg);
  }
  /** Ebenen zu Bildern, die es nicht mehr gibt, freigeben */
  function prune() {
    errors = 0;
    for (const [p, l] of layers) if (!st.rv?.past.some((x) => x.path === p)) { remove(l); layers.delete(p); }
  }

  // ---------- Hochrechnung und Zwischenbilder ----------

  /** Bild der Hochrechnung now über die Karte legen; under: danach mit den Radarkacheln darunter tun. Promise: es steht */
  function putNowcast(f, now, url, under) {
    ncImg.setBounds(L.latLngBounds(now.bounds));
    ncImg.setUrl(url);
    add(ncImg);
    changed();
    return imageShown(ncImg.getElement()).then(() => { if (tl.current === f) { dropLeftover(); under(); } });
  }

  function showNowcast(f) {
    remove(modelImg);
    if (!nc.covers()) {
      return nc.load().then(() => (tl.current === f ? showNowcast(f) : null))
        .catch((e) => { if (e?.name !== 'AbortError') ncFailed(); });
    }
    const now = nc.current;
    return now.frame(f.lead).then((url) => {
      if (tl.current !== f || !url || nc.current !== now) return null;
      return putNowcast(f, now, url, removeRadar);
    }, (e) => {
      if (nc.current !== now) return null;
      // Hintergrundberechnung ausgefallen: neu aufbauen (rechnet dann im Hauptthread), sonst Modell zeigen
      nc.drop();
      if (!e?.worker) return ncFailed();
      return tl.current === f ? showNowcast(f) : null;
    });
  }

  /** Zwischenbild zwischen zwei Messungen (gerechnet wie die Hochrechnung) */
  function showInter(f) {
    remove(modelImg);
    const before = () => showRadar({ kind: 'radar', t: f.a.time, path: f.a.path }, f);
    if (!nc.covers()) {
      // bis das Rechenwerk steht: die vorige Messung zeigen
      const prev = before();
      nc.load().then(() => { if (tl.current === f) showInter(f); }).catch((e) => { if (e?.name !== 'AbortError') ncFailed(); });
      return prev;
    }
    const now = nc.current;
    return now.between(f.a, f.b, query().view).then((url) => {
      if (tl.current !== f || nc.current !== now) return null;
      if (!url) return before();
      const shown = putNowcast(f, now, url, () => { hideRadar(); stat.busy(0); });
      warmNext();
      return shown;
    }, (e) => {
      if (nc.current !== now || tl.current !== f) return null;
      if (e?.worker) { nc.drop(); return showInter(f); }
      return before();
    });
  }

  // ---------- Modell ----------

  function showModel(f) {
    removeRadar();
    remove(ncImg);
    if (!st.model || !modelCovers()) {
      const later = loadModel().then(() => (tl.current === f ? showModel(f) : null)).catch(() => {});
      if (!st.model) return later;
    }
    const m = st.model, series = m[f.series];
    const k = series.t.findIndex((t) => Math.abs(t - f.t) < (f.series === 'hourly' ? HOUR_S : M15_S) / 2);
    if (k < 0) { remove(modelImg); return Promise.resolve(); }
    return imgs.get(`${m.at}|${f.series}|${k}`, () => renderModel(m, f.series, k)).then((img) => {
      if (tl.current !== f || st.model !== m || !img?.url) return;
      shownModel = img;
      const b = m.bounds;
      modelImg.setBounds(L.latLngBounds([b.s, b.w], [b.n, b.e]));
      modelImg.setUrl(img.url);
      add(modelImg);
      changed();
    }, () => {});
  }

  // ---------- Schnee ----------

  let peeked = { rv: null, path: '', z: -1, x: -1, y: -1, vals: null }; // zuletzt gelesene Radarkachel
  /** Fällt im gerade gezeigten Bild am Ort Schnee? (für die Schneeflocken) */
  function snowAt(lat, lng) {
    const f = tl.current, { rv } = st;
    if (!f || !st.layers.rain) return false;
    if (f.kind === 'radar' && rv) {
      // Kachelstufe wie die Radarebene (Leaflet rundet, höchstens maxNativeZoom)
      const z = Math.max(RM.minZoom, Math.min(rv.src.maxZoom, Math.round(map.getZoom()))), n = 2 ** z;
      const px = Math.floor(lon2px(lng, z)), py = Math.floor(lat2px(lat, z));
      const ty = Math.floor(py / TILE), tx = Math.floor(px / TILE), x = ((tx % n) + n) % n, p = peeked;
      if (ty < 0 || ty >= n) return false;
      // die Maske fragt Punkt für Punkt, meist in derselben Kachel: die zuletzt gefundene merken
      let vals = p.rv === rv && p.path === f.path && p.z === z && p.x === x && p.y === ty ? p.vals : null;
      if (!vals) { vals = peekTileVals(rv.src.key(rv, f.path, z, x, ty)); if (vals) peeked = { rv, path: f.path, z, x, y: ty, vals }; }
      return !!vals && isSnow(vals[(py - ty * TILE) * TILE + (px - tx * TILE)]);
    }
    if (f.kind === 'nowcast' && nc.covers()) return nc.current.snowAt(f.lead, lat, lng);
    if (f.kind === 'inter' && nc.covers()) return nc.current.snowAt('i:' + f.a.path, lat, lng);
    if (f.kind === 'model' && onMap(modelImg)) return modelSnowAt(shownModel, lat, lng);
    return false;
  }

  const SHOW = { radar: (f) => showRadar(f), inter: showInter, nowcast: showNowcast, model: showModel };
  /** Bild f zeigen; Promise, erfüllt, sobald es steht (oder nicht zu zeigen ist) */
  const show = (f) => SHOW[f.kind](f);
  return { show, clear, prune, snowAt };
}
