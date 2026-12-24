// Ansicht „Orte“: Gerüst mit Suche (js/ui-search.js), Standort, Favoriten (js/ui-favs.js), Einheiten und Einstellungen
// (js/ui-settings.js) und Info (js/ui-info.js).
import { canInstall } from './install.js';
import { uiIcon } from './icons.js';
import * as S from './state.js';
import { esc, $ } from './util.js';
import { keepFocus } from './morph.js';
import { initSearch, clearSearch, pickResult, toggleResultFav } from './ui-search.js';
import { initFavs, openFavs, renderFavs, loadFavCurrent, favAction, pickableFav } from './ui-favs.js';
import { unitsHtml, settingsHtml, togglePollen, saveSetting } from './ui-settings.js';
import { infoHtml } from './ui-info.js';
import { SEARCH_MS } from './config/display.js';

let root;
let handlers;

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
      <div class="pl-places">
      <div class="group" id="gps-group"></div>
      <p class="group-hint" id="gps-msg" role="alert" hidden></p>
      <h2 class="group-title">Favoriten</h2>
      <ul class="group" id="fav-list"></ul>
      </div>
      <div class="pl-set-a">
      <h2 class="group-title">Einheiten</h2>
      <div class="group" id="units"></div>
      <h2 class="group-title">Einstellungen</h2>
      <div class="group" id="theme"></div>
      <div id="install-group"></div>
      </div>
      <div class="pl-set-b">
      <h2 class="group-title">Info</h2>
      <div class="group info" id="info"></div>
      </div>
    </div>`;

  initSearch(root, handlers.onSelect);
  initFavs(root, handlers.shownNow);
  root.addEventListener('click', onClick);
  root.addEventListener('change', (e) => saveSetting(e.target, root));
  renderSettings();
  $('#info', root).innerHTML = infoHtml();
  S.on('favorites', () => { renderFavs(); loadFavCurrent(); });
  S.on('selection', renderFavs);
  S.on('settings', () => keepFocus(root, () => { renderSettings(); renderFavs(); }));
  renderGps();
  renderFavs();
}

function renderSettings() {
  $('#units', root).innerHTML = unitsHtml();
  $('#theme', root).innerHTML = settingsHtml();
}

/** Favoritenliste neu zeichnen, der Tastaturfokus bleibt */
export const refreshFavs = () => keepFocus(root, renderFavs);

/** part (breites Fenster): 'orte' oder 'einstellungen' – im schmalen steht alles untereinander */
export function onShowPlaces({ focusSearch = false, part = 'orte', edit = false } = {}) {
  root.dataset.part = part;
  $('#places-title', root).textContent = part === 'orte' ? 'Orte' : 'Einstellungen';
  renderGps();
  openFavs();
  loadFavCurrent();
  if (edit && $('#edit-btn', root).getAttribute('aria-pressed') === 'false') favAction('edit');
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

const DO = {
  pick: (i) => pickResult(i),
  'fav-result': (i) => toggleResultFav(i),
  'pick-fav': (i) => { const p = pickableFav(i); if (p) handlers.onSelect(p); },
  gps: () => handlers.onGps(),
  'clear-search': () => { clearSearch(); $('#q', root).focus(); },
  'pollen-toggle': (i, btn) => togglePollen(root, btn),
  'wipe-ask': (i, btn) => askWipe(btn, true),
  'wipe-cancel': (i, btn) => askWipe(btn, false),
  wipe: (i, btn) => { btn.disabled = true; S.wipeDevice().finally(() => location.reload()); },
};
for (const action of ['remove', 'up', 'down', 'edit']) DO[action] = (i) => favAction(action, i);

function onClick(e) {
  const btn = e.target.closest('[data-action]');
  if (btn && root.contains(btn) && Object.hasOwn(DO, btn.dataset.action)) DO[btn.dataset.action](+btn.dataset.i, btn);
}

/** „Daten löschen“: Rückfrage zeigen (ask) oder schließen */
function askWipe(btn, ask) {
  const box = btn.closest('.wipe');
  $('.wipe-ask', box).hidden = ask;
  $('.wipe-confirm', box).hidden = !ask;
  $(ask ? '.wipe-cancel' : '.wipe-ask', box).focus();
}
