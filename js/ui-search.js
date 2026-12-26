// Ortssuche in der Ansicht Orte: Eingabe, Trefferliste, Tastatur.
import { uiIcon } from './icons.js';
import * as S from './state.js';
import { searchPlaces, errorText } from './api.js';
import { esc, debounce, placeSubtitle, $ } from './util.js';
import { SEARCH_MS, SEARCH_MIN_CHARS } from './config/display.js';

let root, onPick;
let searchCtrl = null;
let lastResults = [];
/** Eingabe (getrimmt), zu der lastResults gehört; laufende Suche: { text, done } */
let lastQuery = '';
let pending = null;
let runSearch = null; // entprellte Suche beim Tippen

/** el: Ansicht mit #q, #search-form, #search-results, #places-main; pick(place): Ort gewählt */
export function initSearch(el, pick) {
  root = el;
  onPick = pick;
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
    if (q.value.trim() === text && lastQuery === text && lastResults[0]) pickResult(0);
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') clearSearch();
    if (e.key === 'ArrowDown') {
      const first = $('#search-results .row-main', root);
      if (first) { e.preventDefault(); first.focus(); }
    }
  });
}

/** Suche nach raw starten; Promise, wenn sie fertig ist */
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
        <span class="row-text"><span class="row-title">${esc(p.name)}</span>${p.area ? `<span class="row-sub row-area">${esc(p.area)}</span>` : ''}<span class="row-sub">${esc(placeSubtitle(p))}</span></span>
      </button>
      <button type="button" class="icon-btn row-acc" data-action="fav-result" data-i="${i}" aria-pressed="${fav}"
        aria-label="${esc([p.name, p.area].filter(Boolean).join(', '))} ${fav ? 'aus Favoriten entfernen' : 'zu Favoriten hinzufügen'}">${uiIcon(fav ? 'star-fill' : 'star')}</button>
    </li>`;
  }).join('')}</ul>`;
}

export function clearSearch() {
  const q = $('#q', root);
  q.value = '';
  $('.search-clear', root).hidden = true;
  runSearch?.cancel();
  searchCtrl?.abort();
  showResults(null);
}

/** Treffer i wählen */
export function pickResult(i) {
  const p = lastResults[i];
  clearSearch();
  onPick(p);
}

/** Stern am Treffer i */
export function toggleResultFav(i) {
  const p = lastResults[i];
  if (S.isFavorite(p)) S.removeFavorite(p); else S.addFavorite(p);
  showResults(lastResults);
  $(`[data-action="fav-result"][data-i="${i}"]`, root)?.focus();
}
