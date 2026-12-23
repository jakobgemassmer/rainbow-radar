// Ansicht "Orte": Suche, aktueller Standort, Favoriten, Einheiten, Info.
import { canInstall } from './install.js';
import { uiIcon, wxIcon } from './icons.js';
import { wxIconKey, wxText } from './weathercodes.js';
import * as S from './state.js';
import * as U from './units.js';
import { THEME_OPTIONS } from './theme.js';
import { POLLEN, pollenSelection } from './air.js';
import { searchPlaces, getCurrentMany, peekForecast, peekRuns, errorText } from './api.js';
import { currentCode, validRain } from './rain-soon.js';
import { esc, debounce, placeSubtitle, $ } from './util.js';
import { keepFocus } from './morph.js';
import { viewData } from './view-data.js';
import { peekStation, fetchStation } from './station.js';
import { peekMosmix, fetchMosmix } from './mosmix.js';
import { peekHires } from './hires.js';
import { ensembleSpread } from './ensemble.js';
import { fmtTime, MIN_MS } from './time.js';
import { RADAR_SPAN_MIN, RADAR_SURE_MIN, ENSEMBLE, MEDIAN_FROM_DAY, STATION, HIRES, BLEND, MOSMIX, WET_DBZ, CLOUD_CODE, HIGH_CLOUD_WEIGHT, RAIN_SUN_MIN, RAIN_MIN_TEMP, SNOW_MAX_TEMP, SPREAD_RAIN_MODELS,
  KIND_SHARE, RAIN_RATE, SNOW_RATE, DRIZZLE_MAX, LONG_RAIN, DRY_DAY_FROM, SPREAD_LEVEL, GUST_ROUGH } from './config/thresholds.js';
import { dbzToRate } from './radar-tiles.js';
import { APP_VERSION, ENSEMBLE_MODELS, SPREAD_MODELS, MODEL_PROVIDERS, NORMAL_FROM, NORMAL_TO, SEA_FROM, DWD_RADAR, RV_STEP_S } from './config/sources.js';
import { NOWCAST, SAT_CLOUDS } from './config/tuning.js';
import { TTL_MIN } from './config/timing.js';
import { POLLEN_MAX, SEARCH_MS, SEARCH_MIN_CHARS } from './config/display.js';

let root;
let handlers;
let editMode = false;
let searchCtrl = null;
let lastResults = [];
/** Eingabe (getrimmt), zu der lastResults gehört; laufende Suche: { text, done } */
let lastQuery = '';
let pending = null;
let runSearch = null; // entprellte Suche beim Tippen
let favCurrent = {};
let favLoadPending = false;

export function initPlaces(el, h) {
  root = el;
  handlers = h; // { onSelect(place), onGps(), gpsState(), shownNow(place) }
  root.innerHTML = `
    <header class="large-title">
      <h1 id="places-title">Orte</h1>
      <button type="button" class="text-btn" id="edit-btn" data-action="edit" aria-pressed="false">Bearbeiten</button>
    </header>
    <form class="search" role="search" id="search-form" autocomplete="off">
      <label for="q" class="sr-only">Ort suchen</label>
      ${uiIcon('search', 'ui-ic search-ic')}
      <input type="search" id="q" name="q" placeholder="Stadt, Ort oder PLZ suchen" enterkeyhint="search"
        autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false" aria-describedby="search-status" aria-controls="search-results">
      <button type="button" class="search-clear" data-action="clear-search" aria-label="Suche löschen" hidden>${uiIcon('close')}</button>
    </form>
    <p id="search-status" class="sr-only" aria-live="polite"></p>
    <div id="search-results" class="search-results" hidden></div>
    <div id="places-main">
      <div class="group" id="gps-group"></div>
      <p class="group-hint" id="gps-msg" role="alert" hidden></p>
      <h2 class="group-title">Favoriten</h2>
      <ul class="group" id="fav-list"></ul>
      <h2 class="group-title">Einheiten</h2>
      <div class="group" id="units"></div>
      <h2 class="group-title">Einstellungen</h2>
      <div class="group" id="theme"></div>
      <div id="install-group"></div>
      <h2 class="group-title">Info</h2>
      <div class="group info" id="info"></div>
    </div>`;

  const q = $('#q', root);
  runSearch = debounce(() => doSearch(q.value), SEARCH_MS.debounce);
  q.addEventListener('input', () => {
    $('.search-clear', root).hidden = !q.value;
    if (q.value.trim().length < SEARCH_MIN_CHARS) {
      runSearch.cancel();
      searchCtrl?.abort();
      showResults(null);
    } else runSearch();
  });
  // Enter wählt den ersten Treffer – aber nur, wenn die Treffer zur aktuellen Eingabe gehören. Sonst erst
  // suchen (bzw. die laufende Suche für genau diese Eingabe abwarten), dann wählen; wer inzwischen weitertippt,
  // bekommt nur die Liste.
  $('#search-form', root).addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = q.value.trim();
    if (!text) return;
    runSearch.cancel();
    if (lastQuery !== text) await (pending?.text === text ? pending.done : doSearch(text));
    if (q.value.trim() === text && lastQuery === text && lastResults[0]) choose(lastResults[0]);
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') clearSearch();
    if (e.key === 'ArrowDown') {
      const first = $('#search-results .row-main', root);
      if (first) { e.preventDefault(); first.focus(); }
    }
  });
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  renderUnits();
  renderTheme();
  renderInfo();
  S.on('favorites', () => { renderFavs(); loadFavCurrent(); });
  S.on('selection', renderFavs);
  S.on('settings', () => keepFocus(root, () => { renderUnits(); renderTheme(); renderFavs(); }));
  renderGps();
  renderFavs();
}

