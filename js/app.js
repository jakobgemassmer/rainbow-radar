// Einstieg: Tab-Navigation, Datenfluss, Geolocation, Pull-to-Refresh, Service Worker.
import { injectSprite } from './icons.js';
import * as S from './state.js';
import { getForecast, peekForecast, reverseGeocode, getSpread, getEnsemble, peekEnsemble, peekRuns, atNow, isFresh, FORECAST_TTL } from './api.js';
import { ensembleSpread } from './ensemble.js';
import { renderToday } from './ui-today.js';
import { renderForecast } from './ui-forecast.js';
import { renderClimate, setClimateRefresh } from './ui-climate.js';
import { initRadarView, showRadar, hideRadar, setRadarTz, prepareRadar } from './radar.js';
import { sourceDue } from './radar-source.js';
import { fetchDwdWarnings, mergeWarnings } from './warnings.js';
import { viewData } from './view-data.js';
import { todayIndex } from './days.js';
import { dayKey } from './time.js';
import { openWarnings } from './ui-warnings.js';
import { fetchSunObs } from './sunobs.js';
import { fetchStation } from './station.js';
import { fetchMosmix } from './mosmix.js';
import { getHires, peekHires } from './hires.js';
import { initPlaces, onShowPlaces, refreshFavs, renderGps, setGpsMessage, renderInstall } from './ui-places.js';
import { initPullToRefresh } from './ptr.js';
import { initSwipeNav } from './swipe.js';
import { initInstall } from './install.js';
import { openShare } from './share.js';
import { $, $$, toast, asyncSlot, isOffline, report } from './util.js';
import { errorCard } from './ui-parts.js';
import { initTheme } from './theme.js';
import { rainSoon, validRain } from './rain-soon.js';
import { getAirRaw, peekAir, computeAir } from './air.js';
import { getClimate, climateComplete } from './climate.js';
import { initPreload, preload } from './preload.js';
import { keepFocus } from './morph.js';
import { initAppUpdate } from './app-update.js';
import { RADAR_MAX_AGE_MIN, ENSEMBLE } from './config/thresholds.js';
import { TTL_MIN, GEO_MS, CLOCK_MS, PRELOAD_MS, RADAR_REFRESH_MS } from './config/timing.js';
import { STORE } from './config/tuning.js';
import { TOAST_MS } from './config/display.js';
import { GEO_ERROR } from './config/sources.js';

/** ms – Bildschirmleser: kurze Pause, damit dieselbe Meldung erneut vorgelesen wird */
const ANNOUNCE_MS = 30;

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
  const root = $('#view-' + name);
  // Ein Fehler beim Zeichnen (unerwartete Daten) darf die App nicht einfrieren: Fehlerkarte mit „Erneut versuchen“
  // (lädt neu und zeichnet erneut), der Fehler selbst landet in der Konsole
  try {
    keepFocus(root, () => RENDERERS[name](root, lastData));
  } catch (e) {
    report(e);
    root.innerHTML = errorCard({ kind: 'render' });
  }
}

/** Offene Favoritenliste: zeigt neue Daten sofort, sonst stünde dort bis zum nächsten Öffnen etwas anderes als in „Heute“ */
function paintFavs() {
  if (view.current !== 'orte') return;
  if (touching) renderLater = true; else refreshFavs();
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
  // Die Kopie behält den Stempel des Abrufs (stampOf): Zusatzdaten (Slots) laden nur bei einer neuen Vorhersage neu,
  // nicht zu jeder vollen Stunde
  if (fc) { const data = atNow(fc.data); if (data !== fc.data) fc = st.fc = { ...fc, data, stamp: stampOf(fc) }; }
  const spread = fc ? spreadFor(fc, ctx.place) : null;
  const rain = fc ? rainFor(ctx.place) : null;
  const obs = fc ? stationFor(fc, ctx.place) : null;
  const mos = fc ? mosmixFor(fc, ctx.place) : null;
  const hires = fc ? hiresFor(fc, ctx.place) : null;
  const past = fc ? pastFor(fc, ctx.place) : null;
  const air = fc ? airFor(fc, ctx.place) : null;
  // Eine Datenbasis für alle Ansichten und die berechneten Hinweise (js/view-data.js): Radarabgleich der
  // nächsten RADAR_SPAN_MIN Minuten, ab MEDIAN_FROM_DAY Median der Modelle
  const vd = fc ? viewData(fc.data, rain, spread, { obs, hires, mos, past }) : null;
  st.warnings = fc ? mergeWarnings(officialWarn.get(stampOf(fc), S.placeKey(ctx.place), ctx.place), vd.calc) : [];
  lastData = { ...ctx, fc, today: vd?.today ?? null, shown: vd?.shown ?? null, loading: st.loading || st.gpsBusy, error: st.error,
    warnings: st.warnings, spread, rain, air };
  for (const name in RENDERERS) dirty.add(name);
  paint(view.current);
  paintFavs();
  if (fc) setRadarTz(fc.data.tz);
}

