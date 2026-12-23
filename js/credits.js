// Quellenangaben mit Link: Quellenzeile der Ansichten, Vermerk auf der Karte (js/radar.js), Bausteine für „Info“ (js/ui-info.js).
import { inGermany } from './math.js';
import { dwdCovers } from './dwd-radar.js';
import { MODEL_PROVIDERS } from './config/sources.js';
import { CLIMATE_ANOMALY, MOSMIX } from './config/thresholds.js';

const NB = '\u00a0';
/** Link in neuem Tab */
export const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
const OM_URL = 'https://open-meteo.com/', DWD_HOME = 'https://www.dwd.de/';
export const OPEN_METEO = link(OM_URL, 'Open-Meteo.com');
export const CC_BY = link('https://creativecommons.org/licenses/by/4.0/deed.de', `CC${NB}BY${NB}4.0`);
export const DWD = link(DWD_HOME, 'Deutscher Wetterdienst');
export const BRIGHTSKY = link('https://brightsky.dev/', 'Bright Sky');
export const RAINVIEWER = link('https://www.rainviewer.com/', 'RainViewer');
export const CAMS = link('https://atmosphere.copernicus.eu/', 'Copernicus CAMS');
export const C3S = link('https://climate.copernicus.eu/', 'Copernicus C3S');

const FORECAST = `Daten: ${OPEN_METEO} (${CC_BY}, aufbereitet)`;
const MODELS = `Modelle u.${NB}a. von ${MODEL_PROVIDERS.join(', ')}`; // u. a.: Open-Meteo wählt je Region weitere
const MOS = MOSMIX.on ? ' und Stationsvorhersage' : ''; // js/mosmix.js
// Radarbilder und Hochrechnung vom DWD: Die GeoNutzV verlangt diesen Vermerk
const DWD_RASTER = `Datenbasis: ${DWD}, Rasterdaten bildlich wiedergegeben`;

/** Vermerk der Radarquelle auf der Karte (id der Quelle, js/radar-source.js) */
export const RADAR_CREDIT = {
  rainviewer: `Radar: ${RAINVIEWER}`,
  dwd: `Radar: ${DWD_RASTER} (${BRIGHTSKY}), ${RAINVIEWER}`,
};
export const MAP_MODEL = link(OM_URL, 'Open-Meteo');
/** Satellitenbild: Vermerk des DWD („Deutscher Wetterdienst, EUMETSAT“), kurz; ausgeschrieben unter Orte → Info */
export const MAP_SAT = `${link(DWD_HOME, 'DWD')}/EUMETSAT`;

/**
 * Quellenzeile am Ende von Heute, Vorschau und Klima: alle Quellen der Ansicht, mit Link (Open-Meteo verlangt ihn
 * nach CC BY 4.0 neben den angezeigten Daten). DWD-Warnungen und -Messwerte nur für Orte in Deutschland, DWD-Radar
 * im DWD-Gebiet (js/dwd-radar.js: dwdCovers; Regen oder Schnee dort von RainViewer). view: 'heute' | 'vorschau' | 'klima'.
 */
export function sourceLine(view, place) {
  const de = !!place && inGermany(place.lat, place.lon);
  const radar = `Radar: ${place && dwdCovers(place.lat, place.lon) ? `${DWD_RASTER} (über ${BRIGHTSKY}), und ` : ''}${RAINVIEWER}`;
  const parts = {
    heute: [`${FORECAST} – ${MODELS}; Luft und Pollen: ${CAMS}`, radar,
      de && `${MOSMIX.on ? 'Warnungen, Messwerte' : 'Warnungen und Messwerte'}${MOS}: ${DWD} (Messwerte${MOS} über ${BRIGHTSKY})`],
    vorschau: [`${FORECAST} – ${MODELS}`, radar, de && `Messwerte${MOS}: ${DWD} über ${BRIGHTSKY}`],
    klima: [`${FORECAST} – Klima aus der ERA5-Reanalyse von ${C3S}/ECMWF, Meerestemperatur aus Open-Meteo Marine; „Nächste ${CLIMATE_ANOMALY.days} Tage“ aus der Vorhersage wie in der Vorschau`],
  }[view] || [];
  return `<p class="view-src">${parts.filter(Boolean).join(' · ')}<br>Details unter Orte${NB}→${NB}Info</p>`;
}
