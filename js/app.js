// Einstieg: Tab-Navigation, Datenfluss, Zeichnen, Pull-to-Refresh, Service Worker. Zusatzdaten: js/extras.js,
// Vorladen: js/prefetch.js, Standort: js/geo.js.
import { injectSprite } from './icons.js';
import * as S from './state.js';
import { peekForecast, atNow, isFresh, retryAt, dayLimit, FORECAST_TTL } from './api.js';
import { loadForecast } from './dwd-forecast.js';
import { extrasFor, forceWarnings, initExtras, stampOf, startRain, rainDone } from './extras.js';
import { initPrefetch, preloadAll, preloadSelected, prepRadar } from './prefetch.js';
import { selectionChanged } from './selected.js';
import { initGeo, gpsBusy, locate, relocateOnStart } from './geo.js';
import { renderToday, resetHour } from './ui-today.js';
import { renderForecast, daysChart } from './ui-forecast.js';
import { renderClimate, setClimateRefresh } from './ui-climate.js';
import { initRadarView, showRadar, hideRadar, setRadarTz, refreshRadarPlace, radarModeNow, radarNow } from './radar.js';
import { mergeWarnings } from './warnings.js';
import { viewData } from './view-data.js';
import { todayIndex } from './days.js';
import { dayKey } from './time.js';
import { openWarnings } from './ui-warnings.js';
import { initPlaces, onShowPlaces, refreshFavs } from './ui-places.js';
import { openSettings, refreshSettings } from './ui-settings.js';
import { weatherAt } from './at-time.js';
import { timeline } from './rain-soon.js';
import { initHowto } from './howto.js';
import { loadFavCurrent, savedNow } from './ui-favs.js';
import { openFavMenu } from './fav-menu.js';
import { initTilesEdit, startTilesEdit, stopTilesEdit } from './tiles-edit.js';
import { hintOnce, hintView } from './hint.js';
import { initViewport } from './viewport.js';
import { isWide, initWide, initBigText, fillView, placeCard, radarCard, onTileCols } from './wide.js';
import { initSide } from './side.js';
import { firstStart, startBusy, startFrame, startLeave, startNote } from './first-start.js';
import { initPullToRefresh } from './ptr.js';
import { initSwipeNav } from './swipe.js';
import { initInstall } from './install.js';
import { openShare } from './share.js';
import { $, $$, toast, isOffline, report } from './util.js';
import { errorCard } from './ui-parts.js';
import { initTheme } from './theme.js';
import { keepFocus } from './morph.js';
import { initAppUpdate } from './app-update.js';
import { CLOCK_MS, RADAR_REFRESH_MS } from './config/timing.js';

/** ms – Bildschirmleser: kurze Pause, damit dieselbe Meldung erneut vorgelesen wird */
const ANNOUNCE_MS = 30;

const VIEWS = ['heute', 'vorschau', 'radar', 'klima', 'orte'];
// weitere Adressen: „Übersicht“ gibt es nur im breiten Fenster (js/wide.js), „start“ nur ohne Ort (js/first-start.js).
// Sie zeigen Teile derselben Abschnitte der Seite
const SECTION = { uebersicht: 'heute', start: 'radar' };
const sectionOf = (name) => SECTION[name] || name;
const TITLES = { heute: '', uebersicht: 'Übersicht', vorschau: 'Vorschau', radar: 'Radar', klima: 'Klima', orte: 'Orte', start: '' };
/** Startansicht mit Ort */
const home = () => (isWide() ? 'uebersicht' : 'heute');
/** Ansicht, die es im Fenster gibt */
function fitView(name) {
  if (!Object.hasOwn(TITLES, name) || (name === 'start' && S.getSelection())) return home();
  return name === 'uebersicht' && !isWide() ? 'heute' : name;
}
const view = { current: null, scroll: {} };
const st = { fc: null, fcKey: null, loading: false, error: null, warnings: [], again: Infinity }; // again: Tageslimit vorbei (ms)
let loadCtrl = null;
let stopPull = () => {}; // Ziehen zum Aktualisieren abbrechen (js/ptr.js)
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

/** Gezeigte Ansicht an die Fensterhöhe anpassen, dann die Radarkarte auf ihren Platz legen */
function fit() {
  const root = document.querySelector('.view:not([hidden])');
  if (root) fillView(root, view.current);
  placeCard();
}