export function onShowPlaces({ focusSearch = false } = {}) {
  renderGps();
  refreshFavs();
  loadFavCurrent();
  if (focusSearch) setTimeout(() => $('#q', root)?.focus(), SEARCH_MS.focus);
}

export function setGpsMessage(msg) {
  const el = $('#gps-msg', root);
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}

export function renderGps() {
  const sel = S.getSelection();
  const active = sel?.type === 'gps';
  const st = handlers.gpsState?.() || {};
  const p = active ? sel.place : null;
  $('#gps-group', root).innerHTML = `
    <button type="button" class="row" data-action="gps" ${active ? 'aria-current="true"' : ''} ${st.busy ? 'aria-busy="true"' : ''}>
      <span class="row-icon row-icon-blue">${uiIcon(active ? 'location-fill' : 'location')}</span>
      <span class="row-text">
        <span class="row-title">Aktueller Standort</span>
        <span class="row-sub">${st.busy ? 'Standort wird bestimmt …' : p?.name ? esc(p.name) : 'Per GPS bestimmen'}</span>
      </span>
      ${active ? `<span class="row-check" aria-label="ausgewählt">${uiIcon('check')}</span>` : ''}
    </button>`;
}

export function renderInstall() {
  const box = root && $('#install-group', root);
  if (!box) return;
  box.innerHTML = canInstall() ? `
    <h2 class="group-title">App</h2>
    <div class="group">
      <button type="button" class="row" data-action="install">
        <span class="row-icon row-icon-blue">${uiIcon('install')}</span>
        <span class="row-text"><span class="row-title">Rainbow Radar installieren</span>
        <span class="row-sub">Als App auf dem Startbildschirm</span></span>
      </button>
    </div>` : '';
}

function doSearch(raw) {
  const text = raw.trim();
  const done = searchNow(text);
  pending = { text, done };
  done.finally(() => { if (pending?.done === done) pending = null; });
  return done;
}

async function searchNow(text) {
  searchCtrl?.abort();
  const ctrl = (searchCtrl = new AbortController());
  const status = $('#search-status', root);
  const box = $('#search-results', root);
  box.hidden = false;
  box.setAttribute('aria-busy', 'true');
  if (!lastResults.length) box.innerHTML = `<p class="search-empty">Suche …</p>`;
  try {
    const res = await searchPlaces(text, { signal: ctrl.signal });
    if (ctrl !== searchCtrl) return; // inzwischen neue Suche: deren Ergebnis zählt
    lastResults = res;
    lastQuery = text;
    showResults(res);
    status.textContent = res.length ? `${res.length} Orte gefunden` : 'Keine Orte gefunden';
  } catch (e) {
    if (e.kind === 'aborted' || ctrl !== searchCtrl) return;
    lastResults = [];
    lastQuery = '';
    box.innerHTML = `<p class="search-empty">${esc(errorText(e))}</p>`;
    status.textContent = errorText(e);
  } finally {
    if (ctrl === searchCtrl) box.removeAttribute('aria-busy');
  }
}

function showResults(res) {
  const box = $('#search-results', root);
  const main = $('#places-main', root);
  if (res == null) {
    lastResults = [];
    lastQuery = '';
    box.hidden = true;
    box.innerHTML = '';
    main.hidden = false;
    return;
  }
  main.hidden = true;
  box.hidden = false;
  if (!res.length) {
    box.innerHTML = `<p class="search-empty">Keine Orte gefunden. Prüfe die Schreibweise oder versuche eine größere Stadt in der Nähe.</p>`;
    return;
  }
  box.innerHTML = `<ul class="group">${res.map((p, i) => {
    const fav = S.isFavorite(p);
    return `<li class="row-wrap">
      <button type="button" class="row row-main" data-action="pick" data-i="${i}">
        <span class="row-text"><span class="row-title">${esc(p.name)}</span><span class="row-sub">${esc(placeSubtitle(p))}</span></span>
      </button>
      <button type="button" class="icon-btn row-acc" data-action="fav-result" data-i="${i}" aria-pressed="${fav}"
        aria-label="${esc(p.name)} ${fav ? 'aus Favoriten entfernen' : 'zu Favoriten hinzufügen'}">${uiIcon(fav ? 'star-fill' : 'star')}</button>
    </li>`;
  }).join('')}</ul>`;
}

