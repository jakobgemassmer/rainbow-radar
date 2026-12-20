// Radar-Karte (Leaflet, lokal eingebunden).
// Modus "Radar":  Radar der letzten RADAR_PAST_MIN (gemessen, selbst eingefärbt: js/radar-tiles.js; Quelle je
//                 Ausschnitt: js/radar-source.js – am und im DWD-Gebiet ab DWD_RADAR.minZoom der DWD über Bright Sky alle
//                 5 min, am Rand mit RainViewer gemischt, sonst RainViewer alle 10 min mit Zwischenbildern aus beiden
//                 Messungen entlang der Zugbahn, damit die Zeitachse in NOWCAST_STEP_MIN-Schritten läuft) + eigene
//                 Radar-Hochrechnung bis +RADAR_SPAN_MIN (js/nowcast.js: Zugbahn, gerechnet im Web Worker; im
//                 DWD-Gebiet mit der Vorhersage des DWD). Bis +RADAR_SURE_MIN „Hochrechnung“, danach „Prognose · unsicher“.
//                 Fällt die Hochrechnung aus, zeigt die Karte das Open-Meteo-Modell.
// Modus "Morgen": Modell-Niederschlag bis zum Ende des nächsten Tages als weich interpoliertes Overlay.
// Ebenen: Regen (Radar/Hochrechnung/Modell) und Wolken lassen sich unabhängig ein- und ausschalten; die Auswahl
// bleibt gespeichert. Wolken im Modus „Radar“: Satellitenbild des DWD, mit dem Höhenwind mitgezogen, nachts mit der
// Bedeckung des Modells gemischt (js/radar-satellite.js); sonst, bei „Morgen“ und außerhalb Europas die
// Open-Meteo-Bedeckung (stündlich, zeitlich interpoliert).
// Hinweis: RainViewer bietet seit 2026 im freien Zugang keinen Nowcast mehr und Kacheln nur bis Zoom 7
// (darüber wird hochskaliert); der DWD liefert 1-km-Raster (Kacheln bis DWD_RADAR.maxZoom).
// Aufteilung: hier Karte, Ebenen und was ein Bild zeigt; Bilderfolge in js/radar-frames.js, Regler und
// Abspielen in js/radar-timeline.js, Modell-Raster und seine Bilder in js/radar-model.js.
// Vorladen (prepareRadar): solange ein Ort gewählt und das Radar zu ist, liegen Bildliste, Kacheln der Messungen und
// die fertig gerechnete Hochrechnung für den Ausschnitt bereit, mit dem das Radar öffnet – Abspielen läuft sofort.
import { uiIcon } from './icons.js';
import { errorText } from './api.js';
import { fmtTime, fmtWeekdayShort, dayKey, HOUR_S } from './time.js';
import { esc, reducedMotion, isOffline } from './util.js';
import { buildNowcast, nowcastZoom, nowcastRegion } from './nowcast.js';
import { lon2px, lat2px, px2lon, px2lat, KM_PER_DEG } from './math.js';
import { radarList, radarListFits, radarListKey } from './radar-source.js';
import { SCALE_CSS, SNOW_SCALE_CSS, TILE, peekTileVals, isSnow, radarGridLayer, prepaintTile, tileBudget, tileStored, favorTile, weakened } from './radar-tiles.js';
import { createSnowfall } from './snowfall.js';
import { cloudAt } from './model-render.js';
import { NC_LEADS, radarFrames, tomorrowFrames, sameFrames, nearestFrame } from './radar-frames.js';
import { createTimeline } from './radar-timeline.js';
import { openRadarInfo } from './radar-info.js';
import { RADAR_SURE_MIN } from './config/thresholds.js';
import { MODEL_TTL, modelFor, renderModel, renderClouds, modelSnowAt, imageCache } from './radar-model.js';
import { satArea, satCovers, loadSat, renderSat, drift } from './radar-satellite.js';
import { storage } from './state.js';
import { isDark, onThemeChange } from './theme.js';
import { OSM_URL, OSM_MAX_ZOOM, M15_S, LEAFLET_DIR as LEAFLET } from './config/sources.js';
import { RADAR_REFRESH_MS, NOWCAST_STEP_MIN, PRELOAD_MS, SAT_MS } from './config/timing.js';
import { MODEL_GRID, SAT_CLOUDS, STORE } from './config/tuning.js';
import { RADAR_MAP as RM, TIMELINE } from './config/display.js';

const RADAR_OPACITY = RM.opacity;
const MAX_GRID_POINTS = MODEL_GRID.maxPoints;  // Rasterpunkte pro Modellabfrage für die Karte (ein Aufruf)
const AUTO_REFRESH = RADAR_REFRESH_MS.check;   // Prüfabstand, solange das Radar offen ist (lädt nur, wenn laut listDue ein neues Bild fällig ist)
const AUTO_REBUILD = RADAR_REFRESH_MS.rebuild; // sonst (und im Morgen-Modus) regelmäßig auffrischen

let L = null, map = null, base = null, marker = null, overlay = null, ncOverlay = null;
let nowcast = null, ncPromise = null, ncAbort = null, ncFailed = false, ncZoom = -1;
let ncCoarse = -1;        // „grob zuerst“ läuft (warmTiles) für diese Zoomstufe der Hochrechnung: sie eine Stufe gröber bauen
let root = null, els = {};
let mode = 'radar';
let place = null, tz = 'UTC';
let rv = null;           // Bildliste { src, past:[{time,path}], at, … } der Quelle des Ausschnitts (js/radar-source.js)
let listChanged = false; // Quelle oder DWD-Ausschnitt gewechselt: Bilder neu zeigen, auch wenn die Zeiten gleich sind
let ncKey = '';          // Quelle und neuestes Bild der Bildliste, aus der die Hochrechnung gebaut ist (ncListKey)
/** Wozu eine Hochrechnung gehört: Quelle und neuestes Bild (nicht der geladene DWD-Ausschnitt) */
const ncListKey = (l) => (l ? `${l.src.id}|${l.past.at(-1)?.time}` : '');
let rvPromise = null;
let tl = null;           // Zeitleiste: Bilderfolge, gewähltes Bild, Abspielen (js/radar-timeline.js)
const radarLayers = new Map();
let model = null;        // { at, zoom, bounds:{s,w,n,e}, nx, ny, minutely:{t[], v[][]}, hourly:{t[], v[][]} }
let modelPromise = null;
let sat = null;          // Satellitenbild der Wolken { id, t, region, W, H, zoom, wind, cov, at } (js/radar-satellite.js)
let satPromise = null, satFailedAt = 0;
let cloudSrc = '';       // was die Wolkenebene gerade zeigt: 'sat', 'mix' (Satellit + Modell), 'model'
const imgs = imageCache(STORE.images); // Modell- und Wolkenbilder (Blob-URLs)
let baseErrors = 0, radarErrors = 0, loading = 0;
const loadingLayers = new Set();
let visible = false;
let cloudOverlay = null;
let snow = null;         // Schneeflocken über Schneegebieten (snowfall.js)
let shownModel = null;   // gezeigtes Modellbild { url, mask }
const saved = storage.read('mapLayers', {});
const layers = { rain: saved?.rain !== false, cloud: saved?.cloud === true };

