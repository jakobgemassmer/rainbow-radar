// Datenquellen: Adressen, was und wie weit abgefragt wird, Prüfgrenzen für Antworten – und die App-Version.
// Nur Werte, keine Logik. Die Abfragen selbst bauen die genannten Module; die Feldlisten (welche Größen eine
// Abfrage liefert) stehen dort, weil sie zu deren Umrechnung gehören.
//
// Hängt zusammen (prüft tests/config.test.mjs):
// - Jeder Host hier steht in der Content-Security-Policy von index.html (sonst blockiert der Browser).
// - M15_AHEAD_H deckt den Modus „Bis morgen“ des Radars (bis Ende morgen) ab, MODEL_AHEAD_H ebenso.
// - MODEL_M15_AHEAD (Viertelstunden) reicht über die Radar-Reichweite (RADAR_SPAN_MIN).

import { frozen } from './freeze.js';

/** App-Version: Anzeige „Über“ und Name des Offline-Speichers (js/app-update.js gibt sie sw.js beim Registrieren mit).
 *  Bei jeder Veröffentlichung erhöhen. Bei gleicher Version erkennt die App neue Dateien nur an der Kennung in sw.js (tools/build-site.mjs). */
export const APP_VERSION = '1.17.3';

/** Ordner der eingebundenen Leaflet-Version (Kartenbibliothek); steht auch in js/files.js – tools/update-leaflet.mjs stellt beide um */
export const LEAFLET_DIR = 'vendor/leaflet-1.9.4/';

/** HTTP-Status „zu viele Anfragen“ (Abruflimit) */
export const HTTP_TOO_MANY = 429;
/** Fehlercodes der Standortabfrage (W3C Geolocation: GeolocationPositionError.code) */
export const GEO_ERROR = frozen({ denied: 1, timeout: 3 });

// ---------------- Open-Meteo ----------------

/** Vorhersage (Stunden, Tage, Viertelstunden, „jetzt“) und Modellvergleich */
export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
/** Höhen rund um den Ort (Landschaft der Sichtweite-Kachel, js/scene.js) */
export const ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
/** Ensemble: viele Läufe je Modell (Vorschau: Wahrscheinlichkeit und Spanne, js/ensemble.js) */
export const ENSEMBLE_URL = 'https://ensemble-api.open-meteo.com/v1/ensemble';
/** Ortssuche */
export const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
/** Luftqualität und Pollen */
export const AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
/** Vergangene Tageswerte (Klima 1991–2020) */
export const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
/** Meerestemperatur (Klima, Orte am Meer) */
export const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';

/** Tage der Vorschau (Diagramm, Tagesliste, Modellvergleich) */
export const FORECAST_DAYS = 14;
/** h – Viertelstundenwerte (Sonnenschein, Radarkarte „Bis morgen“): so weit zurück (heute ab Sonnenaufgang) … */
export const M15_PAST_H = 18;
/** h – … und so weit voraus (bis Ende morgen) */
export const M15_AHEAD_H = 48;
/** s – Abstand der Viertelstundenwerte von Open-Meteo (minutely_15) */
export const M15_S = 900;
/** Tage für Kurzabfragen (Favoritenliste, Luft/Pollen): heute und morgen – die laufende Stunde steht bei Open-Meteo
 *  (vorhergehende Stunde, s. api.js toHourStart) erst beim nächsten Zeitpunkt */
export const SHORT_DAYS = 2;
/** Ortssuche: So viele Treffer zeigt die App; so viele fragt sie ab, um selbst zu ordnen (Höchstzahl von Open-Meteo). Unter den ersten
 *  zehn fehlt sonst mancher größere Ort ganz („Neustadt“ ohne Neustadt an der Weinstraße) */
export const GEO_RESULTS = 10;
export const GEO_FETCH = 100;
/** Sprache der Ortsnamen */
export const LANG = 'de';