function clearSearch() {
  const q = $('#q', root);
  q.value = '';
  $('.search-clear', root).hidden = true;
  runSearch?.cancel();
  searchCtrl?.abort();
  showResults(null);
}

function choose(p) {
  clearSearch();
  handlers.onSelect(p);
}

/** Favoritenliste neu zeichnen, der Tastaturfokus bleibt */
export const refreshFavs = () => keepFocus(root, renderFavs);

function renderFavs() {
  const list = $('#fav-list', root);
  if (!list) return;
  const favs = S.getFavorites();
  const sel = S.getSelection();
  $('#edit-btn', root).hidden = favs.length === 0;
  if (!favs.length) {
    editMode = false;
    list.innerHTML = `<li class="row row-static"><span class="row-text"><span class="row-sub row-note">Noch keine Favoriten. Suche einen Ort und tippe auf den Stern.</span></span></li>`;
    return;
  }
  const rain = S.storage.read('rain', {}); // gespeicherte Hochrechnungen: einmal je Zeichnen lesen
  list.innerHTML = favs.map((p, i) => {
    const k = S.placeKey(p);
    const active = sel?.type === 'place' && S.placeKey(sel.place) === k;
    const cur = favNow(p, favCurrent[k], validRain(rain[k]) ? rain[k] : null, active);
    const wx = cur ? `${wxIcon(wxIconKey(cur.code, cur.isDay), 'wx wx-row', wxText(cur.code, cur.isDay))}<span class="row-temp">${U.temp(cur.temp)}</span>` : '';
    const time = cur?.tz ? fmtTime(Math.floor(Date.now() / 1000), cur.tz) : '';
    return `<li class="row-wrap${editMode ? ' editing' : ''}">
      ${editMode ? `<button type="button" class="icon-btn row-del" data-action="remove" data-i="${i}" aria-label="${esc(p.name)} entfernen">${uiIcon('minus')}</button>` : ''}
      <button type="button" class="row row-main" data-action="pick-fav" data-i="${i}" ${active ? 'aria-current="true"' : ''} ${editMode ? 'tabindex="-1" aria-hidden="true"' : ''}>
        <span class="row-text">
          <span class="row-title">${esc(p.name)}${active ? ` <span class="sr-only">(ausgewählt)</span>` : ''}</span>
          <span class="row-sub">${esc(placeSubtitle(p))}${time ? ` · ${time}` : ''}</span>
        </span>
        ${editMode ? '' : `<span class="row-wx">${wx}</span>`}
        ${active && !editMode ? `<span class="row-dot" aria-hidden="true"></span>` : ''}
      </button>
      ${editMode ? `<span class="row-move">
        <button type="button" class="icon-btn" data-action="up" data-i="${i}" aria-label="${esc(p.name)} nach oben" ${i === 0 ? 'disabled' : ''}>${uiIcon('arrow', 'ui-ic rot180')}</button>
        <button type="button" class="icon-btn" data-action="down" data-i="${i}" aria-label="${esc(p.name)} nach unten" ${i === favs.length - 1 ? 'disabled' : ''}>${uiIcon('arrow')}</button>
      </span>` : ''}
    </li>`;
  }).join('');
}

/**
 * Aktuelles Wetter eines Favoriten wie im Hero von „Heute“: beim gewählten Ort genau dessen Daten, sonst dieselbe
 * Rechnung (js/view-data.js) mit allem, was für den Ort schon gespeichert ist (Vorhersage höchstens TTL_MIN.favForecast
 * alt, beim gewählten Ort in jedem Alter). Ohne Vorhersage die Sammelabfrage für die Liste – beides mit der
 * gespeicherten Radar-Hochrechnung.
 */
const FAV_FC_MAX_AGE = TTL_MIN.favForecast * MIN_MS;
function favNow(p, cur, rain, active) {
  const maxAgeMs = active ? Infinity : FAV_FC_MAX_AGE;
  const fc = peekForecast(p, { maxAgeMs }); // ältere gar nicht erst lesen
  if (!fc || Date.now() - fc.fetchedAt > maxAgeMs) return cur && { ...cur, code: currentCode(cur, rain) };
  const d = (active && handlers.shownNow(p)) || favView(p, fc.data, rain);
  return { ...cur, temp: d.current.temp, isDay: d.current.isDay, code: d.current.code, tz: d.tz || cur?.tz };
}
function favView(p, data, rain) {
  const runs = peekRuns(p);
  return viewData(data, rain, runs && ensembleSpread(runs),
    { obs: peekStation(p.lat, p.lon), mos: peekMosmix(p.lat, p.lon), hires: peekHires(p) }).today.data;
}

