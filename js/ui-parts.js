// Gemeinsame Bausteine der Ansichten: Fehlerkarte, „Wähle zuerst einen Ort“, Heute/Morgen/Wochentag.
import { uiIcon, wxIcon } from './icons.js';
import { esc } from './util.js';
import { errorText, dayLimit } from './api.js';
import { savedFavs } from './ui-favs.js';
import { wxIconKey, wxText } from './weathercodes.js';
import * as U from './units.js';
import { isFavorite } from './state.js';
import { isWide } from './wide.js';
import { dayKey, fmtAgo, DAY_S } from './time.js';

/** Knöpfe rechts im Kopf von Heute, Vorschau und Klima: Favorit und Einstellungen (im breiten Fenster stehen die in der Seitenleiste) */
export function headActions(place, more = '') {
  const fav = !!place && isFavorite(place);
  return `<div class="hdr-actions">
        ${place ? `<button type="button" class="icon-btn" data-action="toggle-fav" aria-pressed="${fav}" aria-label="${fav ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'}">${uiIcon(fav ? 'star-fill' : 'star')}</button>` : ''}
        ${isWide() ? '' : `<button type="button" class="icon-btn" data-action="settings" aria-label="Einstellungen" aria-haspopup="dialog">${uiIcon('gear')}</button>`}
        ${more}
      </div>`;
}

/** Tageslimit: Neu versuchen hilft nicht. Stattdessen, wann es weitergeht und was bis dahin geht: Radar und gespeicherte Orte */
function limitCard(at, what, places) {
  return `
    <section class="card error-card" role="alert">
      ${uiIcon('clock', 'ui-ic ui-ic-xl')}
      <h2>${what} wieder ab ${at}&nbsp;Uhr</h2>
      <p>Das Tageslimit des Wetterdienstes ist erreicht. Die App lädt danach von selbst neu.</p>
      <a class="btn btn-primary" href="#radar" data-view="radar">Regenradar ansehen</a>
    </section>${!places.length ? '' : `
    <h2 class="group-title">Diese Orte sind gespeichert</h2>
    <ul class="group">${places.map(({ p, k, cur, at: ms }) => `<li><button type="button" class="row" data-action="pick-saved" data-k="${esc(k)}">
      ${wxIcon(wxIconKey(cur.code, cur.isDay), 'wx wx-row', wxText(cur.code, cur.isDay))}
      <span class="row-text"><span class="row-title">${esc(p.name)}</span><span class="row-sub">Stand: ${esc(fmtAgo(ms))}</span></span>
      <span class="row-temp">${U.temp(cur.temp)}</span>
    </button></li>`).join('')}</ul>`}`;
}

/** Fehlerkarte mit „Erneut versuchen“, beim Tageslimit limitCard; attr ist das data-Attribut des Knopfs, what: was fehlt, saved: gespeicherte Orte anbieten */
export function errorCard(err, { attr = 'data-action="refresh"', what = 'Wetterdaten', saved = true } = {}) {
  const at = dayLimit(err);
  if (at) return limitCard(at, what, saved ? savedFavs() : []);
  return `
    <section class="card error-card" role="alert">
      ${uiIcon(err?.kind === 'offline' ? 'offline' : 'info', 'ui-ic ui-ic-xl')}
      <p>${esc(errorText(err))}</p>
      <button type="button" class="btn btn-primary" ${attr}>Erneut versuchen</button>
    </section>`;
}

/** Hinweis zur Ersatz-Vorhersage (js/dwd-forecast.js), sonst leer */
export function simpleNote({ simple, data, fetchedAt }) {
  if (!simple) return '';
  return `<div class="status-line" role="status"><span class="badge badge-offline">${uiIcon('info', 'ui-ic ui-ic-inline')} Vereinfacht</span><span aria-hidden="true"> · </span><span>Stand: ${esc(fmtAgo(fetchedAt))}</span></div>
    <p class="status-msg">Open-Meteo antwortet gerade nicht. Bis es wieder geht: Vorhersage des DWD für ${esc(simple.station)} (${Math.max(1, Math.round(simple.km))} km entfernt), ${data.daily.time.length} Tage, ohne UV-Index.</p>`;
}

/** Hinweis, solange kein Ort gewählt ist */
export const pickPlaceCard = () => `<div class="card placeholder-card"><p>Wähle zuerst einen Ort.</p>
      <p><button type="button" class="btn btn-primary" data-action="goto-places">Ort suchen</button></p></div>`;

/** „Heute“ / „Morgen“ nach dem Datum in Ortszeit, sonst fmt(ts, tz) (Wochentag) */
export function relDay(ts, tz, fmt, now = Math.floor(Date.now() / 1000)) {
  const k = dayKey(ts, tz);
  return k === dayKey(now, tz) ? 'Heute' : k === dayKey(now + DAY_S, tz) ? 'Morgen' : fmt(ts, tz);
}