// Asynchron nachgeladene Zusatzdaten (optional): bis zur Antwort gilt der bisherige Wert desselben Ortes,
// eine neue Vorhersage stößt jeweils einen neuen Abruf an (js/util.js: asyncSlot)
const offline = isOffline;
/** Stempel einer Vorhersage für die Slots: der Abruf selbst, auch nach dem Nachführen von „jetzt“ (render) */
const stampOf = (fc) => fc.stamp ?? fc;

// Warnungen: berechnet (sofort) + amtlich vom DWD (asynchron, nur Deutschland)
let warnForce = false; // manuelles Aktualisieren umgeht den DWD-Zwischenspeicher
const officialWarn = asyncSlot({
  initial: () => [],
  load(slot, place) {
    if (offline()) return null;
    const p = fetchDwdWarnings(place.lat, place.lon, { force: warnForce });
    warnForce = false;
    // leer bleibt leer: dann nicht neu zeichnen
    return p.then((list) => (list.length || slot.value.length ? list : undefined));
  },
  onUpdate: () => render(),
});

// Messwerte der vergangenen Stunden von heute (nur Deutschland): Sonne, Wolken, Regen (js/sunobs.js)
const pastSlot = asyncSlot({
  load(slot, place, fc) {
    if (offline()) return null;
    return fetchSunObs(place.lat, place.lon, fc.data.daily.time[todayIndex(fc.data)]).then((obs) => obs || undefined);
  },
  onUpdate: () => render(),
});
const pastFor = (fc, place) => pastSlot.get(stampOf(fc), S.placeKey(place), place, fc);

// Messwert-Anpassung (nur Deutschland): aktuelle Temperatur der nächsten DWD-Station; neu mit jeder Vorhersage
const stationSlot = asyncSlot({
  load(slot, place) {
    if (offline()) return null;
    return fetchStation(place.lat, place.lon).then((obs) => obs || undefined);
  },
  onUpdate: () => render(),
});
const stationFor = (fc, place) => stationSlot.get(stampOf(fc), S.placeKey(place), place);

// Stationsvorhersage (nur Deutschland, Schalter MOSMIX.on): DWD-MOSMIX in die Temperatur der nächsten Stunden mischen
const mosmixSlot = asyncSlot({
  load(slot, place) {
    if (offline()) return null;
    return fetchMosmix(place.lat, place.lon).then((mos) => mos || undefined);
  },
  onUpdate: () => render(),
});
const mosmixFor = (fc, place) => mosmixSlot.get(stampOf(fc), S.placeKey(place), place);

// Heute und morgen: Feinmodelle (Regenrisiko mit dem Ensemble, Gewitter; js/hires.js, Schalter HIRES.on)
const hiresSlot = asyncSlot({
  initial: (place) => peekHires(place),
  load(slot, place) {
    if (offline()) return null;
    return getHires(place).then((x) => x || undefined);
  },
  onUpdate: () => render(),
});
const hiresFor = (fc, place) => hiresSlot.get(stampOf(fc), S.placeKey(place), place);