const favIds = (favs) => favs.map(S.placeKey).join('|');
async function loadFavCurrent() {
  const favs = S.getFavorites();
  if (!favs.length || favLoadPending) return;
  favLoadPending = true;
  const ids = favIds(favs);
  try {
    // Messwert und Stationsvorhersage gehören zur Temperatur von „Heute“ (null außerhalb Deutschlands und bei Fehlern)
    const station = Promise.all(favs.flatMap((p) => [fetchStation(p.lat, p.lon), fetchMosmix(p.lat, p.lon)]));
    favCurrent = await getCurrentMany(favs);
    renderFavs();
    if ((await station).some(Boolean)) renderFavs();
  } catch {
    /* Favoritenliste funktioniert auch ohne Temperaturen */
  } finally {
    favLoadPending = false;
    // Liste hat sich während des Abrufs geändert (Favorit hinzugefügt): für die neue Liste nachladen
    if (favIds(S.getFavorites()) !== ids) loadFavCurrent();
  }
}

function renderUnits() {
  const s = S.getSettings();
  const labels = { temp: 'Temperatur', wind: 'Wind', pressure: 'Luftdruck', precip: 'Niederschlag' };
  $('#units', root).innerHTML = Object.entries(U.UNIT_OPTIONS).map(([key, opts]) => `
    <fieldset class="row row-static seg-row">
      <legend class="row-title">${labels[key]}</legend>
      <div class="seg">
        ${opts.map(([v, l]) => `<label class="seg-opt"><input type="radio" name="u-${key}" value="${v}" ${s[key] === v ? 'checked' : ''}><span data-label="${l}">${l}</span></label>`).join('')}
      </div>
    </fieldset>`).join('');
}

let pollenOpen = false;
function renderTheme() {
  const cur = S.getSettings().theme || 'auto';
  const sel = pollenSelection(S.getSettings().pollen);
  const full = sel.length >= POLLEN_MAX;
  $('#theme', root).innerHTML = `
    <fieldset class="row row-static seg-row">
      <legend class="row-title">Modus</legend>
      <div class="seg">
        ${THEME_OPTIONS.map(([v, l]) => `<label class="seg-opt"><input type="radio" name="theme" value="${v}" ${cur === v ? 'checked' : ''}><span data-label="${l}">${l}</span></label>`).join('')}
      </div>
    </fieldset>
    <div class="pl-set">
      <button type="button" class="row pl-toggle" data-action="pollen-toggle" aria-expanded="${pollenOpen}" aria-controls="pollen-list">
        <span class="row-title">Pollen</span>
        <span class="pl-sum">${sel.length ? esc(sel.map((p) => p.name).join(', ')) : 'Keine'}</span>
        ${uiIcon('chevron', 'ui-ic pl-chev')}
      </button>
      <fieldset class="pl-list" id="pollen-list" ${pollenOpen ? '' : 'hidden'}>
        <legend class="sr-only">Pollenarten für die Pollen-Kachel, höchstens ${POLLEN_MAX}</legend>
        ${POLLEN.map((p) => {
          const on = sel.includes(p);
          return `<label class="row pl-opt"><input type="checkbox" name="pollen" value="${p.id}" ${on ? 'checked' : ''} ${!on && full ? 'disabled' : ''}>
            <span class="row-title">${esc(p.name)}</span>${uiIcon('check', 'ui-ic pl-ck')}</label>`;
        }).join('')}
        <p class="pl-note">Bis zu ${POLLEN_MAX} Arten für die Pollen-Kachel</p>
      </fieldset>
    </div>`;
}

