// Datenquellen: Adressen, was und wie weit abgefragt wird, Prüfgrenzen für Antworten – und die App-Version.
// Nur Werte, keine Logik. Die Abfragen selbst bauen die genannten Module; die Feldlisten (welche Größen eine
// Abfrage liefert) stehen dort, weil sie zu deren Umrechnung gehören.
//
// Hängt zusammen (prüft tests/config.test.mjs):
// - Jeder Host hier steht in der Content-Security-Policy von index.html (sonst blockiert der Browser).
// - M15_AHEAD_H deckt den Modus „Morgen“ des Radars (bis Ende morgen) ab, MODEL_AHEAD_H ebenso.
// - MODEL_M15_AHEAD (Viertelstunden) reicht über die Radar-Reichweite (RADAR_SPAN_MIN).

import { frozen } from './freeze.js';

/** App-Version (Anzeige „Über“). sw.js führt sie als eigene Kopie (klassisches Skript, kann nicht importieren);
 *  tests/app.test.mjs prüft, dass beide gleich sind. */
export const APP_VERSION = '1.4.0';

/** HTTP-Status „zu viele Anfragen“ (Abruflimit) */
export const HTTP_TOO_MANY = 429;
/** Fehlercodes der Standortabfrage (W3C Geolocation: GeolocationPositionError.code) */
export const GEO_ERROR = frozen({ denied: 1, timeout: 3 });

// ---------------- Open-Meteo ----------------

export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
export const AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
export const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
export const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';

/** Tage der Vorschau (Diagramm, Tagesliste, Modellvergleich) */
export const FORECAST_DAYS = 14;
/** Viertelstunden-Sonnenschein: Stunden zurück (heute ab Sonnenaufgang) und voraus (bis Ende morgen) */
export const M15_PAST_H = 18;
export const M15_AHEAD_H = 48;
/** s – Abstand der Viertelstundenwerte von Open-Meteo (minutely_15) */
export const M15_S = 900;
/** Tage für Kurzabfragen (Favoritenliste, Luft/Pollen): heute und morgen – die laufende Stunde steht bei Open-Meteo
 *  (vorhergehende Stunde, s. api.js toHourStart) erst beim nächsten Zeitpunkt */
export const SHORT_DAYS = 2;
/** Treffer der Ortssuche */
export const GEO_RESULTS = 10;
/** Sprache der Ortsnamen */
export const LANG = 'de';

/** Modelle für die Spannbreite (Modellvergleich, js/spread.js) */
export const SPREAD_MODELS = frozen(['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'jma_seamless', 'ukmo_seamless', 'meteofrance_seamless']);

/** Modell-Raster der Radarkarte (js/radar-model.js): Stunden zurück und voraus, Viertelstunden voraus */
export const MODEL_PAST_H = 3;
export const MODEL_AHEAD_H = 50;
export const MODEL_M15_AHEAD = 12;

/** Klima: Bezugszeitraum (WMO-Normalperiode) und erstes Jahr mit Meerestemperatur bei Open-Meteo Marine */
export const NORMAL_FROM = 1991;
export const NORMAL_TO = 2020;
export const SEA_FROM = 2023;

// ---------------- Weitere Quellen ----------------

/** Ortsname für den GPS-Standort; zoom 10 = Stadt/Gemeinde */
export const REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';
export const REVERSE_ZOOM = 10;

/** Amtliche Warnungen des DWD (WFS) */
export const DWD_URL = 'https://maps.dwd.de/geoserver/dwd/ows';
export const DWD_LAYER = 'dwd:Warnungen_Gemeinden';

/** Gemessener Sonnenschein (DWD-Stationen über Bright Sky) */
export const BRIGHTSKY_URL = 'https://api.brightsky.dev/weather';

/** Kartenkacheln */
export const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_MAX_ZOOM = 19;

/** RainViewer: Liste der Radarbilder, Kachel-Server (Rückfall), Bildabstand */
export const RV_URL = 'https://api.rainviewer.com/public/weather-maps.json';
export const RV_DEFAULT_HOST = 'https://tilecache.rainviewer.com';
/** s – RainViewer liefert alle 10 min ein Bild */
export const RV_STEP_S = 600;
/** Kacheln: Größe (px), höchster echter Zoom, Farbschema 2 (Universal Blue), geglättet, Schnee in eigenen Farben
 *  (js/radar-tiles.js rechnet Farbe → dBZ zurück und braucht genau dieses Schema) */
export const RV_TILE = frozen({ size: 256, maxZoom: 7, scheme: 2, smooth: 1, snow: 1 });
/** Abdeckungskarte (wo es Radar gibt): Zoom der Abfrage */
export const RV_COVERAGE_ZOOM = 6;

// ---------------- Koordinaten ----------------

/** Nachkommastellen der Koordinaten in Abfragen (≈ 11 m) */
export const COORD_DECIMALS = 4;
/** Nachkommastellen in Zwischenspeicher-Schlüsseln: Ort (≈ 110 m), Warnungen (≈ 1 km) */
export const KEY_DECIMALS = frozen({ place: 3, warnings: 2 });

// ---------------- Prüfgrenzen für Antworten ----------------

/** Antworten nur in plausibler Größe übernehmen; Texte werden auf diese Länge gekürzt */
export const LIMITS = frozen({
  hours: 20 * 24,        // Stundenwerte einer Vorhersage
  days: 31,              // Tageswerte einer Vorhersage
  quarters: 4 * 24 * 4,  // Viertelstundenwerte
  dayHours: 18,          // so viele Stunden braucht ein Tag, um fehlende Tageswerte daraus zu ergänzen
  name: 100,             // Ortsname, Region, Land
  country: 4,            // Ländercode
  tz: 64,                // Zeitzone
  tzAbbr: 16,            // Zeitzonen-Kürzel
  station: 60,           // Name der Messstation
  warnShort: 200,        // Warnung: Kennung, Titel, Absender
  warnText: 2000,        // Warnung: Beschreibung, Handlungsempfehlung
  rvPath: 200,           // Pfad eines Radarbildes
});