function paint(name) {
  if (!lastData || !dirty.has(name)) return;
  dirty.delete(name);
  const root = $('#view-' + name);
  // Ein Fehler beim Zeichnen (unerwartete Daten) darf die App nicht einfrieren: Fehlerkarte mit „Erneut versuchen“
  // (lädt neu und zeichnet erneut), der Fehler selbst landet in der Konsole
  try {
    keepFocus(root, () => RENDERERS[name](root, lastData, view.current));
    if (name === 'heute') daysChart(view.current === 'uebersicht' ? $('#over-chart') : null, lastData);
    fit();
  } catch (e) {
    report(e);
    root.innerHTML = errorCard({ kind: 'render' });
  }
}

/** Offene Favoritenliste: zeigt neue Daten sofort, sonst stünde dort bis zum nächsten Öffnen etwas anderes als in „Heute“ */
function paintFavs() {
  if (view.current !== 'orte' && !isWide()) return;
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
  const x = fc ? extrasFor(fc, ctx.place) : null;
  // Eine Datenbasis für alle Ansichten und die berechneten Hinweise (js/view-data.js): Radarabgleich der
  // nächsten RADAR_SPAN_MIN Minuten, ab MEDIAN_FROM_DAY Median der Modelle
  const vd = x && viewData(fc.data, x.rain, x.spread, x);
  st.warnings = x ? mergeWarnings(x.official, vd.calc) : [];
  lastData = { ...ctx, fc, today: vd?.today ?? null, shown: vd?.shown ?? null, loading: st.loading || gpsBusy(), error: st.error,
    warnings: st.warnings, spread: x?.spread ?? null, spreadPending: !!x?.spreadPending, rain: x?.rain ?? null, rainState: x?.rainState ?? 'busy', air: x?.air ?? null, scene: x?.scene ?? null };
  for (const name in RENDERERS) dirty.add(name);
  startBusy(gpsBusy());
  paint(sectionOf(view.current));
  paintFavs();
  if (fc) setRadarTz(fc.data.tz);
  refreshRadarPlace();
}

// ---------------- Daten laden ----------------