// ---------------- Leaflet laden ----------------

let leafletPromise = null;
/** Leaflet einmal laden (mehrere Aufrufe teilen sich das Laden); nach einem Fehler beim nächsten Mal erneut */
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  return (leafletPromise ||= new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-leaflet]')) {
      const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: LEAFLET + 'leaflet.css' });
      css.dataset.leaflet = '';
      document.head.append(css);
    }
    const s = document.createElement('script');
    s.src = LEAFLET + 'leaflet.js';
    s.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet fehlt')));
    s.onerror = () => { s.remove(); reject(new Error('Leaflet konnte nicht geladen werden')); };
    document.head.append(s);
  }).catch((e) => { leafletPromise = null; throw e; }));
}

// ---------------- Öffentliche API ----------------

export function initRadarView(el) {
  root = el;
  root.innerHTML = `
    <div class="radar">
      <div class="map-wrap">
        <div id="map" class="map" role="application" aria-label="Niederschlagskarte"></div>
        <div class="map-top">
          <div class="seg map-seg" role="radiogroup" aria-label="Kartenmodus">
            <label class="seg-opt"><input type="radio" name="map-mode" value="radar" checked><span>Radar</span></label>
            <label class="seg-opt"><input type="radio" name="map-mode" value="tomorrow"><span>Morgen</span></label>
          </div>
        </div>
        <div class="map-side">
          <button type="button" class="map-btn" data-map="in" aria-label="Hineinzoomen">${uiIcon('plus')}</button>
          <button type="button" class="map-btn" data-map="out" aria-label="Herauszoomen">${uiIcon('zoom-out')}</button>
          <button type="button" class="map-btn" data-map="center" aria-label="Auf Ort zentrieren">${uiIcon('location')}</button>
        </div>
        <div class="map-status" role="status" aria-live="polite" hidden></div>
      </div>
      <div class="map-panel">
        <div class="layer-row" role="group" aria-label="Ebenen">
          <button type="button" class="layer-chip" data-layer="rain" aria-pressed="${layers.rain}"><i class="c-rain" aria-hidden="true"></i>Regen</button>
          <button type="button" class="layer-chip" data-layer="cloud" aria-pressed="${layers.cloud}"><i class="c-cloud" aria-hidden="true"></i>Wolken</button>
          <span class="layer-note"${layers.cloud && layers.rain ? '' : ' hidden'}>Wolken: Modell</span>
        </div>
        <div class="tl-row">
          <button type="button" class="play-btn" data-map="play" aria-label="Abspielen" aria-pressed="false">${uiIcon('play')}</button>
          <div class="tl-info"><span class="tl-time">–</span><span class="tl-kind"></span></div>
          <div class="scale" aria-hidden="true">
            <span>Regen</span><i style="background:${SCALE_CSS}"></i>
            <span>Schnee</span><i style="background:${SNOW_SCALE_CSS}"></i>
          </div>
        </div>
        <div class="tl-track">
          <input type="range" class="tl" min="0" max="1" step="1" value="0" aria-label="Zeitpunkt">
          <span class="tl-now" aria-hidden="true" hidden></span>
        </div>
      </div>
    </div>`;
  els = {
    map: root.querySelector('#map'), status: root.querySelector('.map-status'), tl: root.querySelector('.tl'),
    time: root.querySelector('.tl-time'), kind: root.querySelector('.tl-kind'), now: root.querySelector('.tl-now'),
    play: root.querySelector('.play-btn'), scale: root.querySelector('.scale'), note: root.querySelector('.layer-note'),
  };
  els.scale.hidden = !layers.rain;
  tl = createTimeline(els, { show: showFrame, label: frameLabel, onPlay: preparePlay });
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-layer]');
    if (chip) { toggleLayer(chip.dataset.layer, chip); return; }
    const b = e.target.closest('[data-map]');
    if (!b || !map) return;
    const a = b.dataset.map;
    if (a === 'in') map.zoomIn();
    else if (a === 'out') map.zoomOut();
    else if (a === 'center' && place) map.setView([place.lat, place.lon], Math.max(map.getZoom(), RM.zoom));
    else if (a === 'play') tl.toggle();
  });
  root.addEventListener('change', (e) => {
    if (e.target.name === 'map-mode') setMode(e.target.value);
  });
  window.addEventListener('online', () => visible && refresh());
  onThemeChange(() => { if (map && layers.cloud && tl.current) showClouds(tl.current); });
  window.addEventListener('offline', () => visible && status('Offline – Karte und Radar sind nicht verfügbar.', 'error'));
}

/** Beim Anzeigen des Radar-Tabs aufrufen */
let centered = null; // Ort, auf den die Karte zuletzt ausgerichtet wurde
export async function showRadar(p, zone) {
  visible = true;
  place = p;
  tz = zone || tz;
  try {
    L = await loadLeaflet();
  } catch (e) {
    status('Die Kartenbibliothek konnte nicht geladen werden.', 'error');
    return;
  }
  // inzwischen weggewechselt (oder ein neuerer Aufruf für einen anderen Ort): nichts anstoßen, keine Animation
  if (!visible || place !== p) return;
  if (!map) createMap();
  map.invalidateSize();
  const size = [els.map.clientWidth, els.map.clientHeight];
  if (size.every((v) => v > 0) && String(size) !== String(storage.read('mapSize', null))) storage.write('mapSize', size); // fürs Vorladen
  if (place && (!centered || centered.lat !== place.lat || centered.lon !== place.lon)) {
    map.setView([place.lat, place.lon], RM.zoom, { animate: false });
    marker.setLatLng([place.lat, place.lon]).addTo(map);
    centered = place;
    model = null;
  } else if (!place) {
    status('Wähle einen Ort, um das Radar zu sehen.', 'info');
  }
  refresh();
  if (!document.hidden) snow.start();
}

/** Zeitzone des Ortes nachreichen (Beschriftung) */
export function setRadarTz(zone) {
  if (!zone || zone === tz) return;
  tz = zone;
  if (tl?.frames.length) tl.select(tl.idx);
}

export function hideRadar() {
  visible = false;
  tl?.stop();
  snow?.stop();
}

// ---------------- Vorladen (Radar zu) ----------------

/** Größe der Karte (px): zuletzt gemessen (beim Öffnen gespeichert), sonst das Fenster ohne Zeitleiste und Tableiste */
function mapSize() {
  const m = storage.read('mapSize', null);
  const ok = Array.isArray(m) && m.length === 2 && m.every((v) => Number.isFinite(v) && v > 0);
  const w = window.innerWidth, h = Math.max(1, window.innerHeight - RM.chromePx);
  return ok ? [Math.min(m[0], w), Math.min(m[1], h)] : [w, h];
}

/** Ausschnitt, mit dem das Radar für den Ort öffnen wird: wie zuletzt, wenn die Karte schon dort war; sonst Mitte am Ort,
 *  Zoom RM.zoom, so groß wie die Karte (vor dem ersten Öffnen: das Fenster – eher etwas mehr als nötig) */