/** Methodik der Vorschau (aufklappbar unter „Info“): Zahlen aus der Konfiguration, damit der Text stimmt */
function methodText() {
  const runs = Object.values(ENSEMBLE_MODELS);
  const total = runs.reduce((n, r) => n + r, 0);
  const pct = (x) => `${Math.round(x * 100)}\u00a0%`;
  const [lo, hi] = ENSEMBLE.band;
  return `<details class="method"><summary>Methodik${uiIcon('chevron', 'ui-ic pl-chev')}</summary>
      <p><strong>Heute</strong></p>
      <ul>
        <li><em>Wetter und Stunden:</em> das fein aufgelöste Wettermodell, das Open-Meteo für den Ort wählt.</li>
        <li><em>Regen in X Minuten:</em> Radar-Hochrechnung im Umkreis von ${U.fmtNum(NOWCAST.point.radiusKm)}\u00a0km, ab ${RADAR_SURE_MIN} Minuten zusammen mit dem Wettermodell.</li>
        <li><em>Regen, an allen Tagen nach einer Regel:</em> Ab ${pct(ENSEMBLE.minShare)} Risiko zeigt die App Regensymbol und Menge, darunter keins von beidem. Das Risiko einer Stunde ist der Anteil der Rechnungen mit mind. ${U.precip(ENSEMBLE.hourMm)}, das von Tagesabschnitt und Tag (6 bis 24 Uhr) der Anteil mit mind. ${U.precip(ENSEMBLE.wetMm)}, nie kleiner als das der höchsten Stunde. Die Menge ist das Mittel aller Rechnungen. Ist nur der Zeitpunkt offen, regnet es in den wahrscheinlichsten Stunden. In den nächsten ${RADAR_SPAN_MIN} Minuten hat das Radar Vorrang.</li>
        ${HIRES.on ? `<li><em>Rechnungen für heute und morgen:</em> zu ${pct(1 - HIRES.weight)} die Läufe der Ensembles, zu ${pct(HIRES.weight)} fein aufgelöste Modelle (1–5\u00a0km; Europa, Nordamerika, Japan). Zeigen diese labile Luft oder Blitzgefahr, wird aus dem Regensymbol ein Gewitter; ab ${pct(HIRES.stormShare)} Regenrisiko heißt es „Gewitter möglich“.</li>` : ''}
        <li><em>Heute gilt ab jetzt:</em> Symbol, Text, Risiko und große Mengenangabe nennen nur, was noch kommt, ebenso der laufende Tagesabschnitt. Was schon fiel, steht als „Bisher“ darunter.</li>
        <li><em>Bewölkung</em> in fünf Stufen, überall gleich: unter ${CLOUD_CODE.mostlyClear}\u00a0% sonnig, darüber überwiegend sonnig, ab ${CLOUD_CODE.partly}\u00a0% wolkig, ab ${CLOUD_CODE.mostlyCloudy}\u00a0% stark bewölkt, ab ${CLOUD_CODE.overcast}\u00a0% bedeckt. Hohe Schleierwolken, durch die die Sonne scheint, zählen nur zu ${pct(HIGH_CLOUD_WEIGHT)}.</li>
        <li><em>Sonnenstunden</em> passen zur Bewölkung: Open-Meteo zählt sie nach der Strahlung und liegt oft zu hoch. Bei ${CLOUD_CODE.overcast}\u00a0% Wolken zählt höchstens eine halbe Stunde Sonne je Stunde, mit Regen höchstens ${RAIN_SUN_MIN} Minuten.</li>
        <li><em>Regen oder Schnee</em> folgt der angezeigten Temperatur, auch wenn Messung oder Stationsvorhersage sie verschieben. Unter ${U.fmtNum(RAIN_MIN_TEMP)}\u00a0°C zeigt die App keinen Regen (außer gefrierendem), ab ${SNOW_MAX_TEMP}\u00a0°C keinen Schnee. Sind mehr als ${KIND_SHARE.rain * 100} und weniger als ${pct(KIND_SHARE.snow)} der Menge Schnee, heißt es „Schneeregen“, am Tag „Regen und Schnee“.</li>
        <li><em>Wörter für Regen und Schnee</em> nach der Menge je Stunde: „Nieselregen“ bis ${U.precip(DRIZZLE_MAX)}, darüber „Leichter Regen“, „Regen“ ab ${U.precip(RAIN_RATE.moderate)}, „Starker Regen“ ab ${U.precip(RAIN_RATE.heavy)}, „Leichter Schneefall“ unter ${U.precip(SNOW_RATE.moderate)}, „Starker Schneefall“ ab ${U.precip(SNOW_RATE.heavy)} Schmelzwasser. Für Abschnitt und Tag entscheidet zwischen „Nieselregen“ und „Leichter Regen“ das Mittel der Regenstunden. Fallen von ${DRY_DAY_FROM} bis 24\u00a0Uhr mind. ${U.precip(LONG_RAIN.mm)} in mind. ${LONG_RAIN.hours} Stunden (heute zählen die vergangenen mit), heißt der Tag „Dauerregen“ bzw. „Anhaltender Schneefall“, ab ${U.precip(LONG_RAIN.darkMm)} mit dunkler Wolke.</li>
        <li><em>Schauer mit Sonne im Symbol</em> zeigen Tage und Tagesabschnitte ab einem Drittel der möglichen Sonnenstunden.</li>
        <li><em>Temperatur (nur Deutschland, mit DWD-Station in der Nähe und auf ähnlicher Höhe):</em> ${MOSMIX.on ? `die nächsten ${MOSMIX.fullH} Stunden zu ${pct(MOSMIX.weight)} aus ihrer Stationsvorhersage (MOSMIX), bis ${MOSMIX.endH} Stunden auslaufend; ` : ''}ihre aktuelle Messung gleicht die nächsten ${STATION.decayH} Stunden an.</li>
        <li><em>Vergangene Stunden von heute:</em> Sonne, Wolken und Regen gemessen an DWD-Stationen in der Nähe (nur Deutschland). <em>Luftqualität und Pollen:</em> Copernicus CAMS (Pollen nur Europa).</li>
      </ul>
      <p><strong>Vorschau:</strong> Heute und morgen wie „Heute“. Ab Tag ${MEDIAN_FROM_DAY + 1} aus Ensembles von ${runs.length} Wetterdiensten (ECMWF, DWD, NOAA, Kanada, UK Met Office), zusammen ${total} Läufe; jeder Dienst zählt gleich viel.${BLEND.on ? ` Die Temperatur geht in den ${BLEND.hours} Stunden davor gleitend dorthin über.` : ''}</p>
      <ul>
        <li><em>Temperatur:</em> gewichteter Median der Läufe; die Spanne umfasst die mittleren ${pct(hi - lo)}.</li>
        <li><em>Niederschlag:</em> dieselbe Regel wie heute und morgen, aus allen Läufen. Weil der Zeitpunkt so weit voraus offen ist, bekommen die Regenstunden zusammen das Mittel für den ganzen Tag. Ist keine einzelne Stunde für sich wahrscheinlich, steht „Uhrzeit noch offen“ dabei. Die Spanne nennt die Menge, falls es regnet.</li>
        <li><em>Einigkeit (●●● bis ●○○):</em> Temperatur bis ${SPREAD_LEVEL.sure}\u00a0°C Spanne einig, ab ${SPREAD_LEVEL.unsure}\u00a0°C uneinig; ein Regenrisiko zwischen ${SPREAD_LEVEL.rainSplit[0] * 100} und ${pct(SPREAD_LEVEL.rainSplit[1])} senkt das Urteil. An Regentagen zählt auch die Menge, wenn sie mind. ${U.precip(SPREAD_LEVEL.gapMm)} auseinanderliegt: ab dem ${SPREAD_LEVEL.factor[0]}-Fachen höchstens „weitgehend einig“, ab dem ${SPREAD_LEVEL.factor[1]}-Fachen eine Stufe schlechter.</li>
        <li><em>Böen</em> ab Tag ${GUST_ROUGH.fromDay + 1} nur gerundet („~70“): Nach sieben Tagen liegen sie im Mittel 16\u00a0km/h daneben.</li>
        <li><em>Ohne Ensemble:</em> dieselbe Rechnung aus ${SPREAD_MODELS.length} einzelnen Wettermodellen, Regen nur, wo mindestens ${SPREAD_RAIN_MODELS} so weit reichen.</li>
      </ul>
      <p><strong>Radar:</strong> letzte ${RADAR_SPAN_MIN} Minuten gemessen, nächste ${RADAR_SPAN_MIN} Minuten hochgerechnet (ab ${RADAR_SURE_MIN} Minuten „unsicher“). „Morgen“ zeigt ein einzelnes Wettermodell; die Stundenleiste mischt viele und kann abweichen.</p>
      <ul>
        <li><em>Deutschland und Umgebung:</em> Radar und Hochrechnung des DWD (über Bright Sky), alle ${DWD_RADAR.stepS / 60} Minuten, 1\u00a0km genau.</li>
        <li><em>Übrige Welt:</em> RainViewer, alle ${RV_STEP_S / 60} Minuten; die App schiebt das neueste Bild in Zugrichtung weiter.</li>
        <li><em>Am Rand des DWD-Gebiets</em> gehen beide über ${DWD_RADAR.bandKm}\u00a0km ineinander über. Regen oder Schnee erkennt überall RainViewer.</li>
        <li><em>Ist der DWD-Radar nicht erreichbar,</em> zeigt die Karte RainViewer und daneben „DWD-Radar nicht erreichbar“.</li>
        <li><em>Farben:</em> Hell-, Mittel-, Dunkelblau = leichter Regen, Regen, starker Regen; Violett = Schnee; Gelb = Gewitterkern. Blasses Blau-Lila = Niesel, blasses Rosa-Lila = Griesel: unter etwa ${U.fmtNum(Math.round(dbzToRate(WET_DBZ) * 10) / 10)}\u00a0mm/h, zählt nicht als Regen.</li>
        <li><em>Wolken:</em> Meteosat-Bild des DWD (alle 3 Stunden, Europa), mit dem Höhenwind an ${SAT_CLOUDS.windGrid ** 2} Punkten weitergeschoben. Nachts zählt das Wettermodell mit (zu ${pct(SAT_CLOUDS.modelShare)}, der stärkere Wert gilt); ab +${SAT_CLOUDS.blendFromMin} Minuten geht das Bild bis +${SAT_CLOUDS.blendToMin} Minuten ganz ins Wettermodell über. Bei „Morgen“, außerhalb Europas oder ohne Bild nur das Wettermodell.</li>
      </ul>
      <p><strong>Klima:</strong> Mittel ${NORMAL_FROM}–${NORMAL_TO} und letztes volles Jahr aus der ERA5-Reanalyse (Copernicus C3S/ECMWF), Meerestemperatur aus Open-Meteo Marine (ab ${SEA_FROM}).</p>
      <p><strong>Warnungen:</strong> amtlich vom DWD (nur Deutschland), dazu aus der Vorhersage berechnete, als nicht amtlich markierte Hinweise.</p>
    </details>`;
}