async function load({ force = false } = {}) {
  if (force) forceWarnings();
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
    const res = await loadForecast(place, { force: true, signal: ctrl.signal, onLate(late) {
      if (ctrl.signal.aborted || !st.fc?.simple) return;
      st.fc = late;
      st.error = null;
      render();
    } });
    if (ctrl.signal.aborted) return;
    st.fc = res;
    st.fcKey = key;
    st.error = res.error || null;
    if (res.simple) announce('Vereinfachte Vorhersage des DWD.');
    else if (res.error) announce(res.error.kind === 'offline' ? 'Offline – zeige gespeicherte Daten.' : 'Aktualisierung fehlgeschlagen – zeige gespeicherte Daten.');
  } catch (e) {
    if (e.kind === 'aborted') return;
    st.error = e;
    st.again = dayLimit(e) ? retryAt(e) + CLOCK_MS : Infinity; // etwas Luft, falls die Uhr des Geräts vorgeht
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

// ---------------- Navigation ----------------

function go(name, { replace = false, ...o } = {}) {
  name = fitView(name);
  const hash = '#' + name;
  if (location.hash !== hash) {
    if (replace) history.replaceState(null, '', hash);
    else history.pushState(null, '', hash);
  }
  show(name, o);
}

function show(name, { focusSearch = false, edit = false } = {}) {
  name = fitView(name);
  const last = view.current, section = sectionOf(name), over = name === 'uebersicht', map = section === 'radar';
  if (last) view.scroll[last] = window.scrollY;
  const changed = last !== name;
  if (changed) { stopPull(); stopTilesEdit({ render: false }); resetHour(); dirty.add('heute'); }
  view.current = name;
  for (const v of VIEWS) $('#view-' + v).hidden = v !== section && !(over && v === 'radar');
  document.documentElement.classList.toggle('map-mode', map);
  if (name === 'start' || last === 'start') firstStart(name === 'start', { onGps: () => locate({ userInitiated: true }), onSearch: () => go('orte', { focusSearch: true }) });
  paint(section); // erst sichtbar, dann zeichnen: Verborgen haben die Diagramme keine Breite und würden gleich noch einmal gezeichnet
  $$('a[data-view]').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = `${TITLES[name] ? `${TITLES[name]} – ` : ''}Rainbow Radar`;
  // Orte beginnt immer oben (Suche); die anderen Ansichten behalten ihre Position (bis ein anderer Ort gewählt wird)
  if (changed) window.scrollTo(0, section === 'orte' ? 0 : view.scroll[name] || 0);
  if (changed) radarCard(over, (over && last === 'radar') || (name === 'radar' && last === 'uebersicht'));
  hintView(name);
  if (name === 'radar' && S.currentPlace()) hintOnce('mapHint');
  if (section === 'orte') onShowPlaces({ focusSearch, edit });
  if (over) { radarModeNow(); if (changed) radarNow(); }
  if (map || over) openRadar();
  else hideRadar();
}
const openRadar = () => showRadar(S.currentPlace(), st.fc?.data?.tz || (S.currentPlace() ? S.currentPlace().tz : Intl.DateTimeFormat().resolvedOptions().timeZone), { start: view.current === 'start' }); // ohne Vorhersage: Zeitzone des Ortes

/** Ort wählen und zeigen: in „Heute“, im breiten Fenster in der offenen Ansicht, sofern sie zum Ort gehört */
function pickPlace(p, { stay = false } = {}) {
  S.selectPlace(p);
  go(stay && isWide() && sectionOf(view.current) !== 'orte' ? view.current : home());
}
const search = () => go('orte', { focusSearch: true });
/** Standort gefunden: beim ersten Start fliegt die Karte erst hin */
function showPlace() {
  if (view.current !== 'start') { go(home()); return; }
  startLeave(S.currentPlace()).then(() => { if (view.current === 'start') go(home(), { replace: true }); });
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
      case 'fav-menu': openFavMenu(btn, { onPick: (p) => pickPlace(p, { stay: true }), onGps: () => locate({ userInitiated: true }), onSearch: search }); break;
      case 'radar-grow': go('radar'); break;
      case 'radar-shrink': go('uebersicht'); break;
      case 'pick-saved': { const p = S.getFavorites().find((f) => S.placeKey(f) === btn.dataset.k); if (p) pickPlace(p); break; }
      case 'edit-tiles': startTilesEdit(); break;
      case 'settings': openSettings(); break;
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
  document.addEventListener('click', (e) => {
    const v = e.target.closest('a[data-view]')?.dataset.view;
    if (!v || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    if (v === view.current) window.scrollTo({ top: 0, behavior: 'smooth' });
    else go(v);
  });
  // nur bei anderer Ansicht: Zurück schließt auch das Blatt (js/sheet.js), die Ansicht bleibt dann wie sie ist
  window.addEventListener('popstate', () => {
    const name = location.hash.slice(1);
    if (fitView(name) !== view.current) show(name);
  });
}

/** Wetter am gewählten Ort für die Radarkarte: jetzt wie in „Heute“, oder zum Zeitpunkt t (s) ihrer Zeitleiste; past: Radarmessungen am Ort.
 *  Dort zählt die Hochrechnung so, wie Karte und Blase sie zeigen (ohne den Abgleich mit dem Modell) */
function placeWeather(t = null, past = []) {
  const today = lastData?.today;
  if (!today) return null;
  return t == null ? today.data.current : weatherAt(today.data, [...past, ...((lastData.rain && timeline(lastData.rain)) || [])], t);
}

function init() {
  initTheme();
  injectSprite();
  initTilesEdit({ root: () => $('#view-heute'), render: () => { dirty.add('heute'); render(); window.scrollTo(0, 0); }, announce, released: () => { touching = 0; } });
  initExtras(render);
  initGeo({ render, showToday: showPlace, placesOpen: () => view.current === 'orte' && !isWide(), note: startNote });
  initPlaces($('#view-orte'), {
    onSelect: pickPlace,
    onGps: () => locate({ userInitiated: true }),
    gpsState: () => ({ busy: gpsBusy() }),
    shownNow: (place) => (lastData?.today && S.placeKey(lastData.place) === S.placeKey(place) ? lastData.today.data : null),
  });
  initRadarView($('#view-radar'), { now: placeWeather, known: savedNow, onPick: (p) => pickPlace(p), onFrame: startFrame });
  initSide({ onPick: (p) => pickPlace(p, { stay: true }), onGps: () => locate({ userInitiated: true }), onSearch: search, onEdit: () => go('orte', { edit: true }), onSettings: openSettings });
  initHowto(() => lastData);
  initViewport();
  initWide(() => { if (view.current) go(view.current, { replace: true }); });
  initBigText(render);
  onTileCols(render);
  window.addEventListener('resize', fit);
  // Klimadaten kommen asynchron: dann nur die Klima-Ansicht neu zeichnen (falls sichtbar, sonst beim Öffnen)
  setClimateRefresh(() => { dirty.add('klima'); if (touching) renderLater = true; else paint(sectionOf(view.current)); });
  wireGlobalActions();

  initPrefetch({ ready: () => !st.loading && !gpsBusy(), loading: () => st.loading, radarOpen: () => ['radar', 'uebersicht'].includes(view.current), favsReady: paintFavs });
  let selKey = S.currentPlace() ? S.placeKey(S.currentPlace()) : null;
  S.on('selection', () => {
    // anderer Ort: Heute, Vorschau und Klima beginnen wieder oben (nicht dort, wo man den alten Ort verlassen hat)
    const key = S.currentPlace() ? S.placeKey(S.currentPlace()) : null;
    if (key !== selKey) { selKey = key; selectionChanged(); view.scroll = {}; }
    load(); preloadSelected(); prepRadar();
    if (['radar', 'uebersicht'].includes(view.current)) openRadar();
  });
  S.on('settings', () => { render(); refreshSettings(); });
  S.on('favorites', () => { render(); preloadAll(); });

  trackTouches();
  initSwipeNav({ views: VIEWS, current: () => (isWide() ? '' : view.current), go });
  initInstall(() => { render(); refreshSettings(); });

  stopPull = initPullToRefresh({
    can: () => !!S.currentPlace() && ['heute', 'uebersicht', 'vorschau'].includes(view.current),
    onRefresh: () => {
      if (S.getSelection()?.type === 'gps') locate({ userInitiated: false });
      return load({ force: true });
    },
  });

  window.addEventListener('online', () => { if (st.error || st.fc?.stale) load({ force: true }); });
  window.addEventListener('offline', () => render());
  const expired = () => st.fc && !isFresh(st.fc);
  // Tageslimit ohne gespeicherte Daten: von selbst neu laden, sobald es vorbei ist
  const limitOver = () => !st.fc && st.error && Date.now() >= st.again;
  // neuer Tag (Ortszeit) seit dem letzten Abruf: einmal neu laden, ohne FORECAST_TTL abzuwarten
  const newDay = () => st.fc && todayIndex(st.fc.data) > 0 && dayKey(lastTry / 1000, st.fc.data.tz) !== dayKey(Date.now() / 1000, st.fc.data.tz);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    // Nach einer Pause steht der Wetterkopf wieder auf jetzt, nicht auf der zuletzt angetippten Stunde
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt >= CLOCK_MS) { resetHour(); render(); }
    if (document.visibilityState === 'visible' && (expired() || limitOver())) { load(); preloadAll(); }
    prepRadar();
  });
  setInterval(prepRadar, RADAR_REFRESH_MS.check);
  // Jede Minute: bleibt die App offen, nach FORECAST_TTL neu laden (wie beim Zurückkehren; nach einem
  // Fehlschlag erst wieder nach FORECAST_TTL), sonst Heute und Orte („Stand“, Ortszeit) und bei neuer
  // Stunde alles neu zeichnen
  setInterval(() => {
    if (document.visibilityState !== 'visible' || st.loading) return;
    if (!isOffline() && (limitOver() || (expired() && Date.now() - lastTry > FORECAST_TTL) || newDay())) { load({ force: newDay() }); preloadAll(); return; }
    if (['heute', 'orte'].includes(sectionOf(view.current)) || (st.fc && atNow(st.fc.data) !== st.fc.data)) render();
  }, CLOCK_MS);

  const sel = S.getSelection();
  const initial = location.hash.slice(1);
  if (!sel) {
    if (S.getFavorites().length) go('orte', { replace: true, focusSearch: true }); // die App ist bekannt, nur kein Ort gewählt
    else go('start', { replace: true });
    render();
  } else {
    go(initial, { replace: true });
    const place = S.currentPlace();
    if (place) startRain(place);
    load();
    prepRadar();
    if (sel.type === 'gps') relocateOnStart();
    // Favoritenliste schon füllen, bevor sie geöffnet wird – aber erst nach „Regen in X Minuten“ (die Startansicht hat Vorrang)
    if (place) rainDone(place).then(loadFavCurrent);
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
