// Ansicht "Orte": Suche, aktueller Standort, Favoriten, Einheiten, Info.
import { canInstall } from './install.js';
import { uiIcon, wxIcon } from './icons.js';
import { wxIconKey, wxText } from './weathercodes.js';
import * as S from './state.js';
import * as U from './units.js';
import { THEME_OPTIONS } from './theme.js';
import { POLLEN, pollenSelection } from './air.js';
import { searchPlaces, getCurrentMany, peekForecast, errorText } from './api.js';
import { heroCode, currentCode, validRain } from './rain-soon.js';
import { esc, debounce, placeSubtitle, $ } from './util.js';
import { keepFocus } from './morph.js';
import { fmtTime, MIN_MS } from './time.js';
import { RADAR_SPAN_MIN, RADAR_SURE_MIN, ENSEMBLE, MEDIAN_FROM_DAY, STATION, HIRES, BLEND, MOSMIX, WET_DBZ } from './config/thresholds.js';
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
  handlers = h; // { onSelect(place), onGps(), gpsState() }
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

function renderFavs() {
  const list = $('#fav-list', root);
  if (!list) return;
  const favs = S.getFavorites();
  const sel = S.getSelection();
  $('#edit-btn', root).hidden = favs.length === 0;
  if (!favs.length) {
    editMode = false;
    list.innerHTML = `<li class="row row-static"><span class="row-text"><span class="row-sub">Noch keine Favoriten. Suche einen Ort und tippe auf den Stern.</span></span></li>`;
    return;
  }
  const rain = S.storage.read('rain', {}); // gespeicherte Hochrechnungen: einmal je Zeichnen lesen
  list.innerHTML = favs.map((p, i) => {
    const k = S.placeKey(p);
    const cur = favNow(p, favCurrent[k], validRain(rain[k]) ? rain[k] : null);
    const active = sel?.type === 'place' && S.placeKey(sel.place) === k;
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
 * Aktuelles Wetter eines Favoriten wie im Hero von „Heute“: aus der dort geladenen Vorhersage (höchstens
 * TTL_MIN.favForecast alt), sonst aus der Sammelabfrage für die Liste – beides mit der gespeicherten
 * Radar-Hochrechnung, damit alle Favoriten nach derselben Regel zeigen.
 */
const FAV_FC_MAX_AGE = TTL_MIN.favForecast * MIN_MS;
function favNow(p, cur, rain) {
  const fc = peekForecast(p, { maxAgeMs: FAV_FC_MAX_AGE }); // ältere gar nicht erst lesen
  if (!fc || Date.now() - fc.fetchedAt > FAV_FC_MAX_AGE) return cur && { ...cur, code: currentCode(cur, rain) };
  const c = fc.data.current;
  return { ...cur, temp: c.temp, isDay: c.isDay, code: heroCode(fc.data, rain), tz: fc.data.tz || cur?.tz };
}

const favIds = (favs) => favs.map(S.placeKey).join('|');
async function loadFavCurrent() {
  const favs = S.getFavorites();
  if (!favs.length || favLoadPending) return;
  favLoadPending = true;
  const ids = favIds(favs);
  try {
    favCurrent = await getCurrentMany(favs);
    renderFavs();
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
      <p><strong>Heute:</strong> Aktuelles Wetter und Stundenverlauf kommen aus dem fein aufgelösten Wettermodell, das Open-Meteo für den Ort wählt. „Regen in X Minuten“ beruht auf der Radar-Hochrechnung im Umkreis von ${U.fmtNum(NOWCAST.point.radiusKm)}\u00a0km. Ab ${RADAR_SURE_MIN} Minuten zählt auch das Wettermodell mit. ${HIRES.on ? `Das Regenrisiko für heute und morgen ist zu ${pct(1 - HIRES.weight)} der Anteil der Ensemble-Läufe mit Regen und zu ${pct(HIRES.weight)} der Anteil fein aufgelöster Modelle (1–5\u00a0km, Europa, Nordamerika, Japan). Zeigen diese labile Luft oder Blitzgefahr, erscheint das Gewittersymbol. ` : ''}${MOSMIX.on ? `Die Temperatur der nächsten ${MOSMIX.fullH} Stunden ist zu ${pct(MOSMIX.weight)} die Stationsvorhersage des DWD (MOSMIX, nur Deutschland), die typische Fehler der Modelle mit Messungen vieler Jahre ausgleicht; danach läuft ihr Anteil bis ${MOSMIX.endH} Stunden aus. ` : ''}Liegt eine DWD-Station nah und auf ähnlicher Höhe, gleicht die App die nächsten ${STATION.decayH} Stunden an deren aktuelle Temperatur an. Sonnenschein der vergangenen Stunden ist an DWD-Stationen gemessen (beides nur Deutschland). Luftqualität und Pollen stammen aus dem Copernicus-Dienst CAMS (Pollen nur Europa).</p>
      <p><strong>Vorschau:</strong> Heute und morgen wie in der Ansicht „Heute“. Ab Tag ${MEDIAN_FROM_DAY + 1} kommt die Vorschau aus Ensembles: ${runs.length} Wetterdienste (ECMWF, DWD, NOAA, Kanada, UK Met Office) rechnen ihre Vorhersage je ${Math.min(...runs)}- bis ${Math.max(...runs)}-mal mit leicht veränderten Startwerten, zusammen ${total} Läufe. Jeder Dienst zählt gleich viel.${BLEND.on ? ` Die Temperatur geht in den ${BLEND.hours} Stunden davor gleitend vom Wettermodell zum Median über.` : ''}</p>
      <ul>
        <li><em>Temperatur:</em> Gewichteter Median der Läufe. Die Spanne umfasst die mittleren ${pct(hi - lo)}.</li>
        <li><em>Niederschlag:</em> Das Risiko ist der Anteil der Läufe mit mind. ${U.precip(ENSEMBLE.wetMm)}. Symbol und Tropfen erscheinen erst ab ${pct(ENSEMBLE.minShare)}. Die Menge ist der Median der Läufe mit Niederschlag.</li>
        <li><em>Einigkeit (●●● bis ●○○):</em> hängt von der Temperaturspanne ab und davon, ob die Läufe beim Niederschlag gespalten sind.</li>
        <li><em>Ohne Ensemble</em> (Dienst nicht erreichbar): Temperatur als Median aus ${SPREAD_MODELS.length} einzelnen Wettermodellen.</li>
      </ul>
      <p><strong>Radar:</strong> Gezeigt werden die letzten ${RADAR_SPAN_MIN} Minuten gemessene Radarbilder und eine Hochrechnung für die nächsten ${RADAR_SPAN_MIN} Minuten. Ab ${RADAR_SURE_MIN} Minuten heißt sie „Prognose · unsicher“. „Morgen“ zeigt das Wettermodell.</p>
      <ul>
        <li><em>Deutschland und Umgebung:</em> Radarbilder und Hochrechnung kommen vom Deutschen Wetterdienst (über Bright Sky), alle ${DWD_RADAR.stepS / 60} Minuten und auf 1\u00a0km genau. „Regen in X Minuten“ nutzt sie immer, die Karte beim Hineinzoomen.</li>
        <li><em>Übrige Welt:</em> Radarbilder von RainViewer, alle ${RV_STEP_S / 60} Minuten. Für die Hochrechnung schätzt die App die Zugrichtung aus den älteren Bildern und schiebt das neueste Bild weiter. Weit herausgezoomt zeigt die Karte erst gröbere Bilder, bis die feinen geladen sind.</li>
        <li><em>Am Rand des DWD-Gebiets</em> gehen beide über ${DWD_RADAR.bandKm}\u00a0km ineinander über. Ob es regnet oder schneit, zeigt überall RainViewer.</li>
        <li><em>Farben:</em> Hell-, Mittel- und Dunkelblau stehen für leichten Regen, Regen und starken Regen, wie in „Regen in X Minuten“; Schnee ist violett, Gewitterkerne gelb. Weniger als etwa ${U.fmtNum(Math.round(dbzToRate(WET_DBZ) * 10) / 10)}\u00a0mm/h zeigt die Karte nur als blassen Schleier, das zählt nicht als Regen.</li>
        <li><em>Wolken:</em> Satellitenbild (Meteosat) vom Deutschen Wetterdienst, alle 3 Stunden, für Europa und Umgebung. Bis zur gezeigten Zeit zieht es mit dem Höhenwind weiter. Nachts sieht der Satellit tiefe Wolken kaum, dann zählt auch die Bedeckung aus dem Wettermodell (zu ${pct(SAT_CLOUDS.modelShare)}, der stärkere Wert gilt). Bei „Morgen“, außerhalb Europas und wenn das Bild fehlt, kommen die Wolken nur aus dem Wettermodell.</li>
      </ul>
      <p><strong>Klima:</strong> Die Mittelwerte ${NORMAL_FROM}–${NORMAL_TO} und das letzte volle Jahr stammen aus der ERA5-Reanalyse von Copernicus C3S/ECMWF. Die Meerestemperatur stammt aus Open-Meteo Marine (erst ab ${SEA_FROM}).</p>
      <p><strong>Warnungen:</strong> Amtlich vom DWD (nur Deutschland). Dazu kommen aus der Vorhersage berechnete Hinweise, die als nicht amtlich markiert sind.</p>
    </details>`;
}

function privacyText(a) {
  const repo = 'https://github.com/jakobgemassmer/rainbow-radar';
  const pol = (href) => ` · ${a(href, 'Datenschutz')}`;
  return `<details class="method"><summary>Datenschutz${uiIcon('chevron', 'ui-ic pl-chev')}</summary>
      <p>Keine Tracker, keine Cookies, kein Konto. Rainbow Radar betreibt keinen eigenen Server und erhält keine Daten von dir.</p>
      <p><strong>Auf deinem Gerät:</strong> Favoriten, Einstellungen und zwischengespeicherte Wetterdaten liegen im Speicher deines Browsers, bis du sie löschst. Das ist für die Funktionen der App technisch erforderlich (§\u00a025 Abs.\u00a02 TDDDG).</p>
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
      <p><strong>Was die App sendet:</strong> Dein Gerät ruft die folgenden Dienste direkt ab. Sie sehen dabei deine IP-Adresse und die Koordinaten des gewählten Ortes (auf etwa 10\u00a0m gerundet) oder den Kartenausschnitt. Jeder Dienst ist für seine Verarbeitung selbst verantwortlich.</p>
      <ul>
        <li><em>Open-Meteo</em> (OpenMeteo GmbH, Schweiz): Wetter, Ensemble, Luftqualität, Klima, Ortssuche${pol('https://open-meteo.com/en/terms')}</li>
        <li><em>RainViewer</em> (MeteoLab Inc., USA): Radarbilder rund um den gewählten Ort („Regen in X Minuten“ und Radar) und des Kartenausschnitts${pol('https://www.rainviewer.com/privacy.html')}</li>
        <li><em>OpenStreetMap</em> (OpenStreetMap Foundation, Großbritannien): Kartenkacheln und der Ortsname beim aktuellen Standort${pol('https://osmfoundation.org/wiki/Privacy_Policy')}</li>
        <li><em>Deutscher Wetterdienst</em> (Deutschland): amtliche Warnungen, nur für Orte in Deutschland, und Satellitenbilder für die Wolken auf der Radarkarte (Kartenausschnitt)${pol('https://www.dwd.de/DE/service/datenschutz/datenschutz_node.html')}</li>
        <li><em>Bright Sky</em> (Open-Source-Projekt, Server in Deutschland): Messwerte des DWD (Sonnenschein, Temperatur)${MOSMIX.on ? ' und seine Stationsvorhersage' : ''}, nur für Orte in Deutschland, und Radarbilder des DWD für ein Gebiet um den gewählten Ort und den Kartenausschnitt, in Deutschland und Umgebung. Eine eigene Datenschutzerklärung hat das Projekt nicht, der Aufbau des Servers ist ${a('https://github.com/jdemaeyer/brightsky-infrastructure', 'öffentlich')}.</li>
        <li><em>GitHub Pages</em> (GitHub Inc., USA): liefert die App aus${pol('https://docs.github.com/de/site-policy/privacy-policies/github-general-privacy-statement')}</li>
      </ul>
      <p><strong>Ortssuche und Standort:</strong> Der Suchbegriff geht nur an die Ortssuche von Open-Meteo. In der App bleiben nur Orte, die du wählst. Den Standort fragt die App nur ab, wenn du „Aktueller Standort“ antippst und es im Browser erlaubst.</p>
      <p><strong>Speicherdauer:</strong> auf dem Gerät, bis du die Daten löschst. Open-Meteo löscht Server-Protokolle (mit Koordinaten) nach 90 Tagen, bei den anderen Diensten gilt deren Datenschutzerklärung.</p>
      <p><strong>Rechtsgrundlage:</strong> Art.\u00a06 Abs.\u00a01 lit.\u00a0f DSGVO – berechtigtes Interesse, die gewünschten Wetterdaten anzuzeigen. Für die Schweiz und Großbritannien gilt ein Angemessenheitsbeschluss der EU. Bei Diensten in den USA ist ein Zugriff von US-Behörden nicht auszuschließen.</p>
      <p><strong>Deine Rechte:</strong> Auskunft (Art.\u00a015), Berichtigung (Art.\u00a016), Löschung (Art.\u00a017), Einschränkung (Art.\u00a018) und Beschwerde bei einer Datenschutz-Aufsichtsbehörde (Art.\u00a077 DSGVO). Daten auf dem Gerät löschst du mit dem Knopf oben, Protokolle der Dienste auf Anfrage beim jeweiligen Dienst.</p>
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
