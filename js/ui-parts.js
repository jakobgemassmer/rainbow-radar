// Gemeinsame Bausteine der Ansichten: Kachel, Fehlerkarte, „Wähle zuerst einen Ort“, Quellenzeile, Heute/Morgen/Wochentag.
import { uiIcon } from './icons.js';
import { esc } from './util.js';
import { errorText } from './api.js';
import { dayKey, DAY_S } from './time.js';
import { inGermany } from './math.js';
import { MODEL_PROVIDERS } from './config/sources.js';
import { CLIMATE_ANOMALY, MOSMIX } from './config/thresholds.js';
import { dwdCovers } from './dwd-radar.js';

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

const NB = '\u00a0';
const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
const OPEN_METEO = `${link('https://open-meteo.com/', 'Open-Meteo.com')} (${link('https://creativecommons.org/licenses/by/4.0/deed.de', `CC${NB}BY${NB}4.0`)}, aufbereitet)`;
const MODELS = `Modelle u.${NB}a. von ${MODEL_PROVIDERS.join(', ')}`; // u. a.: Open-Meteo wählt je Region weitere
const DWD = link('https://www.dwd.de/', 'Deutscher Wetterdienst'), BRIGHTSKY = link('https://brightsky.dev/', 'Bright Sky');
const MOS = MOSMIX.on ? ' und Stationsvorhersage' : ''; // js/mosmix.js
const RAINVIEWER = link('https://www.rainviewer.com/', 'RainViewer');
// Im DWD-Gebiet: Radarbilder und Hochrechnung vom DWD (GeoNutzV verlangt diesen Vermerk), Regen oder Schnee von RainViewer
const radar = (dwd) => `Radar: ${dwd ? `Datenbasis: ${DWD}, Rasterdaten bildlich wiedergegeben (über ${BRIGHTSKY}), und ` : ''}${RAINVIEWER}`;

/**
 * Quellenzeile am Ende von Heute, Vorschau und Klima: alle Quellen der Ansicht, mit Link (Open-Meteo verlangt ihn
 * nach CC BY 4.0 neben den angezeigten Daten). DWD-Warnungen und -Messwerte nur für Orte in Deutschland, DWD-Radar
 * im DWD-Gebiet (js/dwd-radar.js: dwdCovers). view: 'heute' | 'vorschau' | 'klima'.
 */
export function sourceLine(view, place) {
  const de = !!place && inGermany(place.lat, place.lon);
  const rad = radar(!!place && dwdCovers(place.lat, place.lon));
  const parts = {
    heute: [`Daten: ${OPEN_METEO} – ${MODELS}; Luft und Pollen: ${link('https://atmosphere.copernicus.eu/', 'Copernicus CAMS')}`, rad,
      de && `${MOSMIX.on ? 'Warnungen, Messwerte' : 'Warnungen und Messwerte'}${MOS}: ${DWD} (Messwerte${MOS} über ${BRIGHTSKY})`],
    vorschau: [`Daten: ${OPEN_METEO} – ${MODELS}`, rad, de && `Messwerte${MOS}: ${DWD} über ${BRIGHTSKY}`],
    klima: [`Daten: ${OPEN_METEO} – Klima aus der ERA5-Reanalyse von ${link('https://climate.copernicus.eu/', 'Copernicus C3S')}/ECMWF, Meerestemperatur aus Open-Meteo Marine; „Nächste ${CLIMATE_ANOMALY.days} Tage“ aus der Vorhersage wie in der Vorschau`],
  }[view] || [];
  return `<p class="view-src">${parts.filter(Boolean).join(' · ')}<br>Details unter Orte${NB}→${NB}Info</p>`;
}

/** „Heute“ / „Morgen“ nach dem Datum in Ortszeit, sonst fmt(ts, tz) (Wochentag) */
export function relDay(ts, tz, fmt, now = Math.floor(Date.now() / 1000)) {
  const k = dayKey(ts, tz);
  return k === dayKey(now, tz) ? 'Heute' : k === dayKey(now + DAY_S, tz) ? 'Morgen' : fmt(ts, tz);
}
