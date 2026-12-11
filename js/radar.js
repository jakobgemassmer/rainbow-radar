// Radar-Karte (Leaflet, lokal eingebunden).
// Modus "Radar":  RainViewer-Radar der letzten 1,5 h (gemessen, selbst eingefärbt: js/radar-tiles.js),
//                 alle 10 min; dazwischen je ein Zwischenbild aus beiden Messungen entlang der Zugbahn
//                 (js/nowcast.js, interpolateFrame), damit die Zeitachse durchgehend in 5-min-Schritten läuft
//                 + eigene Radar-Hochrechnung bis +1,5 h in 5-min-Schritten (js/nowcast.js: Zugbahn,
//                 gerechnet im Web Worker). Bis +50 min „Hochrechnung“, danach „Prognose · unsicher“.
//                 Fällt die Hochrechnung aus, wird wie bisher das Open-Meteo-Modell gezeigt.
// Modus "Morgen": Modell-Niederschlag bis zum Ende des nächsten Tages als weich interpoliertes Overlay.
// Ebenen: Regen (Radar/Hochrechnung/Modell) und Wolken (Open-Meteo-Bedeckung, stündlich, zeitlich
// interpoliert) lassen sich unabhängig ein- und ausschalten; die Auswahl bleibt gespeichert.
// Hinweis: RainViewer bietet seit 2026 im freien Zugang keinen Nowcast mehr und Kacheln nur bis Zoom 7
// (darüber wird hochskaliert).
import { uiIcon } from './icons.js';
import { fetchJSON, errorText } from './api.js';
import { fmtTime, fmtWeekdayShort, dayKey } from './time.js';
import { esc, reducedMotion } from './util.js';
import { buildNowcast, lon2px, lat2px } from './nowcast.js';
import { SCALE_CSS, SNOW_SCALE_CSS, TILE, SNOW, loadDbzTile, peekTileVals, isSnow, radarGridLayer, paintSmooth } from './radar-tiles.js';
import { createSnowfall } from './snowfall.js';
import { modelImage, modelLattice, pointEntry, assembleModel, cloudAt, cloudImage } from './model-render.js';
import { storage } from './state.js';
import { isDark, onThemeChange } from './theme.js';

export const RV_URL = 'https://api.rainviewer.com/public/weather-maps.json';
// Antwortfelder nur in erwarteter Form übernehmen (Kacheln nur von RainViewer)
export const RV_HOST = /^https:\/\/([a-z0-9-]+\.)*rainviewer\.com$/;
export const RV_PATH = /^\/[\w\/.-]{1,200}$/;
export const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const MODEL_URL = 'https://api.open-meteo.com/v1/forecast';
const LEAFLET = 'vendor/leaflet-1.9.4/';
const FRAME_MS = 650;
const RADAR_OPACITY = 0.8;
const MAX_GRID_POINTS = 240;  // Rasterpunkte pro Modellabfrage für die Karte (ein Aufruf)
const MODEL_MIN_INTERVAL = 15000;
const MODEL_TTL = 30 * 60 * 1000;
const NC_LEADS = Array.from({ length: 18 }, (_, k) => 5 * (k + 1)); // 5…90 Minuten nach dem neuesten Radarbild
// Bis hierher (Minuten) trifft die Hochrechnung laut Nachprüfung noch gut; danach Hinweis „unsicher“
const NC_SURE = 50;
const PAST_SPAN = 90 * 60;
const RV_TTL = 5 * 60 * 1000;      // Radarliste höchstens so alt
const AUTO_REFRESH = 10 * 1000;    // Prüfabstand, solange das Radar offen ist (lädt nur, wenn laut radarDue ein neues Bild fällig ist)
const AUTO_REBUILD = 60 * 1000;    // sonst (und im Morgen-Modus) wie bisher einmal pro Minute auffrischen  // angezeigte Vergangenheit (Sekunden); für die Hochrechnung werden alle Bilder genutzt

// RainViewer liefert alle 10 min ein Bild, meist schon unter einer Minute nach seiner Uhrzeit.
const RV_STEP = 600, RV_GRACE = 30;      // s: Bildabstand, Wartezeit nach der Bilduhrzeit
const RV_RETRY = 10 * 1000;              // ms: so oft nachsehen, solange das fällige Bild noch fehlt
const RV_LATE = 10 * 60;                 // s: fehlt es länger, nur noch alle RV_TTL (Störung bei RainViewer)

/**
 * Radarliste neu laden? Richtet sich nach dem 10-min-Takt statt nach dem Alter der Liste:
 * vor dem nächsten fälligen Bild nicht (spätestens nach 2 × RV_TTL zur Sicherheit doch),
 * ab 30 s nach der Bilduhrzeit alle 10 s, bis es da ist; bleibt es lange aus, nur noch alle RV_TTL.
 * newest: Uhrzeit (s) des neuesten Bildes oder null; fetchedAt: letzter Abruf (ms).
 */
export function radarDue(newest, fetchedAt, now = Date.now()) {
  const age = now - fetchedAt;
  if (!newest) return age > RV_TTL;
  const late = now / 1000 - (newest + RV_STEP + RV_GRACE);
  if (late < 0) return age > 2 * RV_TTL;
  return age > (late > RV_LATE ? RV_TTL : RV_RETRY);
}

