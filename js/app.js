// Einstieg: Tab-Navigation, Datenfluss, Zeichnen, Pull-to-Refresh, Service Worker. Zusatzdaten: js/extras.js,
// Vorladen: js/prefetch.js, Standort: js/geo.js.
import { injectSprite } from './icons.js';
import * as S from './state.js';
import { peekForecast, atNow, isFresh, FORECAST_TTL } from './api.js';
import { loadForecast } from './dwd-forecast.js';
import { extrasFor, forceWarnings, initExtras, stampOf, startRain, rainDone } from './extras.js';
import { initPrefetch, preloadAll, preloadSelected, prepRadar } from './prefetch.js';
import { selectionChanged } from './selected.js';
import { initGeo, gpsBusy, locate, relocateOnStart } from './geo.js';
import { renderToday } from './ui-today.js';
import { renderForecast } from './ui-forecast.js';
import { renderClimate, setClimateRefresh } from './ui-climate.js';
import { initRadarView, showRadar, hideRadar, setRadarTz } from './radar.js';
import { mergeWarnings } from './warnings.js';
import { viewData } from './view-data.js';
import { todayIndex } from './days.js';
import { dayKey } from './time.js';
import { openWarnings } from './ui-warnings.js';
import { initPlaces, onShowPlaces, refreshFavs, renderInstall } from './ui-places.js';
import { loadFavCurrent } from './ui-favs.js';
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
const view = { current: null, scroll: {} };
const st = { fc: null, fcKey: null, loading: false, error: null, warnings: [] };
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
  const x = fc ? extrasFor(fc, ctx.place) : null;
  // Eine Datenbasis für alle Ansichten und die berechneten Hinweise (js/view-data.js): Radarabgleich der
  // nächsten RADAR_SPAN_MIN Minuten, ab MEDIAN_FROM_DAY Median der Modelle
  const vd = x && viewData(fc.data, x.rain, x.spread, x);
  st.warnings = x ? mergeWarnings(x.official, vd.calc) : [];
  lastData = { ...ctx, fc, today: vd?.today ?? null, shown: vd?.shown ?? null, loading: st.loading || gpsBusy(), error: st.error,
    warnings: st.warnings, spread: x?.spread ?? null, spreadPending: !!x?.spreadPending, rain: x?.rain ?? null, air: x?.air ?? null };
  for (const name in RENDERERS) dirty.add(name);
  paint(view.current);
  paintFavs();
  if (fc) setRadarTz(fc.data.tz);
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
  if (changed) stopPull();
  view.current = name;
  for (const v of VIEWS) {
    const el = $('#view-' + v);
    el.hidden = v !== name;
  }
  paint(name); // erst sichtbar, dann zeichnen: Verborgen haben die Diagramme keine Breite und würden gleich noch einmal gezeichnet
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
  initExtras(render);
  initGeo({ render, showToday: () => go('heute'), placesOpen: () => view.current === 'orte' });
  initPlaces($('#view-orte'), {
    onSelect: (p) => { S.selectPlace(p); go('heute'); },
    onGps: () => locate({ userInitiated: true }),
    gpsState: () => ({ busy: gpsBusy() }),
    shownNow: (place) => (lastData?.today && S.placeKey(lastData.place) === S.placeKey(place) ? lastData.today.data : null),
  });
  initRadarView($('#view-radar'));
  // Klimadaten kommen asynchron: dann nur die Klima-Ansicht neu zeichnen (falls sichtbar, sonst beim Öffnen)
  setClimateRefresh(() => { dirty.add('klima'); if (touching) renderLater = true; else paint(view.current); });
  wireGlobalActions();

  initPrefetch({ ready: () => !st.loading && !gpsBusy(), loading: () => st.loading, radarOpen: () => view.current === 'radar', favsReady: paintFavs });
  let selKey = S.currentPlace() ? S.placeKey(S.currentPlace()) : null;
  S.on('selection', () => {
    // anderer Ort: Heute, Vorschau und Klima beginnen wieder oben (nicht dort, wo man den alten Ort verlassen hat)
    const key = S.currentPlace() ? S.placeKey(S.currentPlace()) : null;
    if (key !== selKey) { selKey = key; selectionChanged(); view.scroll = {}; }
    load(); preloadSelected(); prepRadar();
    if (view.current === 'radar') showRadar(S.currentPlace(), st.fc?.data?.tz || S.currentPlace()?.tz); // ohne Vorhersage: Zeitzone des Ortes
  });
  S.on('settings', render);
  S.on('favorites', () => { render(); preloadAll(); });

  trackTouches();
  initSwipeNav({ views: VIEWS, current: () => view.current, go });
  initInstall(() => { render(); renderInstall(); });
  renderInstall();

  stopPull = initPullToRefresh({
    can: () => !!S.currentPlace() && (view.current === 'heute' || view.current === 'vorschau'),
    onRefresh: () => {
      if (S.getSelection()?.type === 'gps') locate({ userInitiated: false });
      return load({ force: true });
    },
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
