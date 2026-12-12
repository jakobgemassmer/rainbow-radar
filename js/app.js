// Einstieg: Tab-Navigation, Datenfluss, Geolocation, Pull-to-Refresh, Service Worker.
import { injectSprite } from './icons.js';
import * as S from './state.js';
import { getForecast, peekForecast, reverseGeocode, getSpreadRaw, atNow, isFresh, FORECAST_TTL } from './api.js';
import { computeSpread } from './spread.js';
import { renderToday } from './ui-today.js';
import { renderForecast } from './ui-forecast.js';
import { renderClimate, setClimateRefresh } from './ui-climate.js';
import { initRadarView, showRadar, hideRadar, setRadarTz } from './radar.js';
import { radarDue } from './radar-source.js';
import { computeWarnings, fetchDwdWarnings, mergeWarnings } from './warnings.js';
import { openWarnings } from './ui-warnings.js';
import { fetchSunObs } from './sunobs.js';
import { initPlaces, onShowPlaces, renderGps, setGpsMessage, renderInstall } from './ui-places.js';
import { initPullToRefresh } from './ptr.js';
import { initSwipeNav } from './swipe.js';
import { initInstall } from './install.js';
import { openShare } from './share.js';
import { $, $$, toast } from './util.js';
import { initTheme } from './theme.js';
import { rainSoon, withRadar, TTL as RAIN_TTL } from './rain-soon.js';
import { getAirRaw, peekAir, computeAir } from './air.js';
import { getClimate, climateComplete } from './climate.js';
import { initPreload, preload } from './preload.js';

const VIEWS = ['heute', 'vorschau', 'radar', 'klima', 'orte'];
const view = { current: null, scroll: {} };
const st = { fc: null, fcKey: null, loading: false, error: null, gpsBusy: false, warnings: [] };
let loadCtrl = null;
let lastTry = 0; // letzter Abruf der Vorhersage vom Netz (ms)

// ---------------- Rendering ----------------

function placeCtx() {
  const sel = S.getSelection();
  const place = S.currentPlace();
  return {
    place,
    isGps: sel?.type === 'gps',
    isFav: sel?.type === 'place' && S.isFavorite(place),
  };
}

// Nur die sichtbare Ansicht wird gezeichnet; die andere wird beim Umschalten nachgeholt
const RENDERERS = { heute: renderToday, vorschau: renderForecast, klima: renderClimate };
const dirty = new Set(Object.keys(RENDERERS));
let lastData = null;

function paint(name) {
  if (!lastData || !dirty.has(name)) return;
  dirty.delete(name);
  RENDERERS[name]($('#view-' + name), lastData);
}

// Solange ein Finger auf dem Bildschirm liegt, wird nicht neu gezeichnet: Ersetzt das Neuzeichnen das
// berührte Element, kommen die weiteren Touch-Ereignisse nicht mehr an (Wischen, Ziehen brechen ab).
// Nachgeladene Daten (Regen, Luft, Modelle …) erscheinen dann beim Loslassen.
let touching = 0, renderLater = false;
function trackTouches() {
  const upd = (e) => {
    touching = e.touches.length;
    if (!touching && renderLater) { renderLater = false; render(); }
  };
  for (const t of ['touchstart', 'touchend', 'touchcancel']) window.addEventListener(t, upd, { passive: true, capture: true });
}