// „Regen in X Minuten“: Radar-Hochrechnung am Ort; neu, sobald ein neues Radarbild fällig ist
// (angestoßen durch das minütliche Neuzeichnen von „Heute“).
// Letztes Ergebnis je Ort gespeichert: beim Start sofort sichtbar (solange das Radarbild jung genug ist),
// die neue Hochrechnung ersetzt es dann
const RAIN_KEEP = STORE.rain; // alle Favoriten (vorgeladen) und die zuletzt gesuchten Orte
const rainSaved = (key) => { const r = S.storage.read('rain', {})[key]; return validRain(r) ? r : null; };
function saveRain(key, data) {
  const all = S.storage.read('rain', {});
  delete all[key];
  if (data) all[key] = data;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - RAIN_KEEP))) delete all[k];
  S.storage.write('rain', all);
}
const rainSlot = asyncSlot({
  initial: (place) => rainSaved(S.placeKey(place)),
  // gewählter Ort: Heute zeigt es gleich, also vor dem Vorladen des Radars rechnen (urgent; prepRadar wartet darauf)
  load: (slot, place) => (offline() ? null : (rainBusy = { key: slot.key, p: rainSoon(place, { urgent: true }) }).p
    .then((data) => { saveRain(slot.key, data); return data; })),
  onUpdate: () => render(),
  // ohne neue Hochrechnung: ein Ergebnis, dessen Radarbild älter als RADAR_MAX_AGE_MIN ist, nicht mehr zeigen
  onError: (slot) => { if (Date.now() / 1000 - (slot.value?.t0 || 0) > RADAR_MAX_AGE_MIN * 60) { slot.value = null; render(); } },
});
let rainBusy = null; // laufende Hochrechnung für Heute: { key, p }
/** Fertig mit „Regen in X Minuten“ für den Ort (sofort, wenn nichts läuft) */
const rainDone = (place) => (rainBusy?.key === S.placeKey(place) ? rainBusy.p.then(() => {}, () => {}) : Promise.resolve());
function rainFor(place) {
  const key = S.placeKey(place), cur = rainSlot.current;
  if (cur?.key === key && !cur.busy && sourceDue(cur.value?.src, cur.value?.t0, cur.at)) rainSlot.renew();
  return rainSlot.get(key, key, place);
}

// Luftqualität und Pollen (Zwischenspeicher TTL_MIN.air; gespeicherte Werte sofort zeigen)
const airSlot = asyncSlot({
  initial: (place) => peekAir(place),
  load: (slot, place) => getAirRaw(place).then((raw) => raw || undefined),
  onUpdate: () => render(),
});
const airFor = (fc, place) => computeAir(airSlot.get(stampOf(fc), S.placeKey(place), place));

// Unsicherheit (bis dahin ohne Spannbreiten): Ensemble mit rund 160 Läufen (js/ensemble.js), sonst – oder wenn es
// fehlt – der Vergleich einzelner Modelle. Das Ensemble kostet bei Open-Meteo rund 32 Abrufe je Ort: sofort für die
// obersten Favoriten (STORE.ensemblePreload) und wenn es noch frisch gespeichert ist; ein anderer gewählter Ort
// bekommt es erst, wenn er PRELOAD_MS.ensembleDwell lang gewählt bleibt (Durchklicken kostet so nichts extra).
const isTop = (place, n) => S.getFavorites().slice(0, n).some((f) => S.placeKey(f) === S.placeKey(place));
const isSelected = (place) => !!S.currentPlace() && S.placeKey(S.currentPlace()) === S.placeKey(place);
const ensembleNow = (place) => ENSEMBLE.on && (isTop(place, STORE.ensemblePreload) || !!peekEnsemble(place)
  || (isSelected(place) && Date.now() - selectedAt >= PRELOAD_MS.ensembleDwell));
