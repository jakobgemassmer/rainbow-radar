// Favoritenliste in der Ansicht Orte: aktuelles Wetter je Ort, Bearbeiten (entfernen, verschieben).
import { uiIcon, wxIcon } from './icons.js';
import { wxIconKey, wxText, skyClass } from './weathercodes.js';
import { heroFx } from './fx.js';
import { morph } from './morph.js';
import { splashOn, afterSplash, wasShown, markShown } from './stage.js';
import { cssMs } from './css-vars.js';
import { frozen } from './config/freeze.js';
import * as S from './state.js';
import * as U from './units.js';
import { getCurrentMany, peekForecast, peekRuns } from './api.js';
import { currentCode, validRain } from './rain-soon.js';
import { esc, placeSubtitle, $ } from './util.js';
import { viewData } from './view-data.js';
import { peekStation, fetchStation } from './station.js';
import { peekMosmix, fetchMosmix } from './mosmix.js';
import { peekHires } from './hires.js';
import { ensembleSpread } from './ensemble.js';
import { fmtTime, MIN_MS, HOUR_S } from './time.js';
import { TTL_MIN } from './config/timing.js';
import { FALLBACK } from './config/thresholds.js';

const HOUR_MS = HOUR_S * 1000;
/** Himmel füllt die Zeilen nacheinander: erste ab fromMs, jede weitere stepMs später (höchstens steps Stufen), Symbol und
 *  Effekte brauchen danach noch tailMs */
const FILL = frozen({ fromMs: 120, stepMs: 110, steps: 9, tailMs: 400 });
let root, shownNow;
let editMode = false;
let favCurrent = {};
let favLoadPending = false;
let favFailed = false; // letzte Sammelabfrage gescheitert, nichts Junges gespeichert

/** el: Ansicht mit #fav-list und #edit-btn; shown(place): in „Heute“ gezeigte Daten des Orts oder null */
export function initFavs(el, shown) {
  root = el;
  shownNow = shown;
}

// Der Himmel füllt eine Zeile nur beim ersten Mal je Ort und Sitzung (js/stage.js). Solange er läuft, zeichnet die Liste
// die Zeile mit denselben Werten, damit ein Neuzeichnen (neue Daten, Uhrzeit) ihn nicht von vorn beginnt.
const filling = new Map(); // Ort → { at: Start (ms ab dem ersten Zeichnen), until: danach steht die Zeile fertig da }
/** Liste wird geöffnet: Was beim letzten Mal noch lief, gilt als gezeigt */
export function openFavs() { filling.clear(); renderFavs(); }

/** Himmel der Zeile: { cls, style, html }; ohne Wetter oder solange die Liste noch nicht zu sehen ist (n = null), keiner */
function rowSky(k, cur, fill) {
  if (!cur || cur.code == null) return null;
  if (!wasShown('sky', k)) {
    if (!fill) return null;
    markShown('sky', k);
    const at = FILL.fromMs + Math.min(fill.n++, FILL.steps) * FILL.stepMs;
    filling.set(k, { at, until: Date.now() + at + cssMs('--sky-fill-ms') + FILL.tailMs });
  }
  const run = filling.get(k), on = run && Date.now() < run.until;
  return {
    cls: ` has-sky ${skyClass(cur.code, cur.isDay)}${on ? ' filling' : ''}`,
    style: on ? ` style="--at:${run.at}ms"` : '',
    html: `<span class="row-sky" data-own="sky-${cur.code}-${cur.isDay ? 'd' : 'n'}">${heroFx(cur.code, cur.isDay)}</span>`,
  };
}