function render() {
  if (touching) { renderLater = true; return; }
  const ctx = placeCtx();
  const key = ctx.place ? S.placeKey(ctx.place) : null;
  let fc = st.fcKey === key ? st.fc : null;
  // „jetzt“ und aktuelle Stunde nachführen, auch wenn die App über Stunden offen bleibt
  if (fc) { const data = atNow(fc.data); if (data !== fc.data) fc = st.fc = { ...fc, data }; }
  st.warnings = fc ? warningsFor(fc, ctx.place) : [];
  const spread = fc ? spreadFor(fc, ctx.place) : null;
  const sunObs = fc ? sunObsFor(fc, ctx.place) : null;
  const rain = fc ? rainFor(ctx.place) : null;
  const air = fc ? airFor(fc, ctx.place) : null;
  // Radarabgleich der nächsten 90 Minuten – gemeinsam für Heute und Vorschau
  const today = fc ? withRadar(fc.data, rain) : null;
  lastData = { ...ctx, fc, today, loading: st.loading || st.gpsBusy, error: st.error, warnings: st.warnings, spread, sunObs, rain, air };
  for (const name in RENDERERS) dirty.add(name);
  paint(view.current);
  if (fc) setRadarTz(fc.data.tz);
}

// Warnungen: berechnet (sofort) + amtlich vom DWD (asynchron, nur Deutschland)
let warnState = null;
let warnForce = false; // manuelles Aktualisieren umgeht den DWD-Zwischenspeicher
function warningsFor(fc, place) {
  if (warnState?.fc !== fc) {
    const key = S.placeKey(place);
    // amtliche Warnungen desselben Ortes bis zur neuen Antwort behalten (kein Flackern zur vollen Stunde)
    const ws = (warnState = { fc, key, calc: computeWarnings(fc.data), official: warnState?.key === key ? warnState.official : [] });
    if (navigator.onLine !== false) {
      fetchDwdWarnings(place.lat, place.lon, { force: warnForce })
        .then((list) => { if (warnState === ws && (list.length || ws.official.length)) { ws.official = list; render(); } })
        .catch(() => { /* amtliche Warnungen optional */ });
      warnForce = false;
    }
  }
  return mergeWarnings(warnState.official, warnState.calc);
}

// Gemessener Sonnenschein (nur Deutschland, asynchron, optional) für die vergangenen Stunden von heute
let obsState = null;
function sunObsFor(fc, place) {
  if (obsState?.fc !== fc) {
    const now = Math.floor(Date.now() / 1000);
    const { sunrise, sunset } = fc.data.daily;
    // heutiger Sonnentag: letzter Aufgang vor jetzt, Untergang (+30 Min.) noch nicht vorbei
    const i = sunrise.findLastIndex((r) => r != null && r <= now);
    const keep = obsState?.key === S.placeKey(place) ? obsState.data : null;
    const os = (obsState = { fc, key: S.placeKey(place), data: keep });
    if (i >= 0 && sunset[i] && now <= sunset[i] + 30 * 60 && navigator.onLine !== false) {
      fetchSunObs(place.lat, place.lon, sunrise[i] - (sunrise[i] % 3600))
        .then((obs) => { if (obsState === os && obs) { os.data = obs; render(); } })
        .catch(() => { /* Messwerte optional */ });
    }
  }
  return obsState.data;
}

// „Regen in X Minuten“: Radar-Hochrechnung am Ort (asynchron, optional; neu, sobald ein neues Radarbild fällig ist,
// angestoßen durch das minütliche Neuzeichnen von „Heute“)
let rainState = null;
// Letztes Ergebnis je Ort gespeichert: beim Start sofort sichtbar (solange das Radarbild jung genug ist),
// die neue Hochrechnung ersetzt es dann
const RAIN_KEEP = 16; // alle Favoriten (vorgeladen) und die zuletzt gesuchten Orte
const rainSaved = (key) => S.storage.read('rain', {})[key] || null;
function saveRain(key, data) {
  const all = S.storage.read('rain', {});
  delete all[key];
  if (data) all[key] = data;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - RAIN_KEEP))) delete all[k];
  S.storage.write('rain', all);
}
function rainFor(place) {
  const key = S.placeKey(place);
  const same = rainState?.key === key;
  if (!same || (!rainState.busy && radarDue(rainState.data?.t0, rainState.at))) {
    const prev = same ? rainState.data : rainSaved(key);
    const rs = (rainState = { key, at: Date.now(), busy: true, data: prev });
    if (navigator.onLine === false) { rs.busy = false; return rs.data; }
    rainSoon(place)
      .then((data) => { saveRain(key, data); if (rainState === rs) { rs.data = data; render(); } })
      .catch(() => { if (rainState === rs && Date.now() / 1000 - (rs.data?.t0 || 0) > 30 * 60) { rs.data = null; render(); } })
      .finally(() => { rs.busy = false; });
  }
  return rainState.data;
}