let L = null, map = null, base = null, marker = null, overlay = null, ncOverlay = null;
let nowcast = null, ncPromise = null, ncAbort = null, ncFailed = false;
let root = null, els = {};
let mode = 'radar';
let place = null, tz = 'UTC';
let rv = null;           // { host, past:[{time,path}], at }
let rvPromise = null;
let frames = [];         // [{ t, kind:'radar'|'inter'|'nowcast'|'model', path?, a?, b?, lead?, series? }]
let idx = 0, nowIdx = 0;
let playing = false, timer = 0;
let tlUnit = 1;          // Sekunden je Reglerschritt (kleinster Bildabstand) – der Regler läuft nach der Uhrzeit
const radarLayers = new Map();
let model = null;        // { at, zoom, bounds:{s,w,n,e}, nx, ny, minutely:{t[], v[][]}, hourly:{t[], v[][]} }
let modelPromise = null, lastModelFetch = 0;
const imgCache = new Map();
let baseErrors = 0, radarErrors = 0, loading = 0;
const loadingLayers = new Set();
let visible = false;
let cloudOverlay = null;
let snow = null;         // Schneeflocken über Schneegebieten (snowfall.js)
let shownModel = null;   // gezeigtes Modellbild { url, mask }
const saved = storage.read('mapLayers', {});
const layers = { rain: saved?.rain !== false, cloud: saved?.cloud === true };

// ---------------- Leaflet laden ----------------

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  return new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = LEAFLET + 'leaflet.css';
    document.head.append(css);
    const s = document.createElement('script');
    s.src = LEAFLET + 'leaflet.js';
    s.onload = () => resolve(window.L);
    s.onerror = () => reject(new Error('Leaflet konnte nicht geladen werden'));
    document.head.append(s);
  });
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
  els.tl.addEventListener('input', () => { stop(); setFrame(frameAt(+els.tl.value)); });
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-layer]');
    if (chip) { toggleLayer(chip.dataset.layer, chip); return; }
    const b = e.target.closest('[data-map]');
    if (!b || !map) return;
    const a = b.dataset.map;
    if (a === 'in') map.zoomIn();
    else if (a === 'out') map.zoomOut();
    else if (a === 'center' && place) map.setView([place.lat, place.lon], Math.max(map.getZoom(), 7));
    else if (a === 'play') (playing ? stop() : play());
  });
  root.addEventListener('change', (e) => {
    if (e.target.name === 'map-mode') setMode(e.target.value);
  });
  window.addEventListener('online', () => visible && refresh());
  onThemeChange(() => { if (map && layers.cloud && frames[idx]) showClouds(frames[idx]); });
  window.addEventListener('offline', () => visible && status('Offline – Karte und Radar sind nicht verfügbar.', 'error'));
}

