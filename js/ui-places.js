// Ansicht „Orte“: Gerüst mit Suche (js/ui-search.js), Standort und Favoriten (js/ui-favs.js), oben rechts der Weg zu den
// Einstellungen (js/ui-settings.js).
import { uiIcon } from './icons.js';
import * as S from './state.js';
import { esc, $ } from './util.js';
import { keepFocus } from './morph.js';
import { initSearch, clearSearch, pickResult, toggleResultFav } from './ui-search.js';
import { initFavs, openFavs, renderFavs, loadFavCurrent, favAction, pickableFav } from './ui-favs.js';
import { openSettings } from './ui-settings.js';
import { SEARCH_MS } from './config/display.js';

let root;
let handlers;

export function initPlaces(el, h) {
  root = el;
  handlers = h; // { onSelect(place), onGps(), gpsState(), shownNow(place) }
  root.innerHTML = `
    <header class="large-title">
      <h1 id="places-title">Orte</h1>
      <button type="button" class="icon-btn" id="settings-btn" data-action="settings" aria-label="Einstellungen" aria-haspopup="dialog">${uiIcon('sliders')}</button>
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
      <div class="group-head"><h2 class="group-title">Favoriten</h2>
        <button type="button" class="text-btn" id="edit-btn" data-action="edit" aria-pressed="false">Bearbeiten</button></div>
      <ul class="group" id="fav-list"></ul>
    </div>`;

  initSearch(root, handlers.onSelect);
  initFavs(root, handlers.shownNow);
  root.addEventListener('click', onClick);
  S.on('favorites', () => { renderFavs(); loadFavCurrent(); });
  S.on('selection', renderFavs);
  S.on('settings', refreshFavs);
  renderGps();
  renderFavs();
}

/** Favoritenliste neu zeichnen, der Tastaturfokus bleibt */
export const refreshFavs = () => keepFocus(root, renderFavs);

export function onShowPlaces({ focusSearch = false, edit = false } = {}) {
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

const DO = {
  pick: (i) => pickResult(i),
  'fav-result': (i) => toggleResultFav(i),
  'pick-fav': (i) => { const p = pickableFav(i); if (p) handlers.onSelect(p); },
  gps: () => handlers.onGps(),
  'clear-search': () => { clearSearch(); $('#q', root).focus(); },
  settings: () => openSettings(),
};
for (const action of ['remove', 'up', 'down', 'edit']) DO[action] = (i) => favAction(action, i);

function onClick(e) {
  const btn = e.target.closest('[data-action]');
  if (btn && root.contains(btn) && Object.hasOwn(DO, btn.dataset.action)) DO[btn.dataset.action](+btn.dataset.i, btn);
}