function privacyText(a) {
  const repo = 'https://github.com/jakobgemassmer/rainbow-radar';
  const pol = (href) => ` · ${a(href, 'Datenschutz')}`;
  return `<details class="method"><summary>Datenschutz${uiIcon('chevron', 'ui-ic pl-chev')}</summary>
      <p>Keine Tracker, keine Cookies, kein Konto, kein eigener Server: Rainbow Radar erhält keine Daten von dir.</p>
      <p><strong>Auf deinem Gerät:</strong> Favoriten, Einstellungen und zwischengespeicherte Wetterdaten im Browser, bis du sie löschst; technisch erforderlich (§\u00a025 Abs.\u00a02 TDDDG).</p>
      <div class="wipe">
        <button type="button" class="btn btn-danger wipe-ask" data-action="wipe-ask">Daten auf diesem Gerät löschen</button>
        <div class="wipe-confirm" hidden>
          <p>Favoriten, Einstellungen und gespeicherte Wetterdaten werden gelöscht. Die App startet danach neu.</p>
          <div class="wipe-btns">
            <button type="button" class="btn wipe-cancel" data-action="wipe-cancel">Abbrechen</button>
            <button type="button" class="btn btn-danger" data-action="wipe">Löschen</button>
          </div>
        </div>
      </div>
      <p><strong>Was die App sendet:</strong> Dein Gerät ruft diese Dienste direkt ab. Sie sehen deine IP-Adresse und die Koordinaten des Ortes (auf etwa 10\u00a0m gerundet) bzw. den Kartenausschnitt und sind für ihre Verarbeitung selbst verantwortlich.</p>
      <ul>
        <li><em>Open-Meteo</em> (OpenMeteo GmbH, Schweiz): Wetter, Ensemble, Luftqualität, Klima, Ortssuche${pol('https://open-meteo.com/en/terms')}</li>
        <li><em>RainViewer</em> (MeteoLab Inc., USA): Radarbilder um den Ort und für den Kartenausschnitt${pol('https://www.rainviewer.com/privacy.html')}</li>
        <li><em>OpenStreetMap</em> (OpenStreetMap Foundation, Großbritannien): Kartenkacheln, Ortsname beim aktuellen Standort${pol('https://osmfoundation.org/wiki/Privacy_Policy')}</li>
        <li><em>Deutscher Wetterdienst</em> (Deutschland): Warnungen (nur Deutschland), Satellitenbilder für den Kartenausschnitt${pol('https://www.dwd.de/DE/service/datenschutz/datenschutz_node.html')}</li>
        <li><em>Bright Sky</em> (Open-Source-Projekt, Server in Deutschland): Messwerte${MOSMIX.on ? ' und Stationsvorhersage' : ''} des DWD (nur Deutschland), DWD-Radar um den Ort und für den Kartenausschnitt. Ohne eigene Datenschutzerklärung, ${a('https://github.com/jdemaeyer/brightsky-infrastructure', 'Serveraufbau öffentlich')}.</li>
        <li><em>GitHub Pages</em> (GitHub Inc., USA): Auslieferung der App${pol('https://docs.github.com/de/site-policy/privacy-policies/github-general-privacy-statement')}</li>
      </ul>
      <p><strong>Suche und Standort:</strong> Der Suchbegriff geht nur an Open-Meteo. Den Standort fragt die App nur ab, wenn du „Aktueller Standort“ antippst und es erlaubst.</p>
      <p><strong>Speicherdauer:</strong> auf dem Gerät bis zum Löschen. Open-Meteo löscht Server-Protokolle nach 90 Tagen, sonst gilt die Erklärung des Dienstes.</p>
      <p><strong>Rechtsgrundlage:</strong> Art.\u00a06 Abs.\u00a01 lit.\u00a0f DSGVO (berechtigtes Interesse, die gewünschten Wetterdaten anzuzeigen). Für die Schweiz und Großbritannien gilt ein Angemessenheitsbeschluss der EU; bei Diensten in den USA ist ein Zugriff von US-Behörden nicht auszuschließen.</p>
      <p><strong>Deine Rechte:</strong> Auskunft (Art.\u00a015), Berichtigung (Art.\u00a016), Löschung (Art.\u00a017), Einschränkung (Art.\u00a018) und Beschwerde bei einer Datenschutz-Aufsichtsbehörde (Art.\u00a077 DSGVO). Gerätedaten löschst du mit dem Knopf oben, Protokolle beim jeweiligen Dienst.</p>
      <p class="callout"><strong>Widerspruchsrecht (Art.\u00a021 DSGVO):</strong> Soweit die Verarbeitung auf berechtigtem Interesse beruht, kannst du ihr aus Gründen, die sich aus deiner besonderen Situation ergeben, jederzeit widersprechen. Eine formlose Nachricht genügt.</p>
      <p><strong>Verantwortlich:</strong> Jakob Gemassmer. Kontakt über GitHub: öffentlich als ${a(`${repo}/issues`, 'Issue')} oder ${a(`${repo}/security/advisories/new`, 'vertraulich')}.</p>
    </details>`;
}