/** Beim Anzeigen des Radar-Tabs aufrufen */
export async function showRadar(p, zone) {
  visible = true;
  const moved = !place || !p || place.lat !== p.lat || place.lon !== p.lon;
  place = p;
  tz = zone || tz;
  try {
    L = await loadLeaflet();
  } catch (e) {
    status('Die Kartenbibliothek konnte nicht geladen werden.', 'error');
    return;
  }
  if (!map) createMap();
  map.invalidateSize();
  if (place && moved) {
    map.setView([place.lat, place.lon], 7, { animate: false });
    marker.setLatLng([place.lat, place.lon]).addTo(map);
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
  if (frames.length && els.time) setFrame(idx);
}

export function hideRadar() {
  visible = false;
  stop();
  snow?.stop();
}

// ---------------- Karte ----------------

function createMap() {
  map = L.map(els.map, {
    zoomControl: false, minZoom: 3, maxZoom: 11, worldCopyJump: true, fadeAnimation: false,
    zoomSnap: 0, zoomDelta: 1, wheelPxPerZoomLevel: 120, tapTolerance: 15, center: place ? [place.lat, place.lon] : [51, 10], zoom: 7,
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  base = L.tileLayer(OSM_URL, {
    maxZoom: 19, className: 'base-tiles', updateWhenIdle: true, keepBuffer: 1,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  base.on('tileerror', () => { if (++baseErrors >= 4) status('Kartenkacheln konnten nicht geladen werden.', 'error'); });
  base.on('tileload', () => { if (baseErrors) baseErrors = Math.max(0, baseErrors - 1); });
  map.attributionControl.addAttribution('Radar: <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a> · Modell: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>');
  map.createPane('wx');
  map.getPane('wx').style.zIndex = 350;
  map.getPane('wx').style.pointerEvents = 'none';
  map.getPane('wx').style.display = layers.rain ? '' : 'none';
  map.createPane('clouds');
  map.getPane('clouds').style.zIndex = 340;
  map.getPane('clouds').style.pointerEvents = 'none';
  cloudOverlay = L.imageOverlay('data:,', [[0, 0], [1, 1]], { pane: 'clouds', className: 'cloud-overlay', interactive: false });
  marker = L.marker([0, 0], {
    icon: L.divIcon({ className: 'loc-pin', html: '<span></span>', iconSize: [22, 22] }),
    interactive: false, keyboard: false,
  });
  overlay = L.imageOverlay('data:,', [[0, 0], [1, 1]], { pane: 'wx', className: 'model-overlay', interactive: false, opacity: RADAR_OPACITY });
  ncOverlay = L.imageOverlay('data:,', [[0, 0], [1, 1]], { pane: 'wx', className: 'nowcast-overlay', interactive: false, opacity: RADAR_OPACITY });
  let t = 0;
  map.on('moveend', () => { clearTimeout(t); t = setTimeout(onMoveEnd, 700); });
  map.createPane('snow');
  map.getPane('snow').style.zIndex = 450;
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
    const due = mode === 'radar' && (!rv || radarDue(rv.past.at(-1)?.time, rv.at));
    if (!due && Date.now() - lastAuto < AUTO_REBUILD) return;
    lastAuto = Date.now();
    refresh({ auto: true });
  }, AUTO_REFRESH);
}

/** Fällt im gerade gezeigten Bild am Ort Schnee? (für die Schneeflocken) */
function snowAtLatLng(lat, lng) {
  const f = frames[idx];
  if (!f || !layers.rain || !map) return false;
  const ll = { lat, lng };
  if (f.kind === 'radar') {
    const z = Math.max(3, Math.min(7, Math.round(map.getZoom()))), n = 2 ** z;
    const px = Math.floor(lon2px(ll.lng, z)), py = Math.floor(lat2px(ll.lat, z));
    const ty = Math.floor(py / TILE), tx = Math.floor(px / TILE);
    if (ty < 0 || ty >= n) return false;
    const vals = peekTileVals(radarTileUrl(f.path, z, ((tx % n) + n) % n, ty));
    return !!vals && isSnow(vals[(py - ty * TILE) * TILE + (px - tx * TILE)]);
  }
  if (f.kind === 'nowcast' && nowcast && nowcastCovers()) return nowcast.snowAt(f.lead, ll.lat, ll.lng);
  if (f.kind === 'inter' && nowcast && nowcastCovers()) return nowcast.snowAt('i:' + f.a.path, ll.lat, ll.lng);
  if (f.kind === 'model' && map.hasLayer(overlay)) return modelSnowAt(shownModel, ll.lat, ll.lng);
  return false;
}

function onMoveEnd() {
  const f = frames[idx];
  if (f?.kind === 'model' && !modelCovers()) loadModel().then(() => setFrame(idx)).catch(() => {});
  if ((f?.kind === 'nowcast' || f?.kind === 'inter') && !nowcastCovers()) setFrame(idx);
  if (f && f.kind !== 'model' && layers.cloud && !modelCovers()) showClouds(f);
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
  if (frames.length) setFrame(idx);
}

// ---------------- Daten ----------------

/**
 * Radarliste laden (wenn ein neues Bild fällig ist, siehe radarDue) und Bilder neu aufbauen.
 * @param o.auto  automatisch (Zeitgeber, Rückkehr in die App): Auswahl und Abspielen bleiben,
 *                und es wird nur neu aufgebaut, wenn sich die Bilderfolge geändert hat
 */
async function refresh({ auto = false } = {}) {
  if (!map) return;
  if (navigator.onLine === false) { if (!auto) { status('Offline – Karte und Radar sind nicht verfügbar.', 'error'); buildFrames(); } return; }
  if (mode === 'radar' && (!rv || radarDue(rv.past.at(-1)?.time, rv.at))) await (rvPromise ||= loadRadarList().finally(() => { rvPromise = null; }));
  if (mode === 'tomorrow') loadModel().catch(() => {});
  buildFrames(auto);
}

async function loadRadarList() {
  busy(+1);
  try {
    const j = await fetchJSON(RV_URL, { timeout: 10000 });
    const past = (j.radar?.past || []).filter((f) => RV_PATH.test(f.path) && Number.isFinite(f.time));
    if (!past.length) throw Object.assign(new Error('leer'), { kind: 'empty' });
    if (rv?.past.at(-1)?.time !== past.at(-1).time) ncFailed = false; // neues Radarbild: Hochrechnung erneut versuchen
    rv = { host: RV_HOST.test(j.host) ? j.host : 'https://tilecache.rainviewer.com', past, at: Date.now() };
    radarErrors = 0;
    status('');
  } catch (e) {
    status(`Radar nicht verfügbar: ${e.kind === 'empty' ? 'keine aktuellen Radarbilder.' : errorText(e)}`, 'error');
  } finally {
    busy(-1);
  }
}

const frameKey = (f) => `${f.kind}|${f.t}|${f.path || ''}`;

/** Bilderfolge aufbauen; keep: nur bei Änderung, gewählte Zeit (bzw. „neuestes Bild“) beibehalten */
function buildFrames(keep = false) {
  const now = Math.floor(Date.now() / 1000);
  const before = frames, prev = frames[idx], atNow = idx === nowIdx;
  frames = [];
  if (mode === 'radar') {
    const newest = rv?.past.at(-1)?.time ?? 0;
    let prevP = null;
    for (const p of rv?.past || []) {
      if (newest - p.time > PAST_SPAN) continue;
      // Zwischenbild in der Mitte zweier Messungen im 10-min-Abstand (braucht das Rechenwerk der Hochrechnung)
      if (prevP && p.time - prevP.time === 600 && !ncFailed) frames.push({ t: prevP.time + 300, kind: 'inter', a: prevP, b: p });
      frames.push({ t: p.time, kind: 'radar', path: p.path });
      prevP = p;
    }
    nowIdx = Math.max(0, frames.length - 1);
    const last = frames.length ? frames[frames.length - 1].t : now;
    if (rv?.past.length >= 2 && !ncFailed) {
      for (const lead of NC_LEADS) frames.push({ t: last + lead * 60, kind: 'nowcast', lead });
    } else {
      let t = Math.ceil(Math.max(last, now) / 900) * 900;
      if (t - last < 300) t += 900;
      for (let k = 0; t <= now + 1.5 * 3600 + 60; k++, t += 900) frames.push({ t, kind: 'model', series: 'minutely' });
    }
    idx = Math.min(nowIdx, frames.length - 1);
  } else {
    // Stündlich bis zum Ende des nächsten Tages (Ortszeit des gewählten Orts)
    const today = dayKey(now, tz), tomorrow = dayKey(now + 86400, tz);
    for (let t = Math.ceil(now / 3600) * 3600; frames.length < 48; t += 3600) {
      const k = dayKey(t, tz);
      if (k !== today && k !== tomorrow) break;
      frames.push({ t, kind: 'model', series: 'hourly' });
    }
    nowIdx = -1;
    idx = 0;
  }
  if (keep && before.length) {
    if (before.length === frames.length && frames.every((f, i) => frameKey(f) === frameKey(before[i]))) { frames = before; return; }
    if (prev && !(atNow && nowIdx >= 0)) {
      let best = 0;
      frames.forEach((f, i) => { if (Math.abs(f.t - prev.t) < Math.abs(frames[best].t - prev.t)) best = i; });
      idx = best;
    }
  }
  // Radarebenen zu Bildern, die es nicht mehr gibt, freigeben
  for (const [p, l] of radarLayers) if (!rv?.past.some((x) => x.path === p)) { if (map.hasLayer(l)) l.remove(); radarLayers.delete(p); }
  // Regler nach Uhrzeit: alle Bilder liegen gleichmäßig auf der Zeitachse (in der Regel 5 min)
  tlUnit = frames.slice(1).reduce((m, f, i) => Math.min(m, f.t - frames[i].t), Infinity);
  if (!Number.isFinite(tlUnit) || tlUnit <= 0) tlUnit = 1;
  const max = frames.length ? tlPos(frames.length - 1) : 0;
  els.tl.max = String(max);
  els.tl.value = String(tlPos(idx));
  if (nowIdx >= 0 && max > 0) {
    const r = tlPos(nowIdx) / max;
    els.now.hidden = false;
    els.now.style.left = `calc(${r * 100}% + ${(0.5 - r) * 22}px)`;
  } else els.now.hidden = true;
  setFrame(idx);
}

/** Reglerposition eines Bildes */
const tlPos = (i) => Math.round((frames[i].t - frames[0].t) / tlUnit);
/** Bild, das einer Reglerposition am nächsten liegt */
function frameAt(pos) {
  const t = frames[0].t + pos * tlUnit;
  let best = 0;
  frames.forEach((f, i) => { if (Math.abs(f.t - t) < Math.abs(frames[best].t - t)) best = i; });
  return best;
}

function setMode(m) {
  if (m === mode) return;
  stop();
  mode = m;
  clearRadarLayers();
  refresh();
}

// ---------------- Frames anzeigen ----------------

function setFrame(i) {
  if (!frames.length) { els.time.textContent = '–'; els.kind.textContent = ''; return; }
  idx = Math.max(0, Math.min(frames.length - 1, i));
  els.tl.value = String(tlPos(idx));
  const f = frames[idx];
  const label = frameLabel(f);
  els.time.textContent = label.time;
  els.kind.textContent = label.kind;
  els.kind.className = 'tl-kind ' + (label.model ? 'k-model' : 'k-measured');
  els.tl.setAttribute('aria-valuetext', `${label.time}, ${label.kind}`);
  if (f.kind === 'radar') showRadarFrame(f);
  else if (f.kind === 'inter') showInterFrame(f);
  else if (f.kind === 'nowcast') showNowcastFrame(f);
  else showModelFrame(f);
  showClouds(f);
  snow?.update();
}

function frameLabel(f) {
  const now = Math.floor(Date.now() / 1000);
  const sameDay = dayKey(f.t, tz) === dayKey(now, tz);
  const time = `${sameDay ? '' : fmtWeekdayShort(f.t, tz) + ' '}${fmtTime(f.t, tz)}`;
  // Wolken sind immer Modell (Hinweis neben den Ebenen-Schaltern)
  if (!layers.rain) return { time, kind: layers.cloud ? 'Wolken · Modell' : '', model: true };
  if (f.kind === 'radar' || f.kind === 'inter') return { time, kind: frames.indexOf(f) === nowIdx ? 'Radar · neuestes Bild' : 'Radar · gemessen' };
  if (f.kind === 'nowcast') return { time, kind: f.lead > NC_SURE ? 'Prognose · unsicher' : 'Hochrechnung', model: true };
  return { time, kind: 'Prognose · Modell', model: true };
}

function radarLayer(path) {
  let l = radarLayers.get(path);
  if (!l) {
    l = radarGridLayer(L, (z, x, y) => radarTileUrl(path, z, x, y), {
      pane: 'wx', opacity: 0, maxNativeZoom: 7, maxZoom: 11, updateWhenIdle: true, keepBuffer: 0, tileSize: 256,
      className: 'radar-tiles',
    });
    l.on('loading', () => { loadingLayers.add(l); busy(0); });
    l.on('load remove', () => { loadingLayers.delete(l); busy(0); });
    l.on('tileerror', () => {
      if (++radarErrors >= 3) status('Radarbilder konnten nicht geladen werden.', 'error');
    });
    radarLayers.set(path, l);
  }
  return l;
}

/** Nächstes gemessenes Bild nach Index i (höchstens zwei Schritte weiter) */
function nextRadar(i) {
  for (let k = i + 1; k <= i + 2 && k < frames.length; k++) if (frames[k].kind === 'radar') return frames[k];
  return null;
}

let cleanupT = 0;
/** Gemessenes Bild zeigen; owner: das Bild der Zeitachse, für das es steht (ein Zwischenbild zeigt ersatzweise die vorige Messung) */
function showRadarFrame(f, owner = f) {
  if (map.hasLayer(overlay)) overlay.remove();
  if (map.hasLayer(ncOverlay)) ncOverlay.remove();
  const cur = radarLayer(f.path);
  if (!map.hasLayer(cur)) cur.addTo(map);
  cur.setOpacity(RADAR_OPACITY);
  // nächstes gemessenes Bild beim Abspielen unsichtbar vorladen (dazwischen liegt meist ein Zwischenbild)
  const nf = nextRadar(idx);
  if (playing && nf) {
    const next = radarLayer(nf.path);
    if (!map.hasLayer(next)) next.setOpacity(0).addTo(map);
  }
  // vorige Bilder erst ausblenden, wenn das aktuelle geladen ist (kein Flackern)
  const hideOthers = () => {
    if (frames[idx] !== owner) return;
    for (const l of radarLayers.values()) if (l !== cur && map.hasLayer(l)) l.setOpacity(0);
    clearTimeout(cleanupT);
    cleanupT = setTimeout(cleanupRadar, 400);
  };
  if (cur.isLoading && cur.isLoading()) cur.once('load', hideOthers);
  else hideOthers();
}

function cleanupRadar() {
  const keep = new Set();
  const f = frames[idx], nf = nextRadar(idx);
  if (f?.kind === 'radar') keep.add(radarLayer(f.path));
  if (playing && nf) keep.add(radarLayer(nf.path));
  for (const l of radarLayers.values()) if (!keep.has(l) && map.hasLayer(l)) l.remove();
}

function clearRadarLayers() {
  for (const l of radarLayers.values()) if (map?.hasLayer(l)) l.remove();
  if (ncOverlay && map?.hasLayer(ncOverlay)) ncOverlay.remove();
  if (rv && Date.now() - rv.at > RV_TTL) radarLayers.clear();
}

function showModelFrame(f) {
  for (const l of radarLayers.values()) if (map.hasLayer(l)) l.remove();
  if (map.hasLayer(ncOverlay)) ncOverlay.remove();
  if (!model || !modelCovers()) {
    loadModel().then(() => { if (frames[idx] === f) showModelFrame(f); }).catch(() => {});
    if (!model) return;
  }
  const series = model[f.series];
  const k = series.t.findIndex((t) => Math.abs(t - f.t) < (f.series === 'hourly' ? 1800 : 450));
  if (k < 0) { if (map.hasLayer(overlay)) overlay.remove(); return; }
  const key = `${model.at}|${f.series}|${k}`;
  let img = imgCache.get(key);
  if (!img) {
    img = renderModel(model, f.series, k);
    imgCache.set(key, img);
    if (imgCache.size > 80) imgCache.delete(imgCache.keys().next().value);
  }
  shownModel = img;
  const b = model.bounds;
  overlay.setBounds(L.latLngBounds([b.s, b.w], [b.n, b.e]));
  overlay.setUrl(img.url);
  if (!map.hasLayer(overlay)) overlay.addTo(map);
}

// ---------------- Wolken ----------------

function showClouds(f) {
  if (!layers.cloud) { if (map.hasLayer(cloudOverlay)) cloudOverlay.remove(); return; }
  if (!model || !modelCovers()) {
    loadModel('Wolken').then(() => { if (frames[idx] === f) showClouds(f); }).catch(() => {});
    if (!model) return;
  }
  const c = cloudAt(model.hourly, f.t);
  if (!c) { if (map.hasLayer(cloudOverlay)) cloudOverlay.remove(); return; }
  const dark = isDark();
  const key = `${model.at}|cloud|${Math.round(f.t / 300)}|${dark ? 1 : 0}`;
  let url = imgCache.get(key);
  if (!url) {
    url = renderClouds(model, c, dark);
    imgCache.set(key, url);
    if (imgCache.size > 80) imgCache.delete(imgCache.keys().next().value);
  }
  const b = model.bounds;
  cloudOverlay.setBounds(L.latLngBounds([b.s, b.w], [b.n, b.e]));
  cloudOverlay.setUrl(url);
  if (!map.hasLayer(cloudOverlay)) cloudOverlay.addTo(map);
}

/** Wolkenbild in einem Drittel der Kartenauflösung (die Bedeckung ist ohnehin grob; der Browser glättet) */
function renderClouds(m, c, dark) {
  const { nx, ny, bounds: b } = m;
  const W = Math.max(32, Math.round(m.W / 3)), H = Math.max(32, Math.round(m.H / 3));
  const wx0 = lon2px(b.w, 7), wy0 = lat2px(b.n, 7);
  const px = cloudImage({ cover: c.cover, nx, ny, W, H, wx0, wy0, wpp: (lon2px(b.e, 7) - wx0) / W, ox: c.off.ox, oy: c.off.oy, dark });
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  cv.getContext('2d').putImageData(new ImageData(px, W, H), 0, 0);
  return cv.toDataURL('image/png');
}

// ---------------- Radar-Hochrechnung ----------------

// Farbschema 2 (Universal Blue), geglättet, mit eigenen Schneefarben (radar-tiles.js rechnet beide zurück)
export const rvTileUrl = (host, path, z, x, y) => `${host}${path}/256/${z}/${x}/${y}/2/1_1.png`;
const radarTileUrl = (path, z, x, y) => rvTileUrl(rv.host, path, z, x, y);

function nowcastCovers() {
  if (!nowcast || !rv || nowcast.t0 !== rv.past.at(-1)?.time) return false;
  const b = map.getBounds();
  if (Math.max(3, Math.min(7, Math.round(map.getZoom()))) !== nowcast.z) return false;
  const inside = (r) => b.getSouth() >= r.s && b.getNorth() <= r.n && b.getWest() >= r.w && b.getEast() <= r.e;
  // Sehr große Ausschnitte deckt die Hochrechnung nicht ganz ab (begrenzte Kachelzahl):
  // dann gilt der Ausschnitt, für den sie gebaut wurde (sonst würde sie endlos neu gebaut)
  return inside(nowcast.region) || inside(nowcast.view);
}

function loadNowcast() {
  if (nowcastCovers()) return Promise.resolve(nowcast);
  if (ncPromise) return ncPromise;
  ncAbort?.abort();
  ncAbort = new AbortController();
  const b = map.getBounds();
  busy(+1);
  ncPromise = buildNowcast({
    loadTile: (path, z, x, y) => loadDbzTile(radarTileUrl(path, z, x, y)), past: rv.past, zoom: map.getZoom(), leads: NC_LEADS, signal: ncAbort.signal,
    view: { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() },
  }).then((nc) => {
    nowcast?.dispose();
    nowcast = nc;
    // alle Bilder im Hintergrund vorbereiten, damit das Abspielen flüssig läuft
    const pre = (k) => { if (nowcast === nc && k < NC_LEADS.length) nc.frame(NC_LEADS[k]).then(() => setTimeout(() => pre(k + 1), 0), () => {}); };
    pre(0);
    // Zwischenbilder der Vergangenheit ebenso (vom neuesten rückwärts)
    const inters = frames.filter((fr) => fr.kind === 'inter').reverse();
    const preI = (k) => { if (nowcast === nc && k < inters.length) nc.between(inters[k].a, inters[k].b).then(() => setTimeout(() => preI(k + 1), 0), () => {}); };
    preI(0);
    return nc;
  }).finally(() => { ncPromise = null; busy(-1); });
  return ncPromise;
}

function showNowcastFrame(f) {
  if (map.hasLayer(overlay)) overlay.remove();
  if (!nowcastCovers()) {
    loadNowcast().then(() => { if (frames[idx] === f) showNowcastFrame(f); }).catch((e) => { if (e?.name !== 'AbortError') nowcastFailed(); });
    return;
  }
  const nc = nowcast;
  nc.frame(f.lead).then((url) => {
    if (frames[idx] !== f || !url || nowcast !== nc) return;
    ncOverlay.setBounds(L.latLngBounds(nc.bounds));
    ncOverlay.setUrl(url);
    if (!map.hasLayer(ncOverlay)) ncOverlay.addTo(map);
    // Radarkacheln erst entfernen, wenn das neue Bild steht (kein Flackern)
    const img = ncOverlay.getElement();
    const drop = () => { if (frames[idx] === f) for (const l of radarLayers.values()) if (map.hasLayer(l)) l.remove(); };
    if (img && !img.complete) img.addEventListener('load', drop, { once: true }); else drop();
  }, (e) => {
    if (nowcast !== nc) return;
    // Hintergrundberechnung ausgefallen: neu aufbauen (rechnet dann im Hauptthread), sonst Modell zeigen
    nowcast.dispose();
    nowcast = null;
    if (!e?.worker) nowcastFailed();
    else if (frames[idx] === f) showNowcastFrame(f);
  });
}

/** Zwischenbild zwischen zwei Messungen (gerechnet wie die Hochrechnung, als Bild über der Karte) */
function showInterFrame(f) {
  if (map.hasLayer(overlay)) overlay.remove();
  if (!nowcastCovers()) {
    // bis das Rechenwerk steht: die vorige Messung zeigen
    showRadarFrame({ kind: 'radar', t: f.a.time, path: f.a.path }, f);
    loadNowcast().then(() => { if (frames[idx] === f) showInterFrame(f); }).catch((e) => { if (e?.name !== 'AbortError') nowcastFailed(); });
    return;
  }
  const nc = nowcast;
  nc.between(f.a, f.b).then((url) => {
    if (frames[idx] !== f || nowcast !== nc) return;
    if (!url) { showRadarFrame({ kind: 'radar', t: f.a.time, path: f.a.path }, f); return; }
    ncOverlay.setBounds(L.latLngBounds(nc.bounds));
    ncOverlay.setUrl(url);
    if (!map.hasLayer(ncOverlay)) ncOverlay.addTo(map);
    const img = ncOverlay.getElement();
    const drop = () => { if (frames[idx] === f) for (const l of radarLayers.values()) if (map.hasLayer(l)) l.setOpacity(0); };
    if (img && !img.complete) img.addEventListener('load', drop, { once: true }); else drop();
    // nächste Messung schon laden, damit der Wechsel nicht flackert
    const nf = nextRadar(idx);
    if (nf) { const next = radarLayer(nf.path); if (!map.hasLayer(next)) next.setOpacity(0).addTo(map); }
  }, (e) => {
    if (nowcast !== nc || frames[idx] !== f) return;
    if (e?.worker) { nowcast.dispose(); nowcast = null; showInterFrame(f); }
    else showRadarFrame({ kind: 'radar', t: f.a.time, path: f.a.path }, f);
  });
}

/** Hochrechnung nicht möglich (z. B. Kacheln nicht lesbar): wie bisher Modellprognose zeigen */
function nowcastFailed() {
  ncFailed = true;
  const t = frames[idx]?.t;
  buildFrames();
  const k = frames.findIndex((fr) => fr.t >= t);
  setFrame(k < 0 ? frames.length - 1 : k);
}

// ---------------- Modell-Raster (Open-Meteo, ein Aufruf mit Mehrfachkoordinaten) ----------------

function modelCovers() {
  if (!model || Date.now() - model.at > MODEL_TTL) return false;
  const b = map.getBounds();
  const m = model.bounds;
  const z = map.getZoom();
  return b.getSouth() >= m.s && b.getNorth() <= m.n && b.getWest() >= m.w && b.getEast() <= m.e && Math.abs(z - model.zoom) < 1;
}

function loadModel(what = 'Modell-Prognose') {
  if (modelCovers()) return Promise.resolve(model);
  if (modelPromise) return modelPromise;
  const b = map.getBounds().pad(0.35);
  busy(+1);
  modelPromise = modelFor({ s: b.getSouth(), n: b.getNorth(), w: b.getWest(), e: b.getEast() }, MAX_GRID_POINTS)
    .then((m) => {
      model = m;
      imgCache.clear();
      if (/^(Modell|Wolken)/.test(els.status.textContent)) status('');
      return model;
    })
    .catch((err) => { status(`${what} nicht verfügbar: ${errorText(err)}`, 'error'); throw err; })
    .finally(() => { modelPromise = null; busy(-1); });
  return modelPromise;
}

// ---------------- Modell-Punktdaten: Cache, nur fehlende Punkte abfragen ----------------

const pointCache = new Map(); // Gitterschlüssel -> Eintrag (model-render.js: pointEntry)
const MAX_CACHED_POINTS = 6000;
const PER_REQUEST = 300;
const cachedPoint = (key) => { const e = pointCache.get(key); return e && Date.now() - e.at < MODEL_TTL ? e : null; };

/** Modellwerte (Niederschlag, Höhenwind, Bewölkung) für mehrere Gitterpunkte; 3 h zurück für die Radarbilder */
export function modelPointsUrl(pts) {
  const p = new URLSearchParams({
    latitude: pts.map((x) => x.lat).join(','), longitude: pts.map((x) => x.lon).join(','),
    minutely_15: 'precipitation', hourly: 'precipitation,showers,snowfall,wind_speed_700hPa,wind_direction_700hPa,cloud_cover',
    forecast_minutely_15: '12', past_hours: '3', forecast_hours: '50', timeformat: 'unixtime', timezone: 'GMT',
  });
  return `${MODEL_URL}?${p}`;
}

async function fetchPoints(pts) {
  for (let o = 0; o < pts.length; o += PER_REQUEST) {
    const part = pts.slice(o, o + PER_REQUEST);
    let res = await fetchJSON(modelPointsUrl(part), { timeout: 20000 });
    if (!Array.isArray(res)) res = [res];
    const at = Date.now();
    part.forEach((x, i) => { pointCache.delete(x.key); pointCache.set(x.key, pointEntry(res[i], at)); });
  }
  // abgelaufene und überzählige (älteste) Einträge entfernen
  for (const [k, e] of pointCache) if (Date.now() - e.at >= MODEL_TTL) pointCache.delete(k);
  while (pointCache.size > MAX_CACHED_POINTS) pointCache.delete(pointCache.keys().next().value);
}

/** Modellraster für einen Ausschnitt; lädt nur Gitterpunkte, die noch nicht (frisch) vorliegen */
async function modelFor(bb, maxPoints) {
  const lat = modelLattice(bb, maxPoints);
  const missing = lat.points.filter((p) => !cachedPoint(p.key));
  if (missing.length) {
    const wait = lastModelFetch + MODEL_MIN_INTERVAL - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastModelFetch = Date.now();
    await fetchPoints(missing);
  }
  const entries = lat.points.map((p) => cachedPoint(p.key) || pointCache.get(p.key));
  if (entries.some((e) => !e)) throw new Error('Modelldaten unvollständig');
  const m = assembleModel(lat, entries);
  // Bildgröße: etwa ein Bildpixel je Kartenpixel (höchstens 1400)
  const z = map.getZoom(), b = m.bounds;
  const pw = lon2px(b.e, z) - lon2px(b.w, z), ph = lat2px(b.s, z) - lat2px(b.n, z);
  const sc = Math.min(1, 1400 / Math.max(pw, ph));
  return Object.assign(m, { zoom: z, W: Math.max(64, Math.round(pw * sc)), H: Math.max(64, Math.round(ph * sc)) });
}

/** Modellbild im Radar-Look (js/model-render.js) als Data-URL */
function renderModel(m, seriesName, k) {
  const { W, H, nx, ny, bounds: b } = m;
  const hourly = m.hourly;
  let rate, conv = null, snow = null, off = { ox: 0, oy: 0 };
  if (seriesName === 'hourly') {
    rate = hourly.v[k]; conv = hourly.conv?.[k] || null; snow = hourly.snow?.[k] || null; off = hourly.off?.[k] || off;
  } else {
    const t = m.minutely.t[k];
    rate = m.minutely.v[k].map((x) => x * 4);
    // Schaueranteil und Windversatz aus der nächstgelegenen Stunde (+ Anteil innerhalb der Stunde)
    const h = hourly.t.findIndex((x) => x >= t);
    const hk = Math.max(0, h < 0 ? hourly.t.length - 1 : h);
    conv = hourly.conv?.[hk] || null;
    snow = hourly.snow?.[hk] || null;
    const o0 = hourly.off?.[Math.max(0, hk - 1)], o1 = hourly.off?.[hk];
    if (o0 && o1 && hk > 0) { const f = Math.max(0, Math.min(1, 1 - (hourly.t[hk] - t) / 3600)); off = { ox: o0.ox + (o1.ox - o0.ox) * f, oy: o0.oy + (o1.oy - o0.oy) * f }; }
  }
  const wx0 = lon2px(b.w, 7), wy0 = lat2px(b.n, 7);
  const vals = modelImage({ rate, conv, snow, nx, ny, W, H, wx0, wy0, wpp: (lon2px(b.e, 7) - wx0) / W, ox: off.ox, oy: off.oy });
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  cv.getContext('2d').putImageData(new ImageData(paintSmooth(vals, W, H), W, H), 0, 0);
  // grobe Schnee-Maske (je MS×MS Pixel) für die Schneeflocken
  const mw = Math.ceil(W / MS), mh = Math.ceil(H / MS), mask = new Uint8Array(mw * mh);
  for (let y = 0; y < H; y += MS) for (let x = 0; x < W; x += MS) mask[(y / MS) * mw + x / MS] = vals[y * W + x] >= SNOW ? 1 : 0;
  return { url: cv.toDataURL('image/png'), mask: { w: mw, h: mh, data: mask, b, W, H } };
}
const MS = 4;

/** Schnee im gezeigten Modellbild am Ort? */
function modelSnowAt(img, lat, lon) {
  const m = img?.mask;
  if (!m) return false;
  const { b, W, H } = m;
  const x = ((lon2px(lon, 7) - lon2px(b.w, 7)) / (lon2px(b.e, 7) - lon2px(b.w, 7))) * W;
  const y = ((lat2px(lat, 7) - lat2px(b.n, 7)) / (lat2px(b.s, 7) - lat2px(b.n, 7))) * H;
  if (x < 0 || y < 0 || x >= W || y >= H) return false;
  return m.data[Math.floor(y / MS) * m.w + Math.floor(x / MS)] === 1;
}

// ---------------- Abspielen ----------------

function play() {
  if (frames.length < 2) return;
  playing = true;
  els.play.setAttribute('aria-pressed', 'true');
  els.play.setAttribute('aria-label', 'Pause');
  els.play.innerHTML = uiIcon('pause');
  if (frames.some((f) => f.kind === 'model')) loadModel().catch(() => {});
  if (frames.some((f) => f.kind === 'nowcast' || f.kind === 'inter')) loadNowcast().catch(() => {});
  if (idx >= frames.length - 1) setFrame(0);
  clearTimeout(timer);
  timer = setTimeout(tick, frameDelay(idx));
}

/** Anzeigedauer je Bild: gleiche Geschwindigkeit in Echtzeit (5-min-Bilder halb so lang wie 10-min-Bilder) */
const frameDelay = (i) => {
  const dt = frames[i + 1] ? frames[i + 1].t - frames[i].t : 600;
  return Math.round(Math.max(FRAME_MS / 2, Math.min(FRAME_MS, (FRAME_MS * dt) / 600)));
};

function tick() {
  if (!playing) return;
  if (idx >= frames.length - 1) { setFrame(0); timer = setTimeout(tick, frameDelay(0)); return; }
  setFrame(idx + 1);
  // am Ende kurz halten
  timer = setTimeout(tick, idx >= frames.length - 1 ? FRAME_MS * 3 : frameDelay(idx));
}

function stop() {
  if (!playing) return;
  playing = false;
  clearTimeout(timer);
  els.play.setAttribute('aria-pressed', 'false');
  els.play.setAttribute('aria-label', 'Abspielen');
  els.play.innerHTML = uiIcon('play');
}

// ---------------- Status ----------------

let statusKind = '';
function status(msg, kind = 'info') {
  if (!els.status) return;
  statusKind = msg ? kind : '';
  els.status.innerHTML = msg ? esc(msg) : '';
  els.status.className = `map-status ${kind}`;
  els.status.hidden = !msg && !loading && !loadingLayers.size;
  if (!msg && (loading || loadingLayers.size)) showLoading();
}
function showLoading() {
  if (statusKind === 'error') return;
  els.status.className = 'map-status loading';
  els.status.innerHTML = '<span class="dot-spin" aria-hidden="true"></span>Lädt …';
  els.status.hidden = false;
}
function busy(delta) {
  loading = Math.max(0, loading + delta);
  if (loading || loadingLayers.size) showLoading();
  else if (statusKind !== 'error' && els.status.classList.contains('loading')) { els.status.hidden = true; els.status.innerHTML = ''; }
}
