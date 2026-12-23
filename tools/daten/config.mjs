// Einstellungen der Datenläufe (.github/workflows/daten.yml → tools/daten/run.mjs). Die Läufe holen DWD-Daten,
// bereiten sie auf und legen sie im Zweig „data“ dieses Repos ab; die App kann sie von dort laden
// (raw.githubusercontent.com). Gebiete und Quellen-Adressen kommen aus js/config/, damit App und Läufe dieselben nutzen.

export const DATEN = Object.freeze({
  /** Satellitenbild (dieselbe WMS-Ebene wie die App, js/config/sources.js: SAT) als Kacheln 256 × 256 in Web-Mercator */
  sat: Object.freeze({
    /** Zoomstufen über das ganze Satellitengebiet (SAT.area) … */
    zoomsAll: Object.freeze([2, 3, 4, 5]),
    /** … und feinere nur über Mitteleuropa (Grad); feiner als Zoom 7 hat das 1-km-Bild nichts mehr zu zeigen */
    zoomsFine: Object.freeze([6, 7]),
    fineArea: Object.freeze({ w: 0, e: 22, s: 44, n: 58 }),
    parallel: 4,       // gleichzeitige Abrufe beim Geodienst
    tries: 4,
    logEvery: 60,      // Fortschritt im Protokoll alle so viele Kacheln
    timeoutMs: 30000,
    minBytes: 500,     // kleinere Antworten sind keine Bilder (Fehlermeldung des Geodienstes)
    staleH: 9,         // neuestes Bild älter: Lauf schlägt fehl (der DWD liefert alle 3 h, mit 2–3 h Verzug)
  }),
  /** Stationsvorhersage MOSMIX_S (stündlich, alle Stationen in einer Datei) */
  mosmix: Object.freeze({
    url: 'https://opendata.dwd.de/weather/local_forecasts/mos/MOSMIX_S/all_stations/kml/MOSMIX_S_LATEST_240.kmz',
    hours: 72,         // so viele Stunden je Station (App: MOSMIX.endH = 60, dazu Reserve, falls ein Lauf ausfällt)
    back: 2,           // so viele Stunden vor der Ausgabe aus der vorigen behalten (die App braucht die laufende)
    staleH: 4,
  }),
  /** Messwerte der Stationen (DWD „POI“, je Station eine CSV-Datei mit den letzten 25 Stunden, stündlich) */
  obs: Object.freeze({
    url: 'https://opendata.dwd.de/weather/weather_reports/poi/',
    hours: 25,
    parallel: 16,
    tries: 3,
    timeoutMs: 20000,
    staleH: 4,
  }),
  /** Stationen: Gebiet der DWD-Dienste (DWD_AREA) mit diesem Rand (Grad), damit Orte nahe der Grenze Nachbarn finden */
  areaMargin: 0.3,
  /** Stationen je Zelle von 1° × 1° (Datei je Zelle); dazu alle Stationen bis zu so viel Grad außerhalb der Zelle
   *  (≥ 15 km in jede Richtung, MOSMIX.maxKm und STATION.maxKm der App) */
  cellMargin: 0.25,
  tries: 3,
  timeoutMs: 120000,
});