let ensembleTimer = 0;
const spreadSlot = asyncSlot({
  initial: (place) => { const e = peekRuns(place); return e && ensembleSpread(e); },
  async load(slot, place) {
    if (ensembleNow(place)) {
      const e = await getEnsemble(place);
      if (e) return ensembleSpread(e);
    } else if (ENSEMBLE.on && isSelected(place)) {
      // später erneut anfragen, falls der Ort dann noch gewählt ist
      clearTimeout(ensembleTimer);
      ensembleTimer = setTimeout(() => {
        if (isSelected(place) && spreadSlot.current?.key === slot.key) { spreadSlot.renew(); render(); }
      }, selectedAt + PRELOAD_MS.ensembleDwell - Date.now());
    }
    const e = await getSpread(place);
    return e ? ensembleSpread(e) : undefined;
  },
  onUpdate: () => render(),
});
const spreadFor = (fc, place) => spreadSlot.get(stampOf(fc), S.placeKey(place), place);

// ---------------- Vorladen im Hintergrund ----------------
// Alle Reiter für die Favoriten und jeden neu gewählten Ort, damit ein Wechsel sofort fertig ist.
// Jeder Schritt lässt aus, was noch frisch gespeichert ist.

// Klima kostet bei Open-Meteo pro Ort einmalig rund 900 Abrufe (30 Jahre Tageswerte; frei sind etwa
// 5000 pro Stunde): darum nur für die obersten Favoriten und den gewählten Ort (gesucht oder in der
// Favoritenliste angetippt) vorladen – diesen erst, wenn er PRELOAD_MS.climateDwell lang gewählt bleibt.
// Wer schnell weiterwechselt, lädt das Klima der übersprungenen Orte nicht (die Klima-Ansicht lädt es sofort).
const CLIMATE_PRELOAD = STORE.climatePreload;
let selectedAt = Date.now(); // seit wann der gewählte Ort gewählt ist (beim Start: seit dem Laden)
let climateTimer = 0;
async function climateStep(p) {
  const key = S.placeKey(p);
  const selected = () => S.currentPlace() && S.placeKey(S.currentPlace()) === key;
  if (!S.getFavorites().slice(0, CLIMATE_PRELOAD).some((f) => S.placeKey(f) === key)) {
    if (!selected()) return null;
    const left = selectedAt + PRELOAD_MS.climateDwell - Date.now();
    if (left > 0) {
      // Nicht hier warten – das hielte das Vorladen aller übrigen Orte auf. Stattdessen nach Ablauf nur diesen
      // Schritt erneut anmelden, falls der Ort dann noch gewählt ist
      clearTimeout(climateTimer);
      climateTimer = setTimeout(() => {
        if (selected()) preload([p], { first: true, key: S.placeKey, from: PRELOAD_STEPS.indexOf(climateStep) });
      }, left);
      return null;
    }
  }
  return climateComplete(p) ? null : getClimate(p);
}
const PRELOAD_STEPS = [
  async (p) => {                                           // Heute, Vorschau
    const res = await getForecast(p);
    if (res?.error?.kind === 'ratelimit') throw res.error;
  },
  async (p) => {                                           // Vorschau: Ensemble (oberste Favoriten), sonst Modellvergleich
    if (ENSEMBLE.on && isTop(p, STORE.ensemblePreload) && await getEnsemble(p)) return;
    await getSpread(p);
  },
  (p) => getAirRaw(p),                                     // Heute: Luft und Pollen
  (p) => getHires(p),                                      // Heute/morgen: Feinmodelle (nur mit HIRES.on)
  (p) => fetchMosmix(p.lat, p.lon),                        // Heute und Favoriten: Stationsvorhersage (nur Deutschland)
  (p) => fetchStation(p.lat, p.lon),                       // Heute und Favoriten: Messwert der Station (nur Deutschland)
  (p) => fetchDwdWarnings(p.lat, p.lon),                   // Heute: amtliche Warnungen
  async (p) => {                                           // Heute: Regen in X Minuten (Radar)
    const key = S.placeKey(p);
    if (rainSlot.current?.key === key) return; // gewählter Ort: rainFor kümmert sich
    const saved = rainSaved(key);
    if (saved && Date.now() / 1000 - (saved.t0 || 0) < TTL_MIN.rainPreload * 60) return;
    saveRain(key, await rainSoon(p));
  },
  () => paintFavs(),                                       // Favoriten: alles für „Jetzt“ ist da
  climateStep,                                             // Klima (oberste Favoriten, gewählter Ort)
];

