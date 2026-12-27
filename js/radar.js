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
// bleibt gespeichert. Die Wolkenebene hat ein eigenes Modul (js/radar-clouds.js): im Modus „Radar“ das
// Satellitenbild des DWD, sonst die Open-Meteo-Bedeckung.
// Hinweis: RainViewer bietet seit 2026 im freien Zugang keinen Nowcast mehr und Kacheln nur bis Zoom 7
// (darüber wird hochskaliert); der DWD liefert 1-km-Raster (Kacheln bis DWD_RADAR.maxZoom).
// Aufteilung: hier Karte, Ebenen, Bildliste und Modell-Raster; Zustand in js/radar-state.js, was ein Bild zeigt in
// js/radar-show.js, Hochrechnung in js/radar-nowcast.js, Vorladen in js/radar-preload.js, Hinweise in js/radar-status.js,
// Bilderfolge in js/radar-frames.js, Regler und Abspielen in js/radar-timeline.js, Modellbilder in js/radar-model.js.
// Solange ein Ort gewählt und das Radar zu ist, liegen Bildliste, Kacheln der Messungen und die fertig gerechnete
// Hochrechnung für den Ausschnitt bereit, mit dem das Radar öffnet (prepareRadar) – Abspielen läuft sofort.
import { uiIcon } from './icons.js';
import { errorText } from './api.js';
import { fmtTime, fmtWeekdayShort, dayKey } from './time.js';
import { reducedMotion, isOffline } from './util.js';
import { MAP_BASE, mapCredit } from './credits.js';
import { radarList, radarListFits, dwdMissing } from './radar-source.js';
import { radarState, takeList, nextFrames } from './radar-state.js';
import { createNowcast } from './radar-nowcast.js';
import { createPreload } from './radar-preload.js';
import { createStatus } from './radar-status.js';
import { createFrames } from './radar-show.js';
import { createSnowfall } from './snowfall.js';
import { createTimeline } from './radar-timeline.js';
import { createRadarPlace } from './radar-place.js';
import { openRadarInfo, legendBar } from './radar-info.js';
import { RADAR_SURE_MIN } from './config/thresholds.js';
import { MODEL_TTL, modelFor, imageCache } from './radar-model.js';
import { createClouds } from './radar-clouds.js';
import { storage } from './state.js';
import { onThemeChange } from './theme.js';
import { OSM_URL, OSM_MAX_ZOOM, LEAFLET_DIR as LEAFLET } from './config/sources.js';
import { RADAR_REFRESH_MS, NOWCAST_STEP_MIN } from './config/timing.js';
import { MODEL_GRID, STORE } from './config/tuning.js';
import { RADAR_MAP as RM } from './config/display.js';

const MAX_GRID_POINTS = MODEL_GRID.maxPoints;  // Rasterpunkte pro Modellabfrage für die Karte (ein Aufruf)
const AUTO_REFRESH = RADAR_REFRESH_MS.check;   // Prüfabstand, solange das Radar offen ist (lädt nur, wenn laut listDue ein neues Bild fällig ist)
const AUTO_REBUILD = RADAR_REFRESH_MS.rebuild; // sonst (und im Morgen-Modus) regelmäßig auffrischen

const st = radarState();
const saved = storage.read('mapLayers', {});
Object.assign(st.layers, { rain: saved?.rain !== false, cloud: saved?.cloud === true });
const { layers } = st;
let L = null, map = null, places = null; // places: Schild des Orts und angetippter Ort (js/radar-place.js)
let app = {};            // { now, onPick, onFrame } (js/app.js: placeWeather, …)
let demo = false;        // erster Start: Die Karte läuft als Hintergrund, ohne Bedienung
let root = null, els = {};
let stat = null;         // Hinweise über der Karte (js/radar-status.js)
let tl = null;           // Zeitleiste: Bilderfolge, gewähltes Bild, Abspielen (js/radar-timeline.js)
let frames = null;       // Bilder auf der Karte (js/radar-show.js)
let clouds = null;       // Wolkenebene (js/radar-clouds.js)
let snow = null;         // Schneeflocken über Schneegebieten (js/snowfall.js)
let modelPromise = null, listPromise = null;
const imgs = imageCache(STORE.images); // Modell- und Wolkenbilder (Blob-URLs)
const status = (msg, kind) => stat.status(msg, kind);
const busy = (delta) => stat.busy(delta);
const nc = createNowcast(st, { query: () => viewOfMap(), busy });
const preload = createPreload(st, { nc, query: () => map && mapQuery(), listDue: (q) => listDue(q), needList: (q) => needList(q) });