function renderInfo() {
  const a = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
  $('#info', root).innerHTML = `
    <div class="row row-static info-text">
      <p><strong>Daten:</strong> ${a('https://open-meteo.com/', 'Open-Meteo.com')} (${a('https://creativecommons.org/licenses/by/4.0/deed.de', 'CC BY 4.0')}, von der App aufbereitet) mit Modelldaten u.\u00a0a. von ${MODEL_PROVIDERS.join(', ')} · Ortssuche: ${a('https://www.geonames.org/', 'GeoNames')} (${a('https://creativecommons.org/licenses/by/4.0/deed.de', 'CC BY 4.0')}) · Luftqualität und Pollen: ${a('https://atmosphere.copernicus.eu/', 'Copernicus CAMS')} (Pollenstufen nach ${a('https://www.meteoschweiz.admin.ch/', 'MeteoSchweiz')}) · Klima: ERA5-Reanalyse von ${a('https://climate.copernicus.eu/', 'Copernicus C3S')}/ECMWF, Meerestemperatur aus Open-Meteo Marine · ${MOSMIX.on ? 'Warnungen, Messwerte und Stationsvorhersage' : 'Warnungen und Messwerte'}: ${a('https://www.dwd.de/', 'Deutscher Wetterdienst')} (Messwerte${MOSMIX.on ? ' und Stationsvorhersage' : ''} über ${a('https://brightsky.dev/', 'Bright Sky')}) · Radar: Datenbasis: Deutscher Wetterdienst, Rasterdaten bildlich wiedergegeben (über ${a('https://brightsky.dev/', 'Bright Sky')}), und ${a('https://www.rainviewer.com/', 'RainViewer')} · Wolken: Satellitenbild ${a('https://www.dwd.de/', 'Deutscher Wetterdienst')}, EUMETSAT · Karte und Ortsname beim Standort: © ${a('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}-Mitwirkende (Nominatim), ${a('https://leafletjs.com/', 'Leaflet')}</p>
      <p>Enthält veränderte Informationen der Copernicus-Dienste (CAMS, C3S, Marine) ${new Date().getFullYear()}. Weder die Europäische Kommission noch das ECMWF haften für die Nutzung dieser Informationen. Daten des Deutschen Wetterdienstes nach der GeoNutzV (Quelle: Deutscher Wetterdienst).</p>
      ${methodText()}
      ${privacyText(a)}
      <p>Alle Angaben ohne Gewähr. Berechnete Hinweise ersetzen keine amtlichen Warnungen.</p>
      <p><strong>Rainbow Radar</strong> · Version ${APP_VERSION} · © Jakob Gemassmer · Open Source (<a href="https://www.gnu.org/licenses/agpl-3.0.de.html" target="_blank" rel="noopener">GNU AGPL v3</a>) · <a href="https://github.com/jakobgemassmer/rainbow-radar" target="_blank" rel="noopener">GitHub</a></p>
    </div>`;
}