// Radar des gewählten Orts (Messungen und Hochrechnung) bereitlegen, damit es beim Öffnen sofort flüssig abspielt
// (js/radar.js: prepareRadar) – gleich nach dem Start bzw. der Wahl des Orts: erst Heute (höchstens PRELOAD_MS.radarWait
// darauf warten), dann das Radar; solange die App offen ist, regelmäßig (lädt nur, wenn ein neues Radarbild fällig ist).
let radarPrepTimer = 0;
function prepRadar() {
  clearTimeout(radarPrepTimer);
  const p = S.currentPlace();
  if (!p || view.current === 'radar' || document.visibilityState !== 'visible') return;
  const left = selectedAt + PRELOAD_MS.radarWait - Date.now();
  if (left > 0 && st.loading) { radarPrepTimer = setTimeout(prepRadar, Math.min(left, PRELOAD_MS.readyPoll)); return; }
  prepareRadar(p, { ncAfter: () => rainDone(p) }); // die Hochrechnung des Radars erst nach der für Heute (ein Worker)
}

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
  if (el) { el.textContent = ''; setTimeout(() => (el.textContent = msg), ANNOUNCE_MS); }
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
  const once = (opts) => new Promise((res, rej) => {
    // ohne Antwort des Browsers (siehe GEO_MS.answer) wie eine Zeitüberschreitung behandeln
    const t = setTimeout(() => rej({ code: GEO_ERROR.timeout }), opts.timeout + GEO_MS.answer);
    navigator.geolocation.getCurrentPosition((p) => { clearTimeout(t); res(p); }, (e) => { clearTimeout(t); rej(e); }, opts);
  });
  return once({ enableHighAccuracy: false, timeout: GEO_MS.quick, maximumAge: GEO_MS.maxAge }).catch(async (err) => {
    // Chrome/Android meldet "verweigert" auch, wenn nur der Geräte-Standort aus ist –
    // dann (und bei Timeout/Fehler) einmal mit GPS erneut versuchen. Echte Ablehnung: sofort aufgeben.
    if (err.code === 1 && (await geoPermission()) !== 'granted') throw err;
    return once({ enableHighAccuracy: true, timeout: GEO_MS.precise, maximumAge: 0 });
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
      // innerhalb von GPS_SAME_M (js/config/thresholds.js) bleibt der bisherige GPS-Ort (gleiche Daten, kein Neuladen)
      const { place, moved } = S.gpsPlace(S.lastGpsPlace(), lat, lon);
      if (S.getSelection()?.type !== 'gps') S.selectGps(place);
      else if (moved) S.updateGpsPlace(place);
      else render(); // Ort unverändert: kein Auswahl-Ereignis, nur die Ladeanzeige beenden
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
      if (err.code === GEO_ERROR.denied) {
        // "verweigert" trotz erteilter Berechtigung => Ortungsdienst des Geräts ist aus
        const perm = await geoPermission();
        msg = perm === 'granted' ? GEO_MSG.deviceOff : GEO_MSG.blocked;
      } else {
        msg = err.code === GEO_ERROR.timeout ? GEO_MSG.timeout : GEO_MSG.unavailable;
      }
      setGpsMessage(msg);
      if (!userInitiated || view.current !== 'orte') toast(msg, { duration: TOAST_MS.geoError });
    },
  );
}