function expectedQuery(p) {
  if (map && centered && centered.lat === p.lat && centered.lon === p.lon) return mapQuery();
  const [w, h] = mapSize();
  const z = RM.zoom, cx = lon2px(p.lon, z), cy = lat2px(p.lat, z);
  return { view: { s: px2lat(cy + h / 2, z), n: px2lat(cy - h / 2, z), w: px2lon(cx - w / 2, z), e: px2lon(cx + w / 2, z) }, zoom: z, lat: p.lat, lon: p.lon };
}

/** Leerlauf abwarten (höchstens PRELOAD_MS.paintIdle): Malen im Hintergrund stört Wischen und Zeichnen nicht */
const idle = () => new Promise((res) => (typeof requestIdleCallback === 'function'
  ? requestIdleCallback(() => res(), { timeout: PRELOAD_MS.paintIdle }) : setTimeout(res, 0)));

/** Kachelquelle eines Bildes der Bildliste (wie die Kachelebenen der Karte) */
const frameTiles = (list, path, alive = null) => ({
  key: (z, x, y) => list.src.key(list, path, z, x, y), load: (z, x, y) => list.src.load(list, path, z, x, y, false, alive),
});

/** Abrufe für Kachelgruppen [{ paths, z, xy }] (gemeinsame zählen einmal), ohne die im eigenen Speicher; host: Server */
async function fetchCount(list, groups) {
  const urls = new Set();
  for (const { paths, z, xy } of groups) for (const p of paths) for (const [x, y] of xy) { const u = list.src.fetches(list, p, z, x, y); if (u) urls.add(u); }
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

/** Kacheln aller gemessenen Bilder der Zeitleiste für den Ausschnitt q laden und vorab malen (wie die Karte sie zeigt).
 *  Ältestes zuerst: in dieser Reihenfolge spielt der Film sie ab (Play beginnt bei −RADAR_PAST_MIN).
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
  ncCoarse = coarse ? nowcastZoom(q.zoom) : -1;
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
  if (coarse) ncCoarse = -1;
  if (coarse || ncDue) then?.(); // Hochrechnung jetzt fein bzw. keine Messbilder
  return true;
}

let prepRun = 0, prepAt = '', prepDone = ''; // laufendes Vorladen: Ort; fertig: Bildliste und Ort
/**
 * Radar für den gewählten Ort bereitlegen, solange das Radar zu ist: Bildliste, Hochrechnung samt aller Bilder und die
 * Kacheln der Messungen (-RADAR_PAST_MIN … +RADAR_SPAN_MIN). Öffnet man das Radar danach, läuft Abspielen sofort.
 * Mehrfach aufrufbar (js/app.js: bei Ortswechsel und regelmäßig): tut nur etwas, wenn ein neues Bild fällig ist
 * oder der Ort gewechselt hat. Kein Vorladen offline, mit Datensparmodus oder im Modus „Morgen“.
 * ncAfter: () => Promise – die Hochrechnung erst danach anstoßen (js/app.js: erst „Regen in X Minuten“ für Heute)
 */
export function prepareRadar(p, { ncAfter = null } = {}) {
  if (!p || !root || visible || mode !== 'radar' || isOffline() || navigator.connection?.saveData === true) return;
  const q = expectedQuery(p);
  const at = `${p.lat},${p.lon}`, key = (l) => `${radarListKey(l)}|${l?.past.at(-1)?.time}|${at}`;
  // läuft schon für diesen Ort, oder alles liegt bereit; ein anderer Ort löst ein laufendes Vorladen ab
  if (prepAt === at || (rv && !listDue(q) && nowcastCovers(q) && prepDone === key(rv))) return;
  const run = ++prepRun, still = () => run === prepRun;
  prepAt = at;
  (async () => {
    if (listDue(q)) await (rvPromise ||= loadRadarList(q).finally(() => { rvPromise = null; }));
    if (!rv || !still()) return;
    if (ncPromise) await ncPromise.catch(() => {}); // läuft noch eine für einen anderen Ausschnitt: abwarten
    if (!still()) return;
    // Messbilder (Kacheln laden und malen), ab dem ersten zugleich die Hochrechnung (rechnet meist im Web Worker): der
    // Film beginnt mit den Messbildern, bis er bei „jetzt“ ist, steht meist die Hochrechnung
    const list = rv;
    let nc = null;
    const startNc = () => {
      nc = (async () => {
        await ncAfter?.();
        if (still() && !nowcastCovers(q, true) && list.past.length >= 2) await loadNowcast(q);
      })().catch(() => {});
    };
    const warm = await warmTiles(list, q, () => still() && rv === list, startNc);
    await nc;
    if (warm && rv === list) prepDone = key(list);
  })().catch(() => {}).finally(() => { if (run === prepRun) prepAt = ''; });
}

// ---------------- Karte ----------------

function createMap() {
  map = L.map(els.map, {
    zoomControl: false, minZoom: RM.minZoom, maxZoom: RM.maxZoom, worldCopyJump: true, fadeAnimation: false,
    zoomSnap: 0, zoomDelta: 1, wheelPxPerZoomLevel: RM.wheelPx, tapTolerance: RM.tapTolerance, center: place ? [place.lat, place.lon] : RM.center, zoom: RM.zoom,
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  // Infoknopf unten rechts, über der Quellenzeile (Leaflet stapelt spätere Steuerelemente unten darüber)
  const Info = L.Control.extend({
    options: { position: 'bottomright' },
    onAdd() {
      const b = L.DomUtil.create('button', 'map-btn map-info');
      b.type = 'button';
      b.setAttribute('aria-label', 'Was zeigt die Karte?');
      b.innerHTML = uiIcon('info');
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, 'click', openRadarInfo);
      return b;
    },
  });
  new Info().addTo(map);
  base = L.tileLayer(OSM_URL, {
    maxZoom: OSM_MAX_ZOOM, className: 'base-tiles', updateWhenIdle: true, keepBuffer: 1,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  base.on('tileerror', () => { if (++baseErrors >= RM.errors.base) status('Kartenkacheln konnten nicht geladen werden.', 'error'); });
  base.on('tileload', () => { if (baseErrors) baseErrors = Math.max(0, baseErrors - 1); });
  attr = '';
  setAttribution(rv?.src.id);
  map.createPane('wx');
  map.getPane('wx').style.zIndex = RM.pane.radar;
  map.getPane('wx').style.pointerEvents = 'none';
  map.getPane('wx').style.display = layers.rain ? '' : 'none';
  map.createPane('clouds');
  map.getPane('clouds').style.zIndex = RM.pane.clouds;
  map.getPane('clouds').style.pointerEvents = 'none';
  cloudOverlay = L.imageOverlay('data:,', [[0, 0], [1, 1]], { pane: 'clouds', className: 'cloud-overlay', interactive: false });
  marker = L.marker([0, 0], {
    icon: L.divIcon({ className: 'loc-pin', html: '<span></span>', iconSize: [RM.pinPx, RM.pinPx] }),
    interactive: false, keyboard: false,
  });
  overlay = L.imageOverlay('data:,', [[0, 0], [1, 1]], { pane: 'wx', className: 'model-overlay', interactive: false, opacity: RADAR_OPACITY });
  ncOverlay = L.imageOverlay('data:,', [[0, 0], [1, 1]], { pane: 'wx', className: 'nowcast-overlay', interactive: false, opacity: RADAR_OPACITY });
  let t = 0;
  map.on('moveend', () => { clearTimeout(t); t = setTimeout(onMoveEnd, RM.moveDebounceMs); });
  map.createPane('snow');
  map.getPane('snow').style.zIndex = RM.pane.snow;
  map.getPane('snow').style.pointerEvents = 'none';
  snow = createSnowfall({ L, map, pane: 'snow', snowAt: snowAtLatLng, reduced: reducedMotion });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) snow.stop();
    else if (visible) { snow.start(); refresh({ auto: true }); }
  });
  // neue Radarbilder kommen alle 10 min: nur solange das Radar sichtbar ist nachsehen – alle 10 s, ob
  // ein Bild fällig ist (dann Radarliste laden), sonst einmal pro Minute die Bilderfolge auffrischen
  let lastAuto = 0;
  setInterval(() => {
    if (!visible || document.hidden) return;
    const due = mode === 'radar' && listDue();
    if (!due && Date.now() - lastAuto < AUTO_REBUILD) return;
    lastAuto = Date.now();
    refresh({ auto: true });
  }, AUTO_REFRESH);
}

let peeked = { rv: null, path: '', z: -1, x: -1, y: -1, vals: null }; // zuletzt gelesene Radarkachel (snowAtLatLng)
/** Fällt im gerade gezeigten Bild am Ort Schnee? (für die Schneeflocken) */
function snowAtLatLng(lat, lng) {
  const f = tl.current;
  if (!f || !layers.rain || !map) return false;
  const ll = { lat, lng };
  if (f.kind === 'radar' && rv) {
    // Kachelstufe wie die Radarebene (Leaflet rundet, höchstens maxNativeZoom)
    const z = Math.max(RM.minZoom, Math.min(rv.src.maxZoom, Math.round(map.getZoom()))), n = 2 ** z;
    const px = Math.floor(lon2px(ll.lng, z)), py = Math.floor(lat2px(ll.lat, z));
    const ty = Math.floor(py / TILE), tx = Math.floor(px / TILE), x = ((tx % n) + n) % n, p = peeked;
    if (ty < 0 || ty >= n) return false;
    // die Maske fragt Punkt für Punkt, meist in derselben Kachel: die zuletzt gefundene merken
    let vals = p.rv === rv && p.path === f.path && p.z === z && p.x === x && p.y === ty ? p.vals : null;
    if (!vals) { vals = peekTileVals(rv.src.key(rv, f.path, z, x, ty)); if (vals) peeked = { rv, path: f.path, z, x, y: ty, vals }; }
    return !!vals && isSnow(vals[(py - ty * TILE) * TILE + (px - tx * TILE)]);
  }
  if (f.kind === 'nowcast' && nowcast && nowcastCovers()) return nowcast.snowAt(f.lead, ll.lat, ll.lng);
  if (f.kind === 'inter' && nowcast && nowcastCovers()) return nowcast.snowAt('i:' + f.a.path, ll.lat, ll.lng);
  if (f.kind === 'model' && map.hasLayer(overlay)) return modelSnowAt(shownModel, ll.lat, ll.lng);
  return false;
}

function onMoveEnd() {
  // anderer Ausschnitt: andere Quelle, oder der geladene DWD-Ausschnitt reicht nicht mehr
  const moved = mode === 'radar' && rv && !radarListFits(rv, mapQuery()) ? refresh({ auto: true }) : null;
  // läuft der Film, die Bilder des neuen Ausschnitts gleich vorladen (sonst lädt jedes erst, wenn es dran ist)
  if (tl.playing) (moved || Promise.resolve()).then(() => { if (tl.playing) preparePlay(); }, () => {});
  const f = tl.current;
  if (f?.kind === 'model' && !modelCovers()) loadModel().then(() => tl.select(tl.idx)).catch(() => {});
  if ((f?.kind === 'nowcast' || f?.kind === 'inter') && !nowcastCovers()) tl.select(tl.idx);
  if (f && f.kind !== 'model' && layers.cloud && !(mode === 'radar' && satUsable() ? satFits(f) : modelCovers())) showClouds(f);
}

// ---------------- Ebenen ----------------

function toggleLayer(name, chip) {
  if (!(name in layers)) return;
  layers[name] = !layers[name];
  chip.setAttribute('aria-pressed', String(layers[name]));
  storage.write('mapLayers', layers);
  els.scale.hidden = !layers.rain;
  els.note.hidden = !(layers.cloud && layers.rain);
  if (!map) return;
  map.getPane('wx').style.display = layers.rain ? '' : 'none';
  if (tl.frames.length) tl.select(tl.idx);
}

// ---------------- Daten ----------------

/**
 * Radarliste laden (wenn ein neues Bild fällig ist oder der Ausschnitt eine andere braucht, siehe listDue) und Bilder neu aufbauen.
 * @param o.auto  automatisch (Zeitgeber, Rückkehr in die App): Auswahl und Abspielen bleiben,
 *                und es wird nur neu aufgebaut, wenn sich die Bilderfolge geändert hat
 */
async function refresh({ auto = false } = {}) {
  if (!map) return;
  if (isOffline()) { if (!auto) { status('Offline – Karte und Radar sind nicht verfügbar.', 'error'); buildFrames(); } return; }
  if (mode === 'radar' && listDue()) await (rvPromise ||= loadRadarList().finally(() => { rvPromise = null; }));
  if (mode === 'tomorrow') loadModel().catch(() => {});
  buildFrames(auto);
}

/** Kartenausschnitt (Mitte auf -180…180 gerückt) und Zoom – danach wählt js/radar-source.js die Quelle */
function mapQuery() {
  const b = map.getBounds(), raw = map.getCenter(), c = raw.wrap(), d = c.lng - raw.lng;
  return { view: { s: b.getSouth(), w: b.getWest() + d, n: b.getNorth(), e: b.getEast() + d }, zoom: map.getZoom(), lat: c.lat, lon: c.lng };
}

/** Bildliste neu holen? (neues Bild fällig, oder der Ausschnitt braucht eine andere Quelle bzw. einen größeren DWD-Ausschnitt) */
const listDue = (q = mapQuery()) => !rv || rv.src.due(rv) || !radarListFits(rv, q);

const ATTR_MODEL = ' · Modell: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>';
const ATTR_RV = '<a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>';
const ATTR = {
  rainviewer: `Radar: ${ATTR_RV}${ATTR_MODEL}`,
  // Quellenvermerk nach den Nutzungsbedingungen des DWD (CC BY 4.0)
  dwd: 'Radar: Datenbasis: <a href="https://www.dwd.de/" target="_blank" rel="noopener">Deutscher Wetterdienst</a>, Rasterdaten bildlich wiedergegeben'
    + ` (<a href="https://brightsky.dev/" target="_blank" rel="noopener">Bright Sky</a>), ${ATTR_RV}${ATTR_MODEL}`,
};
let attr = '';
/** Quellenangabe der gezeigten Radarquelle */
function setAttribution(id) {
  const a = ATTR[id] || ATTR.rainviewer;
  if (!map || a === attr) return; // ohne Karte (Vorladen): beim Anlegen der Karte
  if (attr) map.attributionControl.removeAttribution(attr);
  map.attributionControl.addAttribution((attr = a));
}

/** Bildliste für den Ausschnitt q laden (Vorgabe: die Karte; beim Vorladen der erwartete Ausschnitt) */
async function loadRadarList(q = mapQuery()) {
  busy(+1);
  try {
    const list = await radarList(q);
    if (!list.past.length) throw Object.assign(new Error('leer'), { kind: 'empty' });
    if (radarListKey(list) !== radarListKey(rv)) {
      // andere Quelle bzw. anderer DWD-Ausschnitt: die Kachelebenen gehören zur alten Liste (Kacheln ganz im alten
      // wie im neuen Ausschnitt rechnen gleich und kommen aus dem Speicher, js/dwd-radar.js). Die Hochrechnung gilt
      // weiter, solange Quelle und neuestes Bild gleich sind und sie den Ausschnitt abdeckt (nowcastCovers)
      clearRadarLayers();
      radarLayers.clear();
      if (ncListKey(list) !== ncListKey(rv)) {
        ncAbort?.abort();
        nowcast?.dispose();
        nowcast = null;
        ncFailed = false;
      }
      listChanged = true;
      setAttribution(list.src.id);
    }
    if (rv?.past.at(-1)?.time !== list.past.at(-1).time) ncFailed = false; // neues Radarbild: Hochrechnung erneut versuchen
    rv = list;
    radarErrors = 0;
    status('');
  } catch (e) {
    status(`Radar nicht verfügbar: ${e.kind === 'empty' ? 'keine aktuellen Radarbilder.' : errorText(e)}`, 'error');
  } finally {
    busy(-1);
  }
}

/** Bilderfolge aufbauen; keep: nur bei Änderung, gewählte Zeit (bzw. „neuestes Bild“) beibehalten */
function buildFrames(keep = false) {
  const now = Math.floor(Date.now() / 1000);
  const before = tl.frames, prev = tl.current, atNow = tl.idx === tl.nowIdx;
  let frames, nowIdx, idx;
  if (mode === 'radar') {
    ({ frames, nowIdx } = radarFrames(rv?.past || [], { now, ncFailed, stepS: rv?.src.stepS }));
    idx = Math.min(nowIdx, frames.length - 1);
  } else {
    frames = tomorrowFrames(now, tz);
    nowIdx = -1;
    idx = 0;
  }
  if (keep && before.length) {
    if (sameFrames(frames, before) && !listChanged) return; // unverändert: gewähltes Bild und Anzeige bleiben
    if (prev && !(atNow && nowIdx >= 0)) idx = nearestFrame(frames, prev.t);
  }
  // Radarebenen zu Bildern, die es nicht mehr gibt, freigeben
  for (const [p, l] of radarLayers) if (!rv?.past.some((x) => x.path === p)) { if (map.hasLayer(l)) l.remove(); radarLayers.delete(p); }
  listChanged = false;
  tl.set(frames, nowIdx, idx);
}

function setMode(m) {
  if (m === mode) return;
  tl.stop();
  mode = m;
  clearRadarLayers();
  refresh();
}

// ---------------- Frames anzeigen ----------------

/**
 * Bild der Zeitleiste auf der Karte zeigen (js/radar-timeline.js ruft das beim Wählen auf).
 * @returns Promise, erfüllt, sobald das Bild steht (oder nicht zu zeigen ist) – beim Abspielen wartet die Zeitleiste darauf
 */
function showFrame(f) {
  let ready;
  if (f.kind === 'radar') ready = showRadarFrame(f);
  else if (f.kind === 'inter') ready = showInterFrame(f);
  else if (f.kind === 'nowcast') ready = showNowcastFrame(f);
  else ready = showModelFrame(f);
  showClouds(f);
  snow?.update();
  return ready;
}

let playRun = 0;
/**
 * Vor dem Abspielen und, während der Film läuft, nach jedem Verschieben oder Zoomen: Daten für alle Bilder des
 * Ausschnitts anstoßen, damit es flüssig läuft – erst die Messbilder ab dem, mit dem der Film weiterläuft, dann die
 * Hochrechnung. Ein neuer Aufruf löst den alten ab.
 */
function preparePlay() {
  if (tl.frames.some((f) => f.kind === 'model')) loadModel().catch(() => {});
  const nc = () => { if (tl.frames.some((f) => f.kind === 'nowcast' || f.kind === 'inter')) loadNowcast().catch(() => {}); };
  const list = rv, run = ++playRun;
  // Play bei „jetzt“ oder am Ende beginnt beim ältesten Bild (js/radar-timeline.js)
  const from = tl.idx === tl.nowIdx || tl.idx >= tl.frames.length - 1 ? 0 : tl.current?.t || 0;
  if (list && mode === 'radar') warmTiles(list, mapQuery(), () => visible && rv === list && run === playRun, nc, from).catch(nc);
  else nc();
}

function frameLabel(f, newest) {
  const now = Math.floor(Date.now() / 1000);
  const sameDay = dayKey(f.t, tz) === dayKey(now, tz);
  const time = `${sameDay ? '' : fmtWeekdayShort(f.t, tz) + ' '}${fmtTime(f.t, tz)}`;
  // ohne Regen: woher die Wolken kommen (wie der Hinweis neben den Ebenen-Schaltern)
  if (!layers.rain) return { time, kind: layers.cloud ? (cloudSrc === 'sat' || cloudSrc === 'mix' ? 'Wolken · Satellit' : 'Wolken · Modell') : '', model: true };
  if (f.kind === 'radar' || f.kind === 'inter') return { time, kind: newest ? 'Radar · neuestes Bild' : 'Radar · gemessen' };
  if (f.kind === 'nowcast') return { time, kind: f.lead > RADAR_SURE_MIN ? 'Prognose · unsicher' : 'Hochrechnung', model: true };
  return { time, kind: 'Prognose · Modell', model: true };
}

function radarLayer(path) {
  let l = radarLayers.get(path);
  if (!l) {
    const list = rv, { src } = list;
    l = radarGridLayer(L, {
      key: (z, x, y) => src.key(list, path, z, x, y), load: (z, x, y, urgent, alive) => src.load(list, path, z, x, y, urgent, alive),
      coarse: src.coarse && ((z, x, y) => src.coarse(list, path, z, x, y)),
    }, {
      pane: 'wx', opacity: 0, maxNativeZoom: src.maxZoom, maxZoom: RM.maxZoom, updateWhenIdle: true, keepBuffer: 0, tileSize: TILE,
      className: 'radar-tiles',
    });
    l.on('loading', () => { loadingLayers.add(l); busy(0); });
    l.on('load remove', () => { loadingLayers.delete(l); busy(0); });
    l.on('tileload', () => { // Schnee-Maske: neue Kacheln einbeziehen; laden Kacheln wieder, verschwindet der Hinweis
      radarErrors = 0;
      clearTileError();
      snow?.update();
    });
    l.on('tileerror', () => { if (++radarErrors >= RM.errors.radar) status(TILE_ERROR, 'error'); });
    radarLayers.set(path, l);
  }
  return l;
}

/** Nächstes gemessenes Bild nach Index i (höchstens TIMELINE.radarLookahead Schritte weiter) */
function nextRadar(i) {
  const frames = tl.frames;
  for (let k = i + 1; k <= i + TIMELINE.radarLookahead && k < frames.length; k++) if (frames[k].kind === 'radar') return frames[k];
  return null;
}

let cleanupT = 0, shownLayer = null; // shownLayer: zuletzt fertig gezeigtes Messbild
/** Gemessenes Bild zeigen; owner: das Bild der Zeitachse, für das es steht (ein Zwischenbild zeigt ersatzweise die vorige Messung) */
function showRadarFrame(f, owner = f) {
  if (map.hasLayer(overlay)) overlay.remove();
  const cur = radarLayer(f.path);
  if (!map.hasLayer(cur)) cur.addTo(map);
  cur.setOpacity(RADAR_OPACITY);
  // bis es steht, bleibt nur das zuletzt fertig gezeigte Bild darunter sichtbar (sonst lägen bei langsamem Laden die
  // Bilder mehrerer Zeiten übereinander)
  for (const l of radarLayers.values()) if (l !== cur && l !== shownLayer && map.hasLayer(l)) l.setOpacity(0);
  busy(0);
  // nächstes gemessenes Bild beim Abspielen unsichtbar vorladen (dazwischen liegt meist ein Zwischenbild)
  const nf = nextRadar(tl.idx);
  if (tl.playing && nf) {
    const next = radarLayer(nf.path);
    if (!map.hasLayer(next)) next.setOpacity(0).addTo(map);
  }
  // vorige Bilder erst ausblenden, wenn das aktuelle geladen ist (kein Flackern)
  // Zwischenbild bzw. Hochrechnung darüber erst wegnehmen, wenn das Messbild ganz gemalt ist (sonst wirkt es abgeschnitten)
  const hideOthers = () => {
    if (tl.current !== owner) return;
    shownLayer = cur;
    if (map.hasLayer(ncOverlay)) ncOverlay.remove();
    for (const l of radarLayers.values()) if (l !== cur && map.hasLayer(l)) l.setOpacity(0);
    busy(0);
    clearTimeout(cleanupT);
    cleanupT = setTimeout(cleanupRadar, RM.cleanupMs);
  };
  const ready = cur.isLoading && cur.isLoading() ? new Promise((res) => cur.once('load', res)) : Promise.resolve();
  ready.then(hideOthers);
  return ready;
}

function cleanupRadar() {
  const keep = new Set();
  const f = tl.current, nf = nextRadar(tl.idx);
  if (f?.kind === 'radar') keep.add(radarLayer(f.path));
  if (tl.playing && nf) keep.add(radarLayer(nf.path));
  for (const l of radarLayers.values()) if (!keep.has(l) && map.hasLayer(l)) l.remove();
}

function clearRadarLayers() {
  shownLayer = null;
  for (const l of radarLayers.values()) if (map?.hasLayer(l)) l.remove();
  if (ncOverlay && map?.hasLayer(ncOverlay)) ncOverlay.remove();
  if (rv && rv.src.due(rv)) radarLayers.clear();
}

function showModelFrame(f) {
  for (const l of radarLayers.values()) if (map.hasLayer(l)) l.remove();
  if (map.hasLayer(ncOverlay)) ncOverlay.remove();
  if (!model || !modelCovers()) {
    const later = loadModel().then(() => (tl.current === f ? showModelFrame(f) : null)).catch(() => {});
    if (!model) return later;
  }
  const m = model, series = m[f.series];
  const k = series.t.findIndex((t) => Math.abs(t - f.t) < (f.series === 'hourly' ? HOUR_S : M15_S) / 2);
  if (k < 0) { if (map.hasLayer(overlay)) overlay.remove(); return Promise.resolve(); }
  return imgs.get(`${m.at}|${f.series}|${k}`, () => renderModel(m, f.series, k)).then((img) => {
    if (tl.current !== f || model !== m || !img?.url) return;
    shownModel = img;
    const b = m.bounds;
    overlay.setBounds(L.latLngBounds([b.s, b.w], [b.n, b.e]));
    overlay.setUrl(img.url);
    if (!map.hasLayer(overlay)) overlay.addTo(map);
    snow?.update();
  }, () => {});
}

// ---------------- Wolken ----------------

function showClouds(f) {
  if (!layers.cloud) { if (map.hasLayer(cloudOverlay)) cloudOverlay.remove(); return; }
  if (mode === 'radar' && satUsable()) showSatClouds(f);
  else showModelClouds(f);
}

/** Wolken aus dem Satellitenbild: Ausschnitt im Gebiet und kein Fehler in letzter Zeit */
const satUsable = () => Date.now() - satFailedAt > SAT_MS.retry && satArea(viewOfMap().view);

/** Satellitenbild (sat) für den Ausschnitt laden; ein Fehler schaltet für SAT_MS.retry auf das Modell */
function loadSatView() {
  if (satPromise) return satPromise;
  const { view, zoom } = viewOfMap(), ts = tl.frames.length ? [tl.frames[0].t, tl.frames.at(-1).t] : [Date.now() / 1000];
  busy(+1);
  satPromise = loadSat(view, zoom, ts, sat)
    .then((s) => { sat = s; return s; })
    .catch((err) => { satFailedAt = Date.now(); throw err; })
    .finally(() => { satPromise = null; busy(-1); });
  return satPromise;
}

/** Deckt das Satellitenbild, für das Bild f verschoben, die Karte (bei passendem Zoom, nicht zu lange her)? */
function satFits(f) {
  if (!sat || Math.abs(map.getZoom() - sat.zoom) >= 1 || Date.now() - sat.at > SAT_MS.caps) return false;
  return satCovers(sat, viewOfMap().view, drift(sat.wind, sat.t, f.t));
}

function showSatClouds(f) {
  if (!satFits(f)) {
    loadSatView().then(() => { if (tl.current === f) showClouds(f); }, () => { if (tl.current === f) showModelClouds(f); });
    if (!sat || !satCovers(sat, viewOfMap().view, drift(sat.wind, sat.t, f.t))) return;
  }
  const s = sat, d = drift(s.wind, s.t, f.t), dark = isDark();
  // nachts (Infrarot) kommt das Modell dazu – mit dem gröberen Raster, ein feineres (Regen) tut es auch
  const night = s.cov.nightShare >= SAT_CLOUDS.nightMin;
  const need = SAT_CLOUDS.nightPoints;
  if (night && !modelCovers(need)) loadModel('Wolken', need).then(() => { if (tl.current === f) showClouds(f); }).catch(() => {});
  const m = night && modelCovers(need) ? model : null, c = m ? cloudAt(m.hourly, f.t) : null;
  const step = Math.round(f.t / (NOWCAST_STEP_MIN * 60));
  // tagsüber ein Bild für alle Zeiten (nur die Lage wandert), mit Modell eines je Zeitpunkt
  const key = `sat|${s.id}|${dark ? 1 : 0}|${m && c ? `${m.at}|${step}` : 'day'}`;
  imgs.get(key, () => renderSat(s, d, dark, m, c)).then((img) => {
    if (tl.current !== f || sat !== s || !layers.cloud || isDark() !== dark || !img?.url) return;
    const b = s.region, dd = drift(s.wind, s.t, f.t), lat = (b.s + b.n) / 2;
    const dLat = dd.n / KM_PER_DEG, dLon = dd.e / (KM_PER_DEG * Math.cos((lat * Math.PI) / 180));
    cloudOverlay.setBounds(L.latLngBounds([b.s + dLat, b.w + dLon], [b.n + dLat, b.e + dLon]));
    cloudOverlay.setUrl(img.url);
    if (!map.hasLayer(cloudOverlay)) cloudOverlay.addTo(map);
    setCloudSource(m && c ? 'mix' : 'sat');
  }, () => {});
}

function showModelClouds(f) {
  if (!model || !modelCovers()) {
    loadModel('Wolken').then(() => { if (tl.current === f) showModelClouds(f); }).catch(() => {});
    if (!model) return;
  }
  const m = model, c = cloudAt(m.hourly, f.t);
  if (!c) { if (map.hasLayer(cloudOverlay)) cloudOverlay.remove(); return; }
  const dark = isDark();
  imgs.get(`${m.at}|cloud|${Math.round(f.t / (NOWCAST_STEP_MIN * 60))}|${dark ? 1 : 0}`, () => renderClouds(m, c, dark)).then((img) => {
    if (tl.current !== f || model !== m || !layers.cloud || isDark() !== dark || !img?.url) return;
    const b = m.bounds;
    cloudOverlay.setBounds(L.latLngBounds([b.s, b.w], [b.n, b.e]));
    cloudOverlay.setUrl(img.url);
    if (!map.hasLayer(cloudOverlay)) cloudOverlay.addTo(map);
    setCloudSource('model');
  }, () => {});
}

const ATTR_SAT = 'Wolken: <a href="https://www.dwd.de/" target="_blank" rel="noopener">Deutscher Wetterdienst</a>, EUMETSAT';
/** Woher die gezeigten Wolken kommen: Hinweis neben den Ebenen, Zeitleiste ohne Regen, Quellenangabe */
function setCloudSource(src) {
  if (src === cloudSrc && (src === 'model' || els.note.dataset.t === String(sat?.t))) return;
  const was = cloudSrc;
  cloudSrc = src;
  els.note.dataset.t = String(sat?.t ?? '');
  els.note.textContent = src === 'model' ? 'Wolken: Modell' : `Wolken: Satellit ${fmtTime(sat.t, tz)}${src === 'mix' ? ' + Modell' : ''}`;
  const usesSat = (x) => x === 'sat' || x === 'mix';
  if (usesSat(src) && !usesSat(was)) map.attributionControl.addAttribution(ATTR_SAT);
  if (!usesSat(src) && usesSat(was)) map.attributionControl.removeAttribution(ATTR_SAT);
  if (!layers.rain && tl.current) els.kind.textContent = frameLabel(tl.current, tl.idx === tl.nowIdx).kind;
}

// ---------------- Radar-Hochrechnung ----------------

/** Ausschnitt und Zoom der Karte für die Hochrechnung (ungerückt wie die Karte selbst) */
function viewOfMap() {
  const b = map.getBounds();
  return { view: { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() }, zoom: map.getZoom() };
}

/** Deckt die Hochrechnung den Ausschnitt q ab (Vorgabe: die Karte) und gehört sie zur aktuellen Bildliste? Eine grobe
 *  (eine Zoomstufe tiefer, solange „grob zuerst“ läuft) gilt auch – außer mit fine */
function nowcastCovers(q = viewOfMap(), fine = false) {
  if (!nowcast || !rv || nowcast.t0 !== rv.past.at(-1)?.time || ncKey !== ncListKey(rv)) return false;
  if (nowcastZoom(q.zoom) !== nowcast.z + (nowcast.coarse ? 1 : 0) || (fine && nowcast.coarse)) return false;
  const v = q.view, inside = (r) => v.s >= r.s && v.n <= r.n && v.w >= r.w && v.e <= r.e;
  // Sehr große Ausschnitte deckt die Hochrechnung nicht ganz ab (begrenzte Kachelzahl):
  // dann gilt der Ausschnitt, für den sie gebaut wurde (sonst würde sie endlos neu gebaut)
  return inside(nowcast.region) || inside(nowcast.view);
}

/** Hochrechnung für den Ausschnitt q (Vorgabe: die Karte) bauen; alle Bilder danach im Hintergrund vorbereiten.
 *  Solange „grob zuerst“ läuft (ncCoarse), eine Zoomstufe gröber aus den groben Kacheln (schon geladen, ebenso
 *  schwächer, js/radar-tiles.js: weakened); danach fein */
function loadNowcast(q = viewOfMap()) {
  const zf = nowcastZoom(q.zoom), coarse = !!rv?.src.coarse && ncCoarse === zf && nowcastZoom(q.zoom - 1) < zf;
  if (nowcastCovers(q, !coarse)) return Promise.resolve(nowcast);
  // läuft schon eine: dieselbe Zoomstufe abwarten; eine für eine andere (beim Durchzoomen) abbrechen – ihre noch
  // wartenden Kachelabrufe verfallen, statt das Kontingent vor der jetzt gebrauchten aufzubrauchen
  const zn = coarse ? zf - 1 : zf;
  if (ncPromise && ncZoom === zn) return ncPromise;
  ncAbort?.abort();
  ncAbort = new AbortController();
  ncZoom = zn;
  busy(+1);
  const list = rv, { src } = list, signal = ncAbort.signal, alive = () => !signal.aborted;
  const load = (path, z, x, y) => src.load(list, path, z, x, y, false, alive);
  const mine = buildNowcast({
    loadTile: coarse ? (path, z, x, y) => {
      const url = src.fetches(list, path, z, x, y);
      if (url) favorTile(url); // wie die groben Kacheln vor allen anderen
      return load(path, z, x, y).then((v) => v && weakened(v));
    } : load,
    past: list.past, zoom: coarse ? q.zoom - 1 : q.zoom, leads: NC_LEADS, signal, view: q.view, ext: src.ext ? src.ext(list) : null,
  }).then((nc) => {
    if (signal.aborted) { nc.dispose(); throw new DOMException('abgebrochen', 'AbortError'); }
    nowcast?.dispose();
    nowcast = Object.assign(nc, { coarse });
    ncKey = ncListKey(list);
    // alle Bilder im Hintergrund vorbereiten, damit das Abspielen flüssig läuft
    const pre = (k) => { if (nowcast === nc && k < NC_LEADS.length) nc.frame(NC_LEADS[k]).then(() => setTimeout(() => pre(k + 1), 0), () => {}); };
    pre(0);
    // Zwischenbilder der Vergangenheit ebenso (vom neuesten rückwärts)
    const inters = radarFrames(list.past, { now: Math.floor(Date.now() / 1000), stepS: src.stepS }).frames.filter((fr) => fr.kind === 'inter').reverse();
    const preI = (k) => { if (nowcast === nc && k < inters.length) nc.between(inters[k].a, inters[k].b).then(() => setTimeout(() => preI(k + 1), 0), () => {}); };
    preI(0);
    return nc;
  }).finally(() => { if (ncPromise === mine) ncPromise = null; busy(-1); });
  ncPromise = mine;
  return mine;
}

/** Bild der Hochrechnung zeigen; Promise erfüllt, sobald es steht */
function showNowcastFrame(f) {
  if (map.hasLayer(overlay)) overlay.remove();
  if (!nowcastCovers()) {
    return loadNowcast().then(() => (tl.current === f ? showNowcastFrame(f) : null))
      .catch((e) => { if (e?.name !== 'AbortError') nowcastFailed(); });
  }
  const nc = nowcast;
  return nc.frame(f.lead).then((url) => {
    if (tl.current !== f || !url || nowcast !== nc) return null;
    ncOverlay.setBounds(L.latLngBounds(nc.bounds));
    ncOverlay.setUrl(url);
    if (!map.hasLayer(ncOverlay)) ncOverlay.addTo(map);
    snow?.update();
    // Radarkacheln erst entfernen, wenn das neue Bild steht (kein Flackern)
    const drop = () => { if (tl.current === f) for (const l of radarLayers.values()) if (map.hasLayer(l)) l.remove(); };
    return imageShown(ncOverlay.getElement()).then(drop);
  }, (e) => {
    if (nowcast !== nc) return null;
    // Hintergrundberechnung ausgefallen: neu aufbauen (rechnet dann im Hauptthread), sonst Modell zeigen
    nowcast.dispose();
    nowcast = null;
    if (!e?.worker) return nowcastFailed();
    return tl.current === f ? showNowcastFrame(f) : null;
  });
}

/** Promise, erfüllt, sobald das Bild geladen ist – oder gescheitert (sonst blieben die Radarkacheln darunter stehen) */
function imageShown(img) {
  if (!img || img.complete) return Promise.resolve();
  return new Promise((res) => {
    const once = () => { img.removeEventListener('load', once); img.removeEventListener('error', once); res(); };
    img.addEventListener('load', once);
    img.addEventListener('error', once);
  });
}

/** Zwischenbild zwischen zwei Messungen (gerechnet wie die Hochrechnung, als Bild über der Karte) */
function showInterFrame(f) {
  if (map.hasLayer(overlay)) overlay.remove();
  if (!nowcastCovers()) {
    // bis das Rechenwerk steht: die vorige Messung zeigen
    const prev = showRadarFrame({ kind: 'radar', t: f.a.time, path: f.a.path }, f);
    loadNowcast().then(() => { if (tl.current === f) showInterFrame(f); }).catch((e) => { if (e?.name !== 'AbortError') nowcastFailed(); });
    return prev;
  }
  const nc = nowcast;
  return nc.between(f.a, f.b, viewOfMap().view).then((url) => {
    if (tl.current !== f || nowcast !== nc) return null;
    if (!url) return showRadarFrame({ kind: 'radar', t: f.a.time, path: f.a.path }, f);
    ncOverlay.setBounds(L.latLngBounds(nc.bounds));
    ncOverlay.setUrl(url);
    if (!map.hasLayer(ncOverlay)) ncOverlay.addTo(map);
    snow?.update();
    const drop = () => { if (tl.current === f) for (const l of radarLayers.values()) if (map.hasLayer(l)) l.setOpacity(0); busy(0); };
    const shown = imageShown(ncOverlay.getElement()).then(drop);
    // nächste Messung schon laden, damit der Wechsel nicht flackert
    const nf = nextRadar(tl.idx);
    if (nf) { const next = radarLayer(nf.path); if (!map.hasLayer(next)) next.setOpacity(0).addTo(map); }
    return shown;
  }, (e) => {
    if (nowcast !== nc || tl.current !== f) return null;
    if (e?.worker) { nowcast.dispose(); nowcast = null; return showInterFrame(f); }
    return showRadarFrame({ kind: 'radar', t: f.a.time, path: f.a.path }, f);
  });
}

/** Hochrechnung nicht möglich (z. B. Kacheln nicht lesbar): Modellprognose zeigen */
function nowcastFailed() {
  ncFailed = true;
  const t = tl.current?.t;
  buildFrames();
  const k = tl.frames.findIndex((fr) => fr.t >= t);
  tl.select(k < 0 ? tl.frames.length - 1 : k);
}

// ---------------- Modell-Raster (Open-Meteo, ein Aufruf mit Mehrfachkoordinaten) ----------------

/** Deckt das Modell-Raster die Karte ab, mit mindestens need Punkten (die Wolken nachts kommen mit weniger aus)? */
function modelCovers(need = MAX_GRID_POINTS) {
  if (!model || Date.now() - model.at > MODEL_TTL || model.points < need) return false;
  const b = map.getBounds();
  const m = model.bounds;
  const z = map.getZoom();
  return b.getSouth() >= m.s && b.getNorth() <= m.n && b.getWest() >= m.w && b.getEast() <= m.e && Math.abs(z - model.zoom) < 1;
}

function loadModel(what = 'Modell-Prognose', points = MAX_GRID_POINTS) {
  if (modelCovers(points)) return Promise.resolve(model);
  if (modelPromise) return modelPromise;
  const b = map.getBounds().pad(RM.modelPad);
  busy(+1);
  modelPromise = modelFor({ s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() }, points, map.getZoom())
    .then((m) => {
      model = Object.assign(m, { points });
      imgs.clear();
      if (/^(Modell|Wolken)/.test(els.status.textContent)) status('');
      return model;
    })
    .catch((err) => { status(`${what} nicht verfügbar: ${errorText(err)}`, 'error'); throw err; })
    .finally(() => { modelPromise = null; busy(-1); });
  return modelPromise;
}

// ---------------- Status ----------------

const TILE_ERROR = 'Radarbilder konnten nicht geladen werden.';
let statusKind = '', statusMsg = '', loadingT = 0;
function status(msg, kind = 'info') {
  if (!els.status) return;
  statusKind = msg ? kind : '';
  statusMsg = msg;
  els.status.innerHTML = msg ? esc(msg) : '';
  els.status.className = `map-status ${kind}`;
  els.status.hidden = !msg;
  if (!msg) busy(0);
}
/** Hinweis auf fehlende Radarkacheln entfernen (andere Hinweise bleiben) */
function clearTileError() { if (statusMsg === TILE_ERROR) status(''); }
function showLoading() {
  if (statusKind === 'error') return;
  els.status.className = 'map-status loading';
  els.status.innerHTML = '<span class="dot-spin" aria-hidden="true"></span>Lädt …';
  els.status.hidden = false;
}
// lädt etwas Sichtbares? (das nächste Bild lädt beim Abspielen unsichtbar vor: zählt nicht)
const isBusy = () => loading > 0 || [...loadingLayers].some((l) => l.options.opacity > 0);
/** „Lädt …“ erst nach RADAR_MAP.loadingDelayMs zeigen (Bilder aus dem Speicher sind schneller gemalt: kein Aufblitzen) */
function busy(delta) {
  loading = Math.max(0, loading + delta);
  if (isBusy()) {
    if (!loadingT && !els.status.classList.contains('loading')) loadingT = setTimeout(() => { loadingT = 0; if (isBusy()) showLoading(); }, RM.loadingDelayMs);
    return;
  }
  clearTimeout(loadingT); loadingT = 0;
  if (statusKind !== 'error' && els.status.classList.contains('loading')) { els.status.hidden = true; els.status.innerHTML = ''; els.status.className = 'map-status'; }
}
