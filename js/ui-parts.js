// Gemeinsame Bausteine der Ansichten: Kachel, Fehlerkarte, „Wähle zuerst einen Ort“, Quellenzeile, Heute/Morgen/Wochentag.
import { uiIcon } from './icons.js';
import { esc } from './util.js';
import { errorText } from './api.js';
import { dayKey, DAY_S } from './time.js';

/**
 * Kachel mit Titel, großem Wert und Fußzeile (foot null = keine Fußzeile).
 * scope trennt die ids, wenn dieselbe Kachel in zwei Ansichten steht (Heute „t“, Tagesdetail „d“).
 */
export function tile(title, value, foot = null, { fx = '', scope = 't' } = {}) {
  const id = scope + '-' + title.toLowerCase().replace(/[^a-zäöü]/g, '');
  return `<section class="tile${fx ? ' has-fx' : ''}" aria-labelledby="${id}">${fx}
    <h3 class="tile-title" id="${id}">${esc(title)}</h3>
    <p class="tile-big">${value}</p>
    ${foot == null ? '' : `<p class="tile-foot">${foot}</p>`}
  </section>`;
}

/** Fehlerkarte mit „Erneut versuchen“; attr ist das data-Attribut des Knopfs */
export function errorCard(err, attr = 'data-action="refresh"') {
  return `
    <section class="card error-card" role="alert">
      ${uiIcon(err?.kind === 'offline' ? 'offline' : 'info', 'ui-ic ui-ic-xl')}
      <p>${esc(errorText(err))}</p>
      <button type="button" class="btn btn-primary" ${attr}>Erneut versuchen</button>
    </section>`;
}

/** Hinweis, solange kein Ort gewählt ist */
export const pickPlaceCard = () => `<div class="card placeholder-card"><p>Wähle zuerst einen Ort.</p>
      <p><button type="button" class="btn btn-primary" data-action="goto-places">Ort suchen</button></p></div>`;

/** Quellenzeile unter Heute und Vorschau: Open-Meteo verlangt einen Link neben den angezeigten Daten (CC BY 4.0) */
export const sourceLine = () => `<p class="view-src">Wetterdaten: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a>
      (<a href="https://creativecommons.org/licenses/by/4.0/deed.de" target="_blank" rel="noopener">CC\u00a0BY\u00a04.0</a>) · Details unter Orte\u00a0→\u00a0Info</p>`;

/** „Heute“ / „Morgen“ nach dem Datum in Ortszeit, sonst fmt(ts, tz) (Wochentag) */
export function relDay(ts, tz, fmt, now = Math.floor(Date.now() / 1000)) {
  const k = dayKey(ts, tz);
  return k === dayKey(now, tz) ? 'Heute' : k === dayKey(now + DAY_S, tz) ? 'Morgen' : fmt(ts, tz);
}