/** Beim Start: nur wenn zuletzt "Aktueller Standort" gewählt war, neu bestimmen. */
async function relocateOnStart() {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' });
    if (p && p.state === 'denied') {
      toast('Standortzugriff ist blockiert – zeige den zuletzt bekannten Standort.', { duration: TOAST_MS.geoBlocked });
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
  // Orte beginnt immer oben (Suche); die anderen Ansichten behalten ihre Position (bis ein anderer Ort gewählt wird)
  if (changed) window.scrollTo(0, name === 'orte' ? 0 : view.scroll[name] || 0);
  document.documentElement.classList.toggle('map-mode', name === 'radar');
  if (name === 'orte') onShowPlaces({ focusSearch });
  if (name === 'radar') showRadar(S.currentPlace(), st.fc?.data?.tz || S.currentPlace()?.tz); // ohne Vorhersage: Zeitzone des Ortes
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
  // nur bei anderer Ansicht: Zurück schließt auch das Blatt (js/sheet.js), die Ansicht bleibt dann wie sie ist
  window.addEventListener('popstate', () => {
    const name = location.hash.slice(1);
    if ((VIEWS.includes(name) ? name : 'heute') !== view.current) show(name);
  });
}

function init() {
  initTheme();
  injectSprite();
  initPlaces($('#view-orte'), {
    onSelect: (p) => { S.selectPlace(p); go('heute'); },
    onGps: () => locate({ userInitiated: true }),
    gpsState: () => ({ busy: st.gpsBusy }),
    shownNow: (place) => (lastData?.today && S.placeKey(lastData.place) === S.placeKey(place) ? lastData.today.data : null),
  });
  initRadarView($('#view-radar'));
  // Klimadaten kommen asynchron: dann nur die Klima-Ansicht neu zeichnen (falls sichtbar, sonst beim Öffnen)
  setClimateRefresh(() => { dirty.add('klima'); if (touching) renderLater = true; else paint(view.current); });
  wireGlobalActions();

  // erst vorladen, wenn die sichtbare Ansicht ihre Vorhersage hat
  initPreload({ steps: PRELOAD_STEPS, isReady: () => !st.loading && !st.gpsBusy });
  let selKey = S.currentPlace() ? S.placeKey(S.currentPlace()) : null;
  S.on('selection', () => {
    // anderer Ort: Heute, Vorschau und Klima beginnen wieder oben (nicht dort, wo man den alten Ort verlassen hat)
    const key = S.currentPlace() ? S.placeKey(S.currentPlace()) : null;
    if (key !== selKey) { selKey = key; selectedAt = Date.now(); clearTimeout(climateTimer); clearTimeout(ensembleTimer); view.scroll = {}; }
    load(); preload([S.currentPlace()], { first: true, key: S.placeKey }); prepRadar();
    if (view.current === 'radar') showRadar(S.currentPlace(), st.fc?.data?.tz || S.currentPlace()?.tz); // ohne Vorhersage: Zeitzone des Ortes
  });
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
  const expired = () => st.fc && !isFresh(st.fc);
  // neuer Tag (Ortszeit) seit dem letzten Abruf: einmal neu laden, ohne FORECAST_TTL abzuwarten
  const newDay = () => st.fc && todayIndex(st.fc.data) > 0 && dayKey(lastTry / 1000, st.fc.data.tz) !== dayKey(Date.now() / 1000, st.fc.data.tz);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && expired()) { load(); preloadAll(); }
    prepRadar();
  });
  setInterval(prepRadar, RADAR_REFRESH_MS.check);
  // Jede Minute: bleibt die App offen, nach FORECAST_TTL neu laden (wie beim Zurückkehren; nach einem
  // Fehlschlag erst wieder nach FORECAST_TTL), sonst Heute und Orte („Stand“, Ortszeit) und bei neuer
  // Stunde alles neu zeichnen
  setInterval(() => {
    if (document.visibilityState !== 'visible' || st.loading) return;
    if (!isOffline() && ((expired() && Date.now() - lastTry > FORECAST_TTL) || newDay())) { load({ force: newDay() }); preloadAll(); return; }
    if (['heute', 'orte'].includes(view.current) || (st.fc && atNow(st.fc.data) !== st.fc.data)) render();
  }, CLOCK_MS);

  const sel = S.getSelection();
  const initial = location.hash.slice(1);
  if (!sel) {
    go('orte', { replace: true, focusSearch: true });
    render();
  } else {
    go(VIEWS.includes(initial) ? initial : 'heute', { replace: true });
    load();
    prepRadar();
    if (sel.type === 'gps') relocateOnStart();
  }
  preloadAll();
  document.documentElement.classList.add('ready');
  initAppUpdate();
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
  S.storeReady.then(init);
}