// Luftqualität und Pollen (asynchron, optional; neu mit jeder Vorhersage, Zwischenspeicher 1 h)
let airState = null;
function airFor(fc, place) {
  const key = S.placeKey(place);
  if (airState?.fc !== fc) {
    const keep = airState?.key === key ? airState.raw : peekAir(place); // gespeicherte Werte sofort zeigen
    const as = (airState = { fc, key, raw: keep });
    getAirRaw(place)
      .then((raw) => { if (airState === as && raw) { as.raw = raw; render(); } })
      .catch(() => { /* Luftdaten optional */ });
  }
  return computeAir(airState.raw);
}

// Unsicherheit: Vergleich mehrerer Modelle (asynchron, optional; bis dahin ohne Spannbreiten)
let spreadState = null;
function spreadFor(fc, place) {
  const key = S.placeKey(place);
  if (spreadState?.fc !== fc) {
    const keep = spreadState?.key === key ? spreadState.data : null;
    const ss = (spreadState = { fc, key, data: keep });
    getSpreadRaw(place)
      .then((raw) => { if (spreadState === ss && raw) { ss.data = computeSpread(raw); render(); } })
      .catch(() => { /* Modellvergleich optional */ });
  }
  return spreadState.data;
}

// ---------------- Vorladen im Hintergrund ----------------
// Alle Reiter für die Favoriten und jeden neu gewählten Ort, damit ein Wechsel sofort fertig ist.
// Jeder Schritt lässt aus, was noch frisch gespeichert ist.

// Klima kostet bei Open-Meteo pro Ort einmalig rund 900 Abrufe (30 Jahre Tageswerte; frei sind etwa
// 5000 pro Stunde): darum nur für die obersten Favoriten und den gewählten Ort (gesucht oder in der
// Favoritenliste angetippt) vorladen. Wer schnell weiterwechselt, lädt das Klima der übersprungenen Orte nicht.
const CLIMATE_PRELOAD = 2;
const PRELOAD_STEPS = [
  async (p) => {                                           // Heute, Vorschau
    const res = await getForecast(p);
    if (res?.error?.kind === 'ratelimit') throw res.error;
  },
  (p) => getSpreadRaw(p),                                  // Vorschau: Modellvergleich
  (p) => getAirRaw(p),                                     // Heute: Luft und Pollen
  (p) => fetchDwdWarnings(p.lat, p.lon),                   // Heute: amtliche Warnungen
  async (p) => {                                           // Heute: Regen in X Minuten (Radar)
    const key = S.placeKey(p);
    if (rainState?.key === key) return; // gewählter Ort: rainFor kümmert sich
    const saved = rainSaved(key);
    if (saved && Date.now() / 1000 - (saved.t0 || 0) < RAIN_TTL / 1000 + 10 * 60) return;
    saveRain(key, await rainSoon(p));
  },
  (p) => {                                                 // Klima (oberste Favoriten, gewählter Ort)
    const key = S.placeKey(p);
    const cur = S.currentPlace();
    const want = (cur && S.placeKey(cur) === key) || S.getFavorites().slice(0, CLIMATE_PRELOAD).some((f) => S.placeKey(f) === key);
    return want && !climateComplete(p) ? getClimate(p) : null;
  },
];

/** Gewählter Ort zuerst, dann alle Favoriten */
function preloadAll() {
  preload([S.currentPlace(), ...S.getFavorites()], { key: S.placeKey });
}

// ---------------- Daten laden ----------------