/** Modelle für die Spannbreite (Modellvergleich, js/spread.js) */
export const SPREAD_MODELS = frozen(['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'jma_seamless', 'ukmo_seamless', 'meteofrance_seamless']);

/** Ensemble-Modelle mit der Zahl ihrer Läufe (js/ensemble.js). Jede Familie zählt gleich viel, egal wie viele
 *  Läufe sie hat. Open-Meteo zählt jeden Lauf wie ein eigenes Modell: ein Abruf über FORECAST_DAYS Tage kostet
 *  darum rund 32 Abrufe des Kontingents (js/api.js: callWeight) – vorgeladen nur für die obersten Favoriten. */
export const ENSEMBLE_MODELS = frozen({
  ecmwf_ifs025_ensemble: 51,     // ECMWF ENS, 15 Tage
  dwd_icon_seamless_eps: 40,     // ICON-EPS (in Mitteleuropa ICON-EU/-D2-EPS), 7,5 Tage
  ncep_gefs_seamless: 31,        // NOAA GEFS
  gem_global_ensemble: 21,       // Kanada GEPS
  ukmo_global_ensemble_20km: 18, // UK Met Office MOGREPS-G, 8 Tage
});

/** Wetterdienste hinter den Modellen (SPREAD_MODELS, ENSEMBLE_MODELS, HIRES_MODELS und Open-Meteos Modellwahl) –
 *  für die Quellenangaben (Quellenzeile der Ansichten, Info) */
export const MODEL_PROVIDERS = frozen(['DWD', 'ECMWF', 'NOAA', 'ECCC (Kanada)', 'Météo-France', 'UK Met Office', 'JMA', 'KNMI', 'DMI',
  'MeteoSchweiz', 'MET Norway']);

/** Feinmodelle für heute und morgen (js/hires.js): Modell -> grobes Gebiet [Süd, West, Nord, Ost] in ° (eher zu groß:
 *  außerhalb liefert Open-Meteo leere Werte). Abgefragt werden nur die, deren Gebiet den Ort enthält. */
export const HIRES_MODELS = frozen({
  dwd_icon_d2: frozen([43, -4, 58, 21]),                    // DWD ICON-D2, 2 km, mit Blitzpotenzial
  meteofrance_arome_france_hd: frozen([37, -12, 56, 16]),   // Météo-France AROME HD, 1,5 km
  knmi_harmonie_arome_europe: frozen([39, -26, 63, 39]),    // KNMI HARMONIE-AROME Europa, 2 km
  dmi_harmonie_arome_europe: frozen([39, -26, 72, 39]),     // DMI HARMONIE-AROME Europa, 2 km
  ukmo_uk_deterministic_2km: frozen([47, -13, 62, 6]),      // UK Met Office UKV, 2 km
  meteoswiss_icon_ch1: frozen([43, 0, 50, 17]),             // MeteoSchweiz ICON-CH1, 1 km
  metno_nordic: frozen([53.5, -6, 73, 38]),                 // MET Norway MEPS, 2,5 km
  ncep_hrrr_conus: frozen([21, -135, 53, -60]),             // NOAA HRRR (USA), 3 km
  cmc_gem_hrdps: frozen([27, -153, 71, -40]),               // Kanada HRDPS, 2,5 km
  jma_msm: frozen([22, 120, 48, 150]),                      // Japan MSM, 5 km
});

/** h – Modell-Raster der Radarkarte (js/radar-model.js): Stundenwerte so weit zurück … */
export const MODEL_PAST_H = 3;
/** h – … und so weit voraus */
export const MODEL_AHEAD_H = 50;
/** Viertelstunden voraus (fein aufgelöst, schließt an die Radar-Hochrechnung an) */
export const MODEL_M15_AHEAD = 12;

/** Klima: erstes … */
export const NORMAL_FROM = 1991;
/** … und letztes Jahr des Bezugszeitraums (WMO-Normalperiode) */
export const NORMAL_TO = 2020;
/** Erstes Jahr mit Meerestemperatur bei Open-Meteo Marine */
export const SEA_FROM = 2023;

// ---------------- Weitere Quellen ----------------

/** Ortsname für den GPS-Standort (OpenStreetMap Nominatim) */
export const REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';
/** Genauigkeit des Ortsnamens: 10 = Stadt/Gemeinde (höher: Stadtteil, Straße) */
export const REVERSE_ZOOM = 10;

/** Amtliche Warnungen des DWD (Geodienst, WFS) … */
export const DWD_URL = 'https://maps.dwd.de/geoserver/dwd/ows';
/** … Ebene: Warnungen je Gemeinde */
export const DWD_LAYER = 'dwd:Warnungen_Gemeinden';

/** Wolken der Radarkarte: Satellitenbild Meteosat des DWD (Geodienst, WMS; Open Data alle 3 h, tagsüber Farbbild,
 *  nachts Infrarot), Europa und Umgebung (area, Grad) */
export const SAT = frozen({
  url: 'https://maps.dwd.de/geoserver/dwd/wms',
  layer: 'dwd:Satellite_meteosat_1km_euat_rgb_day_hrv_and_night_ir108_3h',
  caps: 'https://maps.dwd.de/geoserver/dwd/Satellite_meteosat_1km_euat_rgb_day_hrv_and_night_ir108_3h/ows?service=WMS&version=1.3.0&request=GetCapabilities',
  area: { w: -54, e: 54, s: 23, n: 77 },
});
/** Höhenwind (700 hPa) für das Mitziehen des Satellitenbilds: so viele Stunden zurück und voraus */
export const SAT_WIND_H = frozen({ past: 6, ahead: 6 });
/** Eigener Speicher der Satellitenbilder (Cache API): so viele Kacheln oder Bilder (ein Ausschnitt hat bis zu 25 Kacheln), dazu
 *  die neueste Uhrzeit */
export const SAT_STORE = frozen({ name: 'rr-sat', max: 60 });

/** Gemessener Sonnenschein (DWD-Stationen über Bright Sky) */
export const BRIGHTSKY_URL = 'https://api.brightsky.dev/weather';
/** Aktueller Messwert der nächsten DWD-Station (js/station.js), über Bright Sky */
export const BRIGHTSKY_CURRENT_URL = 'https://api.brightsky.dev/current_weather';

/** Aufbereitete DWD-Daten im Zweig „data“ dieses Repos (js/daten.js; tools/daten/ schreibt ihn): statische Dateien */
export const DATEN_URL = 'https://raw.githubusercontent.com/jakobgemassmer/rainbow-radar/data/';

/** DWD-Radar (Komposit RV: 1 km, alle 5 min, mit Vorhersage bis +2 h) über Bright Sky; Datenbasis: Deutscher Wetterdienst */
export const BRIGHTSKY_RADAR_URL = 'https://api.brightsky.dev/radar';
/** Raster des DWD-Komposits: polar-stereographisch (WGS84, wahre Länge bei 60° N, Mittelmeridian 10° O), Zellen à cell m.
 *  Zelle (0, 0) liegt im Nordwesten; Werte laut Bright Sky (api.brightsky.dev/openapi.json) und DWD (HDF5 „where“). */
export const DWD_GRID = frozen({ w: 1100, h: 1200, cell: 1000, latTs: 60, lon0: 10, x0: 543196.83521776402, y0: 3622588.8619310018, a: 6378137, b: 6356752.3142451802 });
/** DWD-Radar in der App (js/dwd-radar.js):
 *  minZoom: Karte erst ab diesem Zoom mit DWD (darunter ist ein Kartenpixel gröber als 1 km, RainViewer reicht);
 *  keepZoom: herausgezoomt bis zu diesem Zoom beim DWD bleiben, solange der geladene Ausschnitt reicht (kein Abruf);
 *  maxZoom: so fein werden die 1-km-Werte noch selbst gezeichnet (darüber vergrößert);
 *  bandKm: am Rand des DWD-Gebiets werden die Werte über so viele km zu RainViewer gemischt;
 *  rvCoarser: RainViewer dafür so viele Zoomstufen gröber laden (liefert hier nur Regen/Schnee – ohnehin auf grobem
 *  Raster – und den Randstreifen; ein Abruf deckt so viermal so viel Fläche, das schont die Abrufgrenze für die übrige Karte);
 *  pad: geladener Ausschnitt rund um den sichtbaren (Anteil je Seite: 1/3 = in Breite und Höhe zwei Drittel mehr;
 *  so lädt Verschieben um bis zu ein Drittel der Karte nichts nach);
 *  maxCells: größere Ausschnitte (Tablet bei Zoom 7) zeigen RainViewer;
 *  pointKm: „Regen in X Minuten“: DWD-Werte so weit um den Ort (Rest der Hochrechnung aus RainViewer);
 *  pointPastMin: … und so weit zurück (die Bilder für die Zugrichtung, NOWCAST.pairs, plus Spiel wie bei pastMin);
 *  pastMin: so weit zurück laden (Radarkarte RADAR_PAST_MIN plus Spiel, bis das neueste Bild da ist);
 *  fcMin: Vorhersage des DWD für „Regen in X Minuten“ so weit (Bright Sky liefert bis +2 h; die Karte braucht
 *  nur RADAR_SPAN_MIN, das spart bei großen Ausschnitten Daten);
 *  unit: Wert 1 = 0,01 mm in 5 min = 0,12 mm/h; projStep: px zwischen genau projizierten Stützpunkten einer Kachel;
 *  stores: Ausschnitte im Speicher (Karte und Orte); frames: entpackte Bilder im Speicher;
 *  geoPx: Pixel, deren Lage im DWD-Raster gemerkt wird (je Kachel, 7 Byte je Pixel) */
export const DWD_RADAR = frozen({
  minZoom: 7, keepZoom: 6, maxZoom: 10, bandKm: 30, rvCoarser: 1, pad: 1 / 3, maxCells: 700000, pointKm: 60,
  pastMin: 100, pointPastMin: 45, fcMin: 120, unit: 0.12, projStep: 16, stores: 6, frames: 16, stepS: 300, geoPx: 2000000,
});

/** Vorrat des Servers für Berlin (Server: cloudflare/vorrat.js, App: js/berlin.js), ohne Einladung nicht abrufbar.
 *  area: für Orte hier gilt das Radar daraus; place: für genau diesen Ort (Ortssuche „Berlin“) auch die Vorhersage;
 *  box: Ausschnitt im Raster des DWD – area und rundherum NOWCAST.point.nearKm (prüft tests/berlin.test.mjs);
 *  snow: RainViewer-Kachel (512 px) über dem ganzen Ausschnitt, für Regen oder Schnee */
export const BERLIN = frozen({
  url: './zugang/berlin', area: { s: 52.33, w: 13.08, n: 52.68, e: 13.77 }, place: { lat: 52.52437, lon: 13.41053 },
  box: { top: 359, left: 723, bottom: 476, right: 848 }, snow: { z: 5, x: 17, y: 10 },
});

/** App-Symbol (Seitenleiste, erster Start) */
export const APP_ICON = 'icons/icon-192.png';
/** Kartenkacheln (OpenStreetMap) */
export const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
/** Höchster Zoom, den OpenStreetMap liefert */
export const OSM_MAX_ZOOM = 19;

/** RainViewer: Liste der verfügbaren Radarbilder */
export const RV_URL = 'https://api.rainviewer.com/public/weather-maps.json';
/** RainViewer: Kachel-Server, falls die Liste keinen nennt */
export const RV_DEFAULT_HOST = 'https://tilecache.rainviewer.com';
/** s – RainViewer liefert alle 10 min ein Bild */
export const RV_STEP_S = 600;
/** px – Kantenlänge einer Kartenkachel (Web-Mercator) */
export const TILE_PX = 256;
/** Kacheln: höchster echter Zoom, Farbschema 2 (Universal Blue), geglättet, Schnee in eigenen Farben
 *  (js/radar-tiles.js rechnet Farbe → dBZ zurück und braucht genau dieses Schema); Größe: TILE_PX.
 *  quad: stattdessen 2 × TILE_PX eine Zoomstufe tiefer abrufen – gleich fein (nachgeprüft: Regengebiet zu 99 % gleich,
 *  weniger Kachelnähte), aber ein Abruf für vier Kacheln (Abrufgrenze, TILE_RATE) */
export const RV_TILE = frozen({ maxZoom: 7, scheme: 2, smooth: 1, snow: 1, quad: true });
/** Abdeckungskarte (wo es Radar gibt): Zoom der Abfrage */
export const RV_COVERAGE_ZOOM = 6;
/** Kacheln (512 px), die der eigene Server für die weit herausgezoomte Karte vorhält (cloudflare/europa.js, js/europe-tiles.js):
 *  je Zoomstufe der großen Kachel von x0, y0 bis x1, y1 – Europa bei Kartenzoom 3 bis 6 (ab 7 zeigt die Karte in Deutschland den DWD) */
export const EUROPE_TILES = frozen({
  url: './zugang/kachel',
  boxes: { 2: { x0: 1, x1: 2, y0: 1, y1: 1 }, 3: { x0: 3, x1: 4, y0: 2, y1: 3 }, 4: { x0: 7, x1: 9, y0: 4, y1: 6 }, 5: { x0: 14, x1: 19, y0: 8, y1: 12 } },
});
/** Abrufgrenze je Kachel-Server (js/radar-tiles.js): RainViewer erlaubt 100 Abrufe je IP und Minute
 *  (rainviewer.com/api/transition-faq.html); etwas darunter bleiben, Rest für Bildliste und Abdeckung.
 *  reserve: so viele davon nur für Kacheln, die die Karte gerade zeigt (Vorladen und Hochrechnung warten dann).
 *  answer: so viele davon lässt auch der Film im Voraus („grob zuerst“) frei – so viele braucht „Regen in X Minuten“ für
 *  einen Ort (4 Bilder × 4 Kacheln und die Abdeckung), sonst steht dort bis zu einer Minute „wird berechnet“.
 *  Nach HTTP 429 pausiert die App die Kacheln dieses Servers pauseS Sekunden. Wartende Abrufe sehen spätestens alle
 *  recheckMs nach, ob ihre Kachel noch gebraucht wird (sonst verfallen sie, js/radar-tiles.js: want). */
export const TILE_RATE = frozen({ perMin: 90, reserve: 20, answer: 17, pauseS: 60, recheckMs: 1000 });
/** Eigener Speicher für geladene Radarkacheln (Cache-Speicher des Browsers, js/radar-tiles.js): ein Treffer zählt nicht
 *  für die Abrufgrenze. Bilder, die aus der Bildliste gefallen sind, werden gelöscht; höchstens max Kacheln (je 13–40 KB) */
export const TILE_STORE = frozen({ name: 'rr-radar-tiles', max: 600 });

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
  dwdFrames: 120,        // Bilder einer Bright-Sky-Radarantwort
  dwdB64: 4000000,       // Länge eines gepackten Bildes (Base64)
});