/** Alle Favoriten mit ihrem Wetter jetzt, für Menü und Seitenleiste: [{ p, k, cur, active, time }] */
export function favRows() {
  const rain = S.storage.read('rain', {}), sel = S.getSelection();
  return S.getFavorites().map((p) => {
    const k = S.placeKey(p), active = sel?.type === 'place' && S.placeKey(sel.place) === k;
    const cur = favNow(p, favCurrent[k], validRain(rain[k]) ? rain[k] : null, active);
    return { p, k, cur, active, time: cur?.tz ? fmtTime(Math.floor(Date.now() / 1000), cur.tz) : '' };
  });
}
/** Andere Favoriten, deren Vorhersage (höchstens FALLBACK.afterH Stunden alt) auf dem Gerät liegt: [{ p, k, cur, at: Zeit des Abrufs (ms) }] */
export function savedFavs() {
  const rain = S.storage.read('rain', {}), here = S.currentPlace();
  return S.getFavorites().flatMap((p) => {
    const k = S.placeKey(p), fc = here && S.placeKey(here) === k ? null : peekForecast(p, { maxAgeMs: FAV_FC_MAX_AGE_FAILED });
    return fc ? [{ p, k, cur: like(favView(p, fc.data, validRain(rain[k]) ? rain[k] : null)), at: fc.fetchedAt }] : [];
  });
}
/** Wetter jetzt am Ort p aus seiner geladenen Vorhersage, wie „Heute“ und die Favoritenliste es zeigen: { temp, code, isDay, tz } oder null */
export function savedNow(p) {
  const k = S.placeKey(p), rain = S.storage.read('rain', {})[k], here = S.currentPlace();
  return favNow(p, null, validRain(rain) ? rain : null, !!here && S.placeKey(here) === k);
}
const listeners = new Set();
/** fn aufrufen, wenn die Liste neue Werte zeigt; liefert das Abmelden */
export function onFavValues(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Favoritenliste zeichnen */
export function renderFavs() {
  for (const fn of listeners) fn();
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
  // Erst füllen, wenn die Liste zu sehen ist (sie wird auch im Hintergrund gezeichnet)
  const seen = list.offsetParent && !splashOn(), fill = seen ? { n: 0 } : null;
  if (list.offsetParent && !seen) afterSplash(renderFavs);
  morph(list, favs.map((p, i) => {
    const k = S.placeKey(p);
    const active = sel?.type === 'place' && S.placeKey(sel.place) === k;
    const cur = favNow(p, favCurrent[k], validRain(rain[k]) ? rain[k] : null, active);
    const wx = cur ? `${wxIcon(wxIconKey(cur.code, cur.isDay), 'wx wx-row', wxText(cur.code, cur.isDay))}<span class="row-temp">${U.temp(cur.temp)}</span>` : '';
    const time = cur?.tz ? fmtTime(Math.floor(Date.now() / 1000), cur.tz) : '';
    const sky = rowSky(k, cur, fill);
    return `<li class="row-wrap${editMode ? ' editing' : ''}${sky?.cls ?? ''}"${sky?.style ?? ''}>${sky?.html ?? ''}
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
  }).join(''));
}

/**
 * Aktuelles Wetter eines Favoriten wie im Hero von „Heute“: beim gewählten Ort genau dessen Daten, sonst dieselbe
 * Rechnung (js/view-data.js) mit allem, was für den Ort schon gespeichert ist (Vorhersage höchstens TTL_MIN.favForecast
 * alt, beim gewählten Ort in jedem Alter). Ohne Vorhersage die Sammelabfrage für die Liste – beides mit der
 * gespeicherten Radar-Hochrechnung. Scheitert sie, genügt eine Vorhersage bis FALLBACK.afterH Stunden: deren Wert für jetzt;
 * ohne die bleibt der Platz leer.
 */
const FAV_FC_MAX_AGE = TTL_MIN.favForecast * MIN_MS;
const FAV_FC_MAX_AGE_FAILED = FALLBACK.afterH * HOUR_MS;
function favNow(p, cur, rain, active) {
  const shown = active && shownNow(p);
  if (shown) return like(shown, cur);
  const maxAgeMs = active ? Infinity : favFailed ? FAV_FC_MAX_AGE_FAILED : FAV_FC_MAX_AGE;
  const fc = peekForecast(p, { maxAgeMs }); // ältere gar nicht erst lesen
  if (!fc || Date.now() - fc.fetchedAt > maxAgeMs) return cur && { ...cur, code: currentCode(cur, rain) };
  return like(favView(p, fc.data, rain), cur);
}
const like = (d, cur) => ({ ...cur, temp: d.current.temp, isDay: d.current.isDay, code: d.current.code, tz: d.tz || cur?.tz });
function favView(p, data, rain) {
  const runs = peekRuns(p);
  return viewData(data, rain, runs && ensembleSpread(runs),
    { obs: peekStation(p.lat, p.lon), mos: peekMosmix(p.lat, p.lon), hires: peekHires(p) }).today.data;
}

const favIds = (favs) => favs.map(S.placeKey).join('|');
/** Aktuelle Werte aller Favoriten holen und die Liste neu zeichnen */
export async function loadFavCurrent() {
  const favs = S.getFavorites();
  if (!favs.length || favLoadPending) return;
  favLoadPending = true;
  const ids = favIds(favs);
  try {
    // Messwert und Stationsvorhersage gehören zur Temperatur von „Heute“ (null außerhalb Deutschlands und bei Fehlern)
    const station = Promise.all(favs.flatMap((p) => [fetchStation(p.lat, p.lon), fetchMosmix(p.lat, p.lon)]));
    favCurrent = await getCurrentMany(favs);
    favFailed = false;
    renderFavs();
    if ((await station).some(Boolean)) renderFavs();
  } catch {
    favCurrent = {}; // nichts Altes als „jetzt“ zeigen
    favFailed = true;
    renderFavs();
  } finally {
    favLoadPending = false;
    // Liste hat sich während des Abrufs geändert (Favorit hinzugefügt): für die neue Liste nachladen
    if (favIds(S.getFavorites()) !== ids) loadFavCurrent();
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

/** Knopf in der Liste: action ('remove' | 'up' | 'down' | 'edit') für Favorit i */
export function favAction(action, i) {
  const n = S.getFavorites().length;
  const move = (to) => {
    if (to < 0 || to >= n) return;
    S.moveFavorite(i, to);
    $(`[data-action="${action}"][data-i="${to}"]`, root)?.focus();
  };
  switch (action) {
    case 'edit': setEdit(!editMode); break;
    case 'remove': S.removeFavorite(S.getFavorites()[i]); if (n === 1) setEdit(false); break;
    case 'up': move(i - 1); break;
    case 'down': move(i + 1); break;
  }
}

/** Favorit i, falls er sich gerade wählen lässt (nicht beim Bearbeiten), sonst null */
export const pickableFav = (i) => (editMode ? null : S.getFavorites()[i]);