async function load({ force = false } = {}) {
  if (force) warnForce = true;
  const place = S.currentPlace();
  if (!place) { st.fc = null; st.fcKey = null; render(); return; }
  const key = S.placeKey(place);
  loadCtrl?.abort();
  const ctrl = (loadCtrl = new AbortController());

  if (st.fcKey !== key) {
    const peek = peekForecast(place); // sofort aus Cache anzeigen
    st.fc = peek;
    st.fcKey = peek ? key : null;
    st.error = null;
    if (peek && !peek.stale && !force) { st.loading = false; render(); return; }
  } else if (!force && isFresh(st.fc)) {
    render();
    return;
  }

  st.loading = true;
  lastTry = Date.now();
  render();
  try {
    const res = await getForecast(place, { force: true, signal: ctrl.signal });
    if (ctrl.signal.aborted) return;
    st.fc = res;
    st.fcKey = key;
    st.error = res.error || null;
    if (res.error) announce(res.error.kind === 'offline' ? 'Offline – zeige gespeicherte Daten.' : 'Aktualisierung fehlgeschlagen – zeige gespeicherte Daten.');
  } catch (e) {
    if (e.kind === 'aborted') return;
    st.error = e;
  } finally {
    if (loadCtrl === ctrl) {
      st.loading = false;
      render();
    }
  }
}

function announce(msg) {
  const el = $('#sr-announce');
  if (el) { el.textContent = ''; setTimeout(() => (el.textContent = msg), 30); }
}

// ---------------- Geolocation ----------------

const GEO_MSG = {
  blocked: 'Standortzugriff ist für diese Seite blockiert. Erlaube ihn in den Website-Einstellungen des Browsers (Schloss-Symbol neben der Adresse) oder suche einen Ort.',
  deviceOff: 'Der Standort ist am Gerät ausgeschaltet. Schalte Standort/GPS in den Schnelleinstellungen ein und tippe erneut auf „Aktueller Standort".',
  unavailable: 'Der Standort konnte nicht bestimmt werden. Ist Standort/GPS am Gerät eingeschaltet?',
  timeout: 'Die Standortbestimmung hat zu lange gedauert. Ist Standort/GPS am Gerät eingeschaltet? Bitte erneut versuchen.',
};

const geoPermission = async () => {
  try { return (await navigator.permissions?.query({ name: 'geolocation' }))?.state || 'unknown'; }
  catch { return 'unknown'; }
};