function onClick(e) {
  const btn = e.target.closest('[data-action]');
  if (!btn || !root.contains(btn)) return;
  const i = +btn.dataset.i;
  const favs = S.getFavorites();
  switch (btn.dataset.action) {
    case 'pick': choose(lastResults[i]); break;
    case 'fav-result': {
      const p = lastResults[i];
      S.isFavorite(p) ? S.removeFavorite(p) : S.addFavorite(p);
      showResults(lastResults);
      $(`[data-action="fav-result"][data-i="${i}"]`, root)?.focus();
      break;
    }
    case 'pick-fav': if (!editMode) handlers.onSelect(favs[i]); break;
    case 'remove': S.removeFavorite(favs[i]); if (!S.getFavorites().length) setEdit(false); break;
    case 'up': if (i > 0) { S.moveFavorite(i, i - 1); $(`[data-action="up"][data-i="${i - 1}"]`, root)?.focus(); } break;
    case 'down': if (i < favs.length - 1) { S.moveFavorite(i, i + 1); $(`[data-action="down"][data-i="${i + 1}"]`, root)?.focus(); } break;
    case 'edit': setEdit(!editMode); break;
    case 'gps': handlers.onGps(); break;
    case 'wipe-ask': case 'wipe-cancel': {
      const ask = btn.dataset.action === 'wipe-ask', box = btn.closest('.wipe');
      $('.wipe-ask', box).hidden = ask;
      $('.wipe-confirm', box).hidden = !ask;
      $(ask ? '.wipe-cancel' : '.wipe-ask', box).focus();
      break;
    }
    case 'wipe':
      btn.disabled = true;
      S.wipeDevice().finally(() => location.reload());
      break;
    case 'clear-search': clearSearch(); $('#q', root).focus(); break;
    case 'pollen-toggle':
      pollenOpen = !pollenOpen;
      btn.setAttribute('aria-expanded', String(pollenOpen));
      $('#pollen-list', root).hidden = !pollenOpen;
      break;
  }
}

function setEdit(on) {
  editMode = on;
  const b = $('#edit-btn', root);
  b.textContent = on ? 'Fertig' : 'Bearbeiten';
  b.setAttribute('aria-pressed', String(on));
  b.classList.toggle('bold', on);
  renderFavs();
}

function onChange(e) {
  const t = e.target;
  if (t.name?.startsWith('u-')) S.setSetting(t.name.slice(2), t.value);
  else if (t.name === 'theme') S.setSetting('theme', t.value);
  else if (t.name === 'pollen') S.setSetting('pollen', [...root.querySelectorAll('input[name="pollen"]:checked')].map((x) => x.value));
}