// ---------------- Leaflet laden ----------------

let leafletPromise = null;
/** Leaflet einmal laden (mehrere Aufrufe teilen sich das Laden); nach einem Fehler beim nächsten Mal erneut */
export function loadLeaflet() {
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

/** o: { now: (t, past) => Wetter am gewählten Ort (js/radar-place.js), onPick: (Ort) => void, onFrame: ({ time, kind }) => void } */
export function initRadarView(el, o) {
  root = el;
  app = o;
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
        <button type="button" class="map-btn map-grow" data-action="radar-grow" aria-label="Radar vergrößern">${uiIcon('expand')}</button>
        <button type="button" class="map-btn map-shrink" data-action="radar-shrink">${uiIcon('close')}Schließen</button>
        <div class="map-side">
          <button type="button" class="map-btn" data-map="in" aria-label="Hineinzoomen">${uiIcon('plus')}</button>
          <button type="button" class="map-btn" data-map="out" aria-label="Herauszoomen">${uiIcon('zoom-out')}</button>
          <button type="button" class="map-btn" data-map="center" aria-label="Auf Ort zentrieren">${uiIcon('location')}</button>
        </div>
        <div class="map-status" role="status" aria-live="polite" hidden></div>
      </div>
      <div class="map-panel">
        <div class="rp" inert><div>
          <div class="rp-text" role="status"></div>
          <button type="button" class="rp-x" aria-label="Ort schließen">${uiIcon('close')}</button>
        </div></div>
        <div class="layer-row" role="group" aria-label="Ebenen">
          <button type="button" class="layer-chip" data-layer="rain" aria-pressed="${layers.rain}"><i class="c-rain" aria-hidden="true"></i>Regen</button>
          <button type="button" class="layer-chip" data-layer="cloud" aria-pressed="${layers.cloud}"><i class="c-cloud" aria-hidden="true"></i>Wolken</button>
          <span class="layer-note"${layers.cloud && layers.rain ? '' : ' hidden'}>Wolken: lädt …</span>
        </div>
        <div class="tl-row">
          <button type="button" class="play-btn" data-map="play" aria-label="Abspielen" aria-pressed="false">${uiIcon('play')}</button>
          <div class="tl-info"><div class="tl-clock"><span class="tl-time">–</span><span class="tl-in"></span></div><span class="tl-kind"></span></div>
          <div class="scale" aria-hidden="true">
            <span>Regen</span>${legendBar(false)}
            <span>Schnee</span>${legendBar(true)}
          </div>
        </div>
        <div class="rp-grow"><div class="rp-bars" role="img" aria-label="Regen am angetippten Ort"></div></div>
        <div class="tl-track">
          <input type="range" class="tl" min="0" max="1" step="1" value="0" aria-label="Zeitpunkt">
          <span class="tl-now" aria-hidden="true" hidden></span>
          <span class="tl-end" aria-hidden="true"></span><span class="tl-end r" aria-hidden="true"></span>
        </div>
      </div>
    </div>`;
  els = {
    map: root.querySelector('#map'), status: root.querySelector('.map-status'), tl: root.querySelector('.tl'),
    time: root.querySelector('.tl-time'), where: root.querySelector('.tl-in'), kind: root.querySelector('.tl-kind'), now: root.querySelector('.tl-now'), ends: [...root.querySelectorAll('.tl-end')],
    play: root.querySelector('.play-btn'), scale: root.querySelector('.scale'), note: root.querySelector('.layer-note'),
  };
  stat = createStatus(els.status);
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
    else if (a === 'center' && st.place) map.setView([st.place.lat, st.place.lon], Math.max(map.getZoom(), RM.zoom));
    else if (a === 'play') tl.toggle();
  });
  root.addEventListener('change', (e) => {
    if (e.target.name === 'map-mode') setMode(e.target.value);
  });
  window.addEventListener('online', () => st.visible && refresh());
  onThemeChange(() => { if (clouds && layers.cloud && tl.current) clouds.show(tl.current); });
  window.addEventListener('offline', () => st.visible && status('Offline – Karte und Radar sind nicht verfügbar.', 'error'));
}

/** Beim Anzeigen des Radar-Tabs aufrufen */
/** start: erster Start (js/first-start.js) – Deutschland als laufender Hintergrund */
export async function showRadar(p, zone, { start = false } = {}) {
  st.visible = true;
  demo = start;
  st.place = p;
  st.tz = zone || st.tz;
  try {
    L = await loadLeaflet();
  } catch {
    status('Die Kartenbibliothek konnte nicht geladen werden.', 'error');
    return;
  }
  // inzwischen weggewechselt (oder ein neuerer Aufruf für einen anderen Ort): nichts anstoßen, keine Animation
  if (!st.visible || st.place !== p) return;
  if (!map) createMap();
  map.invalidateSize();
  const size = [els.map.clientWidth, els.map.clientHeight];
  if (size.every((v) => v > 0) && String(size) !== String(storage.read('mapSize', null))) storage.write('mapSize', size); // fürs Vorladen
  if (st.place && (!st.centered || st.centered.lat !== st.place.lat || st.centered.lon !== st.place.lon)) {
    map.setView([st.place.lat, st.place.lon], RM.zoom, { animate: false });
    st.centered = st.place;
    st.model = null;
  } else if (!st.place && !st.centered) {
    showGermany();
    st.centered = {};
  }
  places.draw();
  await refresh();
  if (!document.hidden && st.visible) snow.start();
  if (demo && st.visible && !reducedMotion()) tl.play();
}

/** Ganz Deutschland, beim ersten Start über dem Blatt (padBottom px) */
function showGermany(padBottom = startPad) { map.fitBounds(RM.germany, { animate: false, paddingBottomRight: [0, padBottom] }); }
let startPad = 0;
/** Höhe des Blatts vom ersten Start (px): Die Karte rückt Deutschland darüber, die Quellenangabe steht direkt darauf */
export function radarStartPad(px) {
  startPad = px;
  root.querySelector('.radar').style.setProperty('--start-pad', `${px}px`);
  if (map && demo) showGermany();
}
/** Erster Start: zum Standort fliegen; Promise, erfüllt, wenn die Karte dort ist */
export function radarFlyTo(p) {
  if (!map || !st.visible) return Promise.resolve();
  tl.stop();
  st.place = p;
  places.draw();
  return new Promise((done) => {
    map.once('moveend', done);
    setTimeout(done, (RM.flyS + 1) * 1000); // falls die Karte nicht meldet
    map.flyTo([p.lat, p.lon], RM.placeZoom, { duration: RM.flyS });
  }).then(() => { st.centered = null; });
}
/** Neue Wetterdaten: Schild am Ort nachführen */
export function refreshRadarPlace() { if (st.visible && places) { places.draw(); tl.relabel(); } }
/** Übersicht im breiten Fenster: Dort fehlt der Umschalter „Morgen“ */
export function radarModeNow() {
  const r = root.querySelector('[name="map-mode"][value="radar"]');
  if (!r.checked) { r.checked = true; setMode('radar'); }
}

/** Zeitzone des Ortes nachreichen (Beschriftung) */
export function setRadarTz(zone) {
  if (!zone || zone === st.tz) return;
  st.tz = zone;
  if (tl?.frames.length) tl.select(tl.idx);
}

/** Radar verlassen oder verkleinern: Der Film hält an und steht wieder auf jetzt */
export function radarNow() {
  if (!tl) return;
  tl.stop();
  if (tl.nowIdx >= 0 && tl.idx !== tl.nowIdx) tl.select(tl.nowIdx);
}

export function hideRadar() {
  radarNow();
  st.visible = false;
  snow?.stop();
  places?.close();
}

/**
 * Radar für den gewählten Ort bereitlegen, solange es zu ist (js/radar-preload.js: prepare).
 * ncAfter: () => Promise – die Hochrechnung erst danach anstoßen (js/app.js: erst „Regen in X Minuten“ für Heute)
 */
export function prepareRadar(p, o = {}) { if (root) preload.prepare(p, o); }

// ---------------- Karte ----------------

function createMap() {
  map = L.map(els.map, {
    zoomControl: false, minZoom: RM.minZoom, maxZoom: RM.maxZoom, worldCopyJump: true, fadeAnimation: false,
    zoomSnap: 0, zoomDelta: 1, wheelPxPerZoomLevel: RM.wheelPx, tapTolerance: RM.tapTolerance, center: st.place ? [st.place.lat, st.place.lon] : RM.center, zoom: RM.zoom,
  });
  map.attributionControl.setPrefix(false); // Leaflet steht im Infoblatt
  // Infoknopf unten rechts, über der Quellenzeile (Leaflet stapelt spätere Steuerelemente unten darüber)
  const Info = L.Control.extend({
    options: { position: 'bottomright' },
    onAdd() {
      const b = L.DomUtil.create('button', 'map-btn map-info');
      b.type = 'button';
      b.setAttribute('aria-label', 'Was zeigt die Karte?');
      b.innerHTML = uiIcon('info');
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, 'click', () => openRadarInfo({ dwdDown: dwdGone }));
      return b;
    },
  });
  new Info().addTo(map);
  const base = L.tileLayer(OSM_URL, {
    maxZoom: OSM_MAX_ZOOM, className: 'base-tiles', updateWhenIdle: true, keepBuffer: 1,
    attribution: MAP_BASE,
  }).addTo(map);
  let baseErrors = 0;
  base.on('tileerror', () => { if (++baseErrors >= RM.errors.base) status('Kartenkacheln konnten nicht geladen werden.', 'error'); });
  base.on('tileload', () => { if (baseErrors) baseErrors = Math.max(0, baseErrors - 1); });
  attr = '';
  setAttribution(st.rv?.src.id);
  map.createPane('wx');
  map.getPane('wx').style.zIndex = RM.pane.radar;
  map.getPane('wx').style.pointerEvents = 'none';
  map.getPane('wx').style.display = layers.rain ? '' : 'none';
  map.createPane('clouds');
  map.getPane('clouds').style.zIndex = RM.pane.clouds;
  map.getPane('clouds').style.pointerEvents = 'none';
  clouds = createClouds({
    L, map, imgs, busy,
    model: { get: () => st.model, covers: modelCovers, load: loadModel },
    frame: () => tl.current, span: () => (tl.frames.length ? [tl.frames[0].t, tl.frames.at(-1).t] : [Date.now() / 1000]),
    radarMode: () => st.mode === 'radar', on: () => layers.cloud, tz: shownTz,
    changed: () => {
      updateNote();
      updateAttribution();
      if (!layers.rain && tl.current) els.kind.textContent = frameLabel(tl.current, tl.idx === tl.nowIdx).kind;
    },
  });
  updateNote();
  places = createRadarPlace({
    map, L, tl, panel: root.querySelector('.map-panel'), place: () => st.place, now: (t, past) => app.now(t, past), known: (p) => app.known(p), tz: () => st.tz,
    onPick: (p) => app.onPick(p), enabled: () => !demo && st.mode === 'radar', changed: placeChanged,
  });
  // Karte wächst oder schrumpft (breites Fenster): Mitte behalten
  new ResizeObserver(() => { if (els.map.clientWidth) map.invalidateSize({ animate: false, debounceMoveend: true }); }).observe(els.map);
  let t = 0;
  map.on('moveend', () => { clearTimeout(t); t = setTimeout(onMoveEnd, RM.moveDebounceMs); });
  frames = createFrames(st, { L, map, tl, nc, stat, imgs, modelCovers, loadModel, query: viewOfMap, changed: () => snow?.update(), ncFailed: nowcastFailed });
  map.createPane('snow');
  map.getPane('snow').style.zIndex = RM.pane.snow;
  map.getPane('snow').style.pointerEvents = 'none';
  snow = createSnowfall({ L, map, pane: 'snow', snowAt: frames.snowAt, reduced: reducedMotion });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) snow.stop();
    else if (st.visible) { snow.start(); refresh({ auto: true }); }
  });
  // neue Radarbilder kommen alle 5 min (DWD) bzw. 10 min (RainViewer): nur solange das Radar sichtbar ist nachsehen – alle 10 s, ob
  // ein Bild fällig ist (dann Radarliste laden), sonst einmal pro Minute die Bilderfolge auffrischen
  let lastAuto = 0;
  setInterval(() => {
    if (!st.visible || document.hidden) return;
    const due = st.mode === 'radar' && listDue();
    if (!due && Date.now() - lastAuto < AUTO_REBUILD) return;
    lastAuto = Date.now();
    refresh({ auto: true });
  }, AUTO_REFRESH);
}

function onMoveEnd() {
  // anderer Ausschnitt: andere Quelle, oder der geladene DWD-Ausschnitt reicht nicht mehr
  const moved = st.mode === 'radar' && st.rv && !radarListFits(st.rv, mapQuery()) ? refresh({ auto: true }) : null;
  // läuft der Film, die Bilder des neuen Ausschnitts gleich vorladen (sonst lädt jedes erst, wenn es dran ist)
  if (tl.playing) (moved || Promise.resolve()).then(() => { if (tl.playing) preparePlay(); }, () => {});
  const f = tl.current;
  if (f?.kind === 'model' && !modelCovers()) loadModel().then(() => tl.select(tl.idx)).catch(() => {});
  if ((f?.kind === 'nowcast' || f?.kind === 'inter') && !nc.covers()) tl.select(tl.idx);
  if (f && f.kind !== 'model' && layers.cloud && clouds.stale(f)) clouds.show(f);
  updateNote();
}

// ---------------- Ebenen ----------------

function toggleLayer(name, chip) {
  if (!(name in layers)) return;
  layers[name] = !layers[name];
  chip.setAttribute('aria-pressed', String(layers[name]));
  storage.write('mapLayers', layers);
  els.scale.hidden = !layers.rain;
  if (!map) return;
  updateNote();
  updateAttribution();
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
  if (st.mode === 'radar') await needList(mapQuery());
  if (st.mode === 'tomorrow') loadModel().catch(() => {});
  buildFrames(auto);
}

/** Kartenausschnitt (Mitte auf -180…180 gerückt) und Zoom – danach wählt js/radar-source.js die Quelle */
function mapQuery() {
  const b = map.getBounds(), raw = map.getCenter(), c = raw.wrap(), d = c.lng - raw.lng;
  return { view: { s: b.getSouth(), w: b.getWest() + d, n: b.getNorth(), e: b.getEast() + d }, zoom: map.getZoom(), lat: c.lat, lon: c.lng };
}

/** Bildliste neu holen? (neues Bild fällig, oder der Ausschnitt braucht eine andere Quelle bzw. einen größeren DWD-Ausschnitt) */
const listDue = (q = mapQuery()) => !st.rv || st.rv.src.due(st.rv) || !radarListFits(st.rv, q);

/** Bildliste holen, wenn nötig (mehrere Aufrufe teilen sich den Abruf) */
const needList = async (q) => { if (listDue(q)) await (listPromise ||= loadRadarList(q).finally(() => { listPromise = null; })); };

let attr = '', attrId = '';
/** Quellenangabe: gezeigte Radarquelle id, dazu Modell (Regen nach der Hochrechnung, „Morgen“) und Wolken */
function setAttribution(id) {
  attrId = id;
  updateAttribution();
}
function updateAttribution() {
  if (!map) return; // ohne Karte (Vorladen): beim Anlegen der Karte
  const cs = layers.cloud ? clouds?.source : '', sat = cs === 'sat' || cs === 'mix';
  const a = mapCredit(attrId, { model: layers.cloud || tl.current?.kind === 'model' || !!places?.weather, sat });
  if (a === attr) return;
  if (attr) map.attributionControl.removeAttribution(attr);
  map.attributionControl.addAttribution((attr = a));
}

/** Zeitzone der Uhrzeiten: die des angetippten Orts, solange er offen ist, sonst die des gewählten */
const shownTz = () => places?.zone || st.tz;
let labelTz = '', labelName = '';
/** Angetippter Ort geöffnet, geschlossen oder sein Wetter da: Quellenvermerk, und die Uhrzeit folgt seiner Zeitzone */
function placeChanged() {
  updateAttribution();
  const tz = shownTz(), name = places?.name || '';
  if (tz === labelTz && name === labelName) return;
  labelTz = tz; labelName = name;
  tl.relabel();
  updateNote();
}

let dwdGone = false; // Ausschnitt gehört zum DWD-Radar, der ist aber gerade nicht erreichbar (die Karte zeigt RainViewer)
/** Hinweis neben den Ebenen-Schaltern: fehlt der DWD-Radar, nur das; sonst (Regen und Wolken an) woher die Wolken kommen */
function updateNote() {
  dwdGone = !!map && st.mode === 'radar' && !!st.rv && st.rv.src.id !== 'dwd' && dwdMissing(mapQuery());
  const show = layers.rain && (dwdGone || layers.cloud);
  els.note.hidden = !show;
  els.note.classList.toggle('warn', show && dwdGone);
  if (show) els.note.textContent = dwdGone ? 'DWD-Radar nicht erreichbar' : clouds?.note ?? 'Wolken: lädt …';
}

/** Bildliste für den Ausschnitt q laden (Karte bzw. beim Vorladen der erwartete Ausschnitt) */
async function loadRadarList(q) {
  busy(+1);
  try {
    const list = await radarList(q);
    if (!list.past.length) throw Object.assign(new Error('leer'), { kind: 'empty' });
    const { other, stale } = takeList(st, list);
    if (stale) nc.reset();
    if (other) {
      // die Kachelebenen gehören zur alten Liste (Kacheln ganz im alten wie im neuen Ausschnitt rechnen gleich und kommen
      // aus dem Speicher, js/dwd-radar.js)
      frames?.clear(true);
      setAttribution(list.src.id);
    }
    status('');
  } catch (e) {
    status(`Radar nicht verfügbar: ${e.kind === 'empty' ? 'keine aktuellen Radarbilder.' : errorText(e)}`, 'error');
  } finally {
    busy(-1);
  }
}

/** Bilderfolge aufbauen; keep: nur bei Änderung, gewählte Zeit (bzw. „neuestes Bild“) beibehalten */
function buildFrames(keep = false) {
  const next = nextFrames(st, { frames: tl.frames, current: tl.current, atNow: tl.idx === tl.nowIdx }, Math.floor(Date.now() / 1000), keep);
  if (!next) return;
  frames.prune();
  updateNote();
  tl.set(next.frames, next.nowIdx, next.idx);
}

/** Hochrechnung nicht möglich (z. B. Kacheln nicht lesbar): Modellprognose zeigen */
function nowcastFailed() {
  st.ncFailed = true;
  const t = tl.current?.t;
  buildFrames();
  const k = tl.frames.findIndex((f) => f.t >= t);
  tl.select(k < 0 ? tl.frames.length - 1 : k);
}

function setMode(m) {
  if (m === st.mode) return;
  tl.stop();
  st.mode = m;
  places?.close();
  frames?.clear(); // die Karte lädt vielleicht noch
  refresh();
}

// ---------------- Frames anzeigen ----------------

/**
 * Bild der Zeitleiste auf der Karte zeigen (js/radar-timeline.js ruft das beim Wählen auf).
 * @returns Promise, erfüllt, sobald das Bild steht (oder nicht zu zeigen ist) – beim Abspielen wartet die Zeitleiste darauf
 */
function showFrame(f) {
  const ready = frames.show(f);
  clouds.show(f);
  snow?.update();
  updateAttribution();
  places?.draw();
  app.onFrame?.(frameLabel(f, tl.idx === tl.nowIdx));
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
  const film = () => { if (tl.frames.some((f) => f.kind === 'nowcast' || f.kind === 'inter')) nc.load().catch(() => {}); };
  const list = st.rv, run = ++playRun;
  // Play am Ende beginnt beim ältesten Bild, sonst geht es ab dem gewählten weiter (js/radar-timeline.js)
  const from = tl.idx >= tl.frames.length - 1 ? 0 : tl.current?.t || 0;
  if (list && st.mode === 'radar') preload.warmTiles(list, mapQuery(), () => st.visible && st.rv === list && run === playRun, film, from).catch(film);
  else film();
}

function frameLabel(f, newest) {
  const now = Math.floor(Date.now() / 1000);
  const tz = shownTz(), clock = (z) => `${dayKey(f.t, z) === dayKey(now, z) ? '' : fmtWeekdayShort(f.t, z) + ' '}${fmtTime(f.t, z)}`;
  const time = clock(tz);
  // Ort in einer anderen Zeitzone als der gewählte oder das Gerät: Ortsname neben der Uhrzeit
  const zone = places?.zone && (time !== clock(st.tz) || time !== clock()) ? places.name || 'Ortszeit' : '';
  // Modus „Radar“: wie weit das Bild von jetzt entfernt ist (beim neuesten steht es darunter; „Morgen“ nennt den Tag)
  const min = newest || st.mode !== 'radar' ? 0 : Math.round((f.t - now) / 60 / NOWCAST_STEP_MIN) * NOWCAST_STEP_MIN;
  const gap = min ? `${min < 0 ? 'vor' : 'in'} ${Math.abs(min)} min` : '';
  const where = gap && zone ? `${gap} · ${zone}` : gap || (places?.name && zone ? `in ${zone}` : zone);
  // ohne Regen: woher die Wolken kommen (wie der Hinweis neben den Ebenen-Schaltern)
  const cs = clouds?.source;
  if (!layers.rain) return { time, where, kind: layers.cloud ? `Wolken · ${cs === 'sat' || cs === 'mix' ? 'Satellit' : cs === 'loading' ? 'lädt …' : 'Modell'}` : '', model: true };
  if (f.kind === 'radar' || f.kind === 'inter') return { time, where, kind: newest ? 'Radar · neuestes Bild' : 'Radar · gemessen' };
  if (f.kind === 'nowcast') return { time, where, kind: f.lead > RADAR_SURE_MIN ? 'Prognose · unsicher' : 'Hochrechnung', model: true };
  return { time, where, kind: 'Ein Modell von vielen', model: true }; // die Stundenleiste mischt viele (js/rain.js) und kann abweichen
}

/** Ausschnitt und Zoom der Karte für die Hochrechnung (ungerückt wie die Karte selbst) */
function viewOfMap() {
  const b = map.getBounds();
  return { view: { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() }, zoom: map.getZoom() };
}

// ---------------- Modell-Raster (Open-Meteo, ein Aufruf mit Mehrfachkoordinaten) ----------------

/** Deckt das Modell-Raster die Karte ab, mit mindestens need Punkten (die Wolken nachts kommen mit weniger aus)? */
function modelCovers(need = MAX_GRID_POINTS) {
  if (!st.model || Date.now() - st.model.at > MODEL_TTL || st.model.points < need) return false;
  const b = map.getBounds();
  const m = st.model.bounds;
  const z = map.getZoom();
  return b.getSouth() >= m.s && b.getNorth() <= m.n && b.getWest() >= m.w && b.getEast() <= m.e && Math.abs(z - st.model.zoom) < 1;
}

function loadModel(what = 'Modell-Prognose', points = MAX_GRID_POINTS) {
  if (modelCovers(points)) return Promise.resolve(st.model);
  if (modelPromise) return modelPromise;
  const b = map.getBounds().pad(RM.modelPad);
  busy(+1);
  modelPromise = modelFor({ s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() }, points, map.getZoom())
    .then((m) => {
      st.model = Object.assign(m, { points });
      imgs.clear();
      stat.clear(/^(Modell|Wolken)/);
      return st.model;
    })
    .catch((err) => { status(`${what} nicht verfügbar: ${errorText(err)}`, 'error'); throw err; })
    .finally(() => { modelPromise = null; busy(-1); });
  return modelPromise;
}