/** Position holen: erst schnell (Netz/Cache), bei Timeout/Fehler einmal mit GPS (hohe Genauigkeit). */
function getPosition() {
  const once = (opts) => new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, opts));
  return once({ enableHighAccuracy: false, timeout: 8000, maximumAge: 5 * 60 * 1000 }).catch(async (err) => {
    // Chrome/Android meldet "verweigert" auch, wenn nur der Geräte-Standort aus ist –
    // dann (und bei Timeout/Fehler) einmal mit GPS erneut versuchen. Echte Ablehnung: sofort aufgeben.
    if (err.code === 1 && (await geoPermission()) !== 'granted') throw err;
    return once({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}

function locate({ userInitiated = true } = {}) {
  setGpsMessage('');
  if (!('geolocation' in navigator) || !window.isSecureContext) {
    setGpsMessage('Dein Browser unterstützt keine Standortbestimmung (oder die Seite ist nicht per HTTPS geladen).');
    return;
  }
  if (st.gpsBusy) return;
  st.gpsBusy = true;
  renderGps();
  render();
  getPosition().then(
    async (pos) => {
      st.gpsBusy = false;
      const { latitude: lat, longitude: lon } = pos.coords;
      const prev = S.getSelection()?.type === 'gps' ? S.getSelection().place : null;
      const moved = !prev || Math.hypot(prev.lat - lat, prev.lon - lon) > 0.01;
      const place = { id: 'gps', name: moved ? '' : prev.name, admin: moved ? '' : prev.admin,
        country: moved ? '' : prev.country, cc: moved ? '' : prev.cc, lat, lon };
      if (S.getSelection()?.type === 'gps') S.updateGpsPlace(place);
      else S.selectGps(place);
      if (userInitiated) go('heute');
      renderGps();
      if (moved || !place.name) {
        const info = await reverseGeocode(lat, lon);
        const cur = S.getSelection();
        if (info && cur?.type === 'gps' && S.placeKey(cur.place) === S.placeKey(place)) {
          S.updateGpsPlace({ ...place, ...info });
          renderGps();
        }
      }
    },
    async (err) => {
      st.gpsBusy = false;
      renderGps();
      render();
      let msg;
      if (err.code === 1) {
        // "verweigert" trotz erteilter Berechtigung => Ortungsdienst des Geräts ist aus
        const perm = await geoPermission();
        msg = perm === 'granted' ? GEO_MSG.deviceOff : GEO_MSG.blocked;
      } else {
        msg = err.code === 3 ? GEO_MSG.timeout : GEO_MSG.unavailable;
      }
      setGpsMessage(msg);
      if (!userInitiated || view.current !== 'orte') toast(msg, { duration: 7000 });
    },
  );
}

/** Beim Start: nur wenn zuletzt "Aktueller Standort" gewählt war, neu bestimmen. */
async function relocateOnStart() {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' });
    if (p && p.state === 'denied') {
      toast('Standortzugriff ist blockiert – zeige den zuletzt bekannten Standort.', { duration: 5000 });
      return;
    }
  } catch { /* Permissions-API fehlt (ältere Safari): einfach versuchen */ }
  locate({ userInitiated: false });
}

// ---------------- Navigation ----------------

function go(name, { replace = false, focusSearch = false } = {}) {
  const hash = '#' + name;
  if (location.hash !== hash) {
    if (replace) history.replaceState(null, '', hash);
    else history.pushState(null, '', hash);
  }
  show(name, { focusSearch });
}

function show(name, { focusSearch = false } = {}) {
  if (!VIEWS.includes(name)) name = 'heute';
  if (view.current) view.scroll[view.current] = window.scrollY;
  const changed = view.current !== name;
  view.current = name;
  paint(name);
  for (const v of VIEWS) {
    const el = $('#view-' + v);
    el.hidden = v !== name;
  }
  $$('.tabbar a').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = { heute: 'Rainbow Radar', vorschau: 'Vorschau – Rainbow Radar', radar: 'Radar – Rainbow Radar', klima: 'Klima – Rainbow Radar', orte: 'Orte – Rainbow Radar' }[name];
  // Orte beginnt immer oben (Suche); die anderen Ansichten behalten ihre Position
  if (changed) window.scrollTo(0, name === 'orte' ? 0 : view.scroll[name] || 0);
  document.documentElement.classList.toggle('map-mode', name === 'radar');
  if (name === 'orte') onShowPlaces({ focusSearch });
  if (name === 'radar') showRadar(S.currentPlace(), st.fc?.data?.tz);
  else hideRadar();
}

// ---------------- Start ----------------

function wireGlobalActions() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || btn.closest('#view-orte')) return;
    switch (btn.dataset.action) {
      case 'refresh':
        if (S.getSelection()?.type === 'gps') locate({ userInitiated: false });
        load({ force: true });
        break;
      case 'share': openShare(); break;
      case 'goto-places': go('orte', { focusSearch: !S.currentPlace() }); break;
      case 'warnings': if (st.warnings?.length) openWarnings(st.warnings, st.fc?.data?.tz || 'UTC'); break;
      case 'toggle-fav': {
        const p = S.currentPlace();
        if (!p) break;
        if (S.isFavorite(p)) { S.removeFavorite(p); toast(`${p.name} aus Favoriten entfernt`); }
        else { S.addFavorite(p); toast(`${p.name} zu Favoriten hinzugefügt`); }
        render();
        $('[data-action="toggle-fav"]')?.focus();
        break;
      }
    }
  });
  $$('.tabbar a').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const v = a.dataset.view;
      if (v === view.current) window.scrollTo({ top: 0, behavior: 'smooth' });
      else go(v);
    }),
  );
  window.addEventListener('popstate', () => show(location.hash.slice(1)));
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  // Der Service Worker lädt immer zuerst vom Netz und aktiviert Updates selbst – keine Nachfrage nötig.
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
}

function init() {
  initTheme();
  injectSprite();
  initPlaces($('#view-orte'), {
    onSelect: (p) => { S.selectPlace(p); go('heute'); },
    onGps: () => locate({ userInitiated: true }),
    gpsState: () => ({ busy: st.gpsBusy }),
  });
  initRadarView($('#view-radar'));
  // Klimadaten kommen asynchron: dann nur die Klima-Ansicht neu zeichnen (falls sichtbar, sonst beim Öffnen)
  setClimateRefresh(() => { dirty.add('klima'); if (touching) renderLater = true; else paint(view.current); });
  wireGlobalActions();

  // erst vorladen, wenn die sichtbare Ansicht ihre Vorhersage hat
  initPreload({ steps: PRELOAD_STEPS, isReady: () => !st.loading && !st.gpsBusy });
  S.on('selection', () => { load(); preload([S.currentPlace()], { first: true, key: S.placeKey }); if (view.current === 'radar') showRadar(S.currentPlace(), st.fc?.data?.tz); });
  S.on('settings', render);
  S.on('favorites', () => { render(); preloadAll(); });

  trackTouches();
  initSwipeNav({ views: VIEWS, current: () => view.current, go });
  initInstall(() => { render(); renderInstall(); });
  renderInstall();

  initPullToRefresh(() => {
    if (view.current !== 'heute' && view.current !== 'vorschau') return Promise.resolve();
    if (S.getSelection()?.type === 'gps') locate({ userInitiated: false });
    return load({ force: true });
  });

  window.addEventListener('online', () => { if (st.error || st.fc?.stale) load({ force: true }); });
  window.addEventListener('offline', () => render());
  const expired = () => st.fc && Date.now() - st.fc.fetchedAt > FORECAST_TTL;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && expired()) { load(); preloadAll(); }
  });
  // Jede Minute: bleibt die App offen, nach FORECAST_TTL neu laden (wie beim Zurückkehren; nach einem
  // Fehlschlag erst wieder nach FORECAST_TTL), sonst Heute („Stand“, Ortszeit) und bei neuer Stunde alles neu zeichnen
  setInterval(() => {
    if (document.visibilityState !== 'visible' || st.loading) return;
    if (expired() && navigator.onLine !== false && Date.now() - lastTry > FORECAST_TTL) { load(); preloadAll(); return; }
    if (view.current === 'heute' || (st.fc && atNow(st.fc.data) !== st.fc.data)) render();
  }, 60 * 1000);

  const sel = S.getSelection();
  const initial = location.hash.slice(1);
  if (!sel) {
    go('orte', { replace: true, focusSearch: true });
    render();
  } else {
    go(VIEWS.includes(initial) ? initial : 'heute', { replace: true });
    load();
    if (sel.type === 'gps') relocateOnStart();
  }
  preloadAll();
  document.documentElement.classList.add('ready');
  registerSW();
}

/** In fremde Seiten eingebettet (Clickjacking)? Dann nur einen Link zur App zeigen. */
function framedByOtherSite() {
  if (window.top === window.self) return false;
  try { return window.top.location.origin !== location.origin; } catch { return true; }
}

if (framedByOtherSite()) {
  const a = Object.assign(document.createElement('a'), { href: location.href, target: '_top', rel: 'noopener', textContent: 'Rainbow Radar öffnen' });
  document.body.replaceChildren(a);
  document.documentElement.classList.add('ready');
} else {
  init();
}
