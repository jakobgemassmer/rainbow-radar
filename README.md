# Rainbow Radar <img src="icons/icon-192.png" alt="" width="56" height="56" align="top">

Wetter-App ohne Tracking und ohne Konto. Als App installierbar und offline nutzbar.

Die App ist privat und nur mit Einladung nutzbar. Der Quelltext ist offen.

## Ansichten

- **Heute:** aktuelles Wetter mit einem Fazit für den Tag, Regen in den nächsten 90 Minuten, 24 Stunden zum Durchwischen und Kacheln für Wind, Sonne, Mond, UV, Luftqualität, Pollen und mehr
- **Vorschau:** 14 Tage mit Diagramm und einem kurzen Satz je Tag, dazu Regenrisiko, Spannen und Einigkeit der Modelle
- **Radar:** Niederschlag und Wolken, 90 Minuten zurück und 90 Minuten voraus. Karte antippen zeigt Wetter und Regenverlauf an dieser Stelle.
- **Klima:** typisches Wetter im Monat (Mittel 1991–2020), Vergleich mit den nächsten 7 Tagen, Werte des letzten vollen Jahres
- **Orte:** Suche, Favoriten und Standort, dazu die Einstellungen

Warnungen kommen amtlich vom DWD (nur Deutschland) und zusätzlich aus der Vorhersage berechnet. Sie stehen in Heute und an den Tagen der Vorschau, die amtlichen auch als Dreieck an den Favoriten; was nur in den Bergen gilt, nennt die Höhe. Ab 1000 px Breite gibt es eine Seitenleiste und eine Übersicht.

## Was Rainbow Radar ausmacht

- **Viele Modelle statt eines:** Ab Tag 3 rechnet die App mit rund 160 Läufen von 5 Wetterdiensten und zeigt, wie einig sie sich sind. Heute und morgen kommen fein aufgelöste Modelle dazu.
- **Regen in X Minuten:** Das Radar wird für den Ort hochgerechnet, in Deutschland und Umgebung mit den Daten des DWD, sonst mit RainViewer.
- **Messwerte aus der Nähe:** In Deutschland gleicht die App die Temperatur mit DWD-Stationen ab.
- **Überall dieselbe Aussage:** Symbol, Text, Risiko und Uhrzeit stammen in allen Ansichten aus derselben Rechnung.
- **Fällt ein Dienst aus,** springt wenn möglich ein anderer ein, und die App sagt es.

Wie die App rechnet, steht in der App unter Einstellungen → Methodik.

## Datenschutz

Keine Tracker, kein Konto. Favoriten, Einstellungen und zwischengespeicherte Wetterdaten bleiben im Browser. Auf dem Server steht nur, welches Gerät eingeladen ist (Prüfwert einer Zufallskennung aus einem technisch erforderlichen Cookie, Einladung, ungefährer Monat der letzten Nutzung).

Das Gerät ruft diese Dienste direkt ab. Sie sehen die IP-Adresse und die Koordinaten des Ortes (auf etwa 10 m gerundet) bzw. den Kartenausschnitt, bei der Ortssuche den Suchbegriff:

- **Open-Meteo** (OpenMeteo GmbH, Schweiz): Wetter, Ensemble, Luftqualität, Klima, Ortssuche; Server-Protokolle bis 90 Tage
- **RainViewer** (MeteoLab Inc., USA): Radarbilder um den Ort und für den Kartenausschnitt
- **OpenStreetMap** (OpenStreetMap Foundation, Großbritannien): Kartenkacheln, Ortsname beim aktuellen Standort und an einer angetippten Stelle der Karte (Nominatim)
- **Deutscher Wetterdienst** (Deutschland): Warnungen (nur Deutschland), Satellitenbilder für den Kartenausschnitt, wenn sie nicht bei GitHub liegen
- **Bright Sky** (Open-Source-Projekt, Server in Deutschland): Messwerte und ersatzweise die Vorhersage des DWD (nur Deutschland), DWD-Radar um den Ort und für den Kartenausschnitt; ohne eigene Datenschutzerklärung, [Serveraufbau öffentlich](https://github.com/jdemaeyer/brightsky-infrastructure)
- **Cloudflare** (Cloudflare Inc., USA): Auslieferung der App und Prüfung der Einladung. Das Radar der Startseite holt der Server bei Bright Sky, ohne IP-Adresse der Gäste. Liegt der Ort in Berlin, kommen Radar und bei „Berlin“ aus der Ortssuche auch die Vorhersage vom Server, der sie tagsüber alle 5 bis 10 Minuten im Voraus holt; er erfährt dabei nur, dass der Ort in Berlin liegt
- **GitHub** (GitHub Inc., USA): aufbereitete DWD-Daten aus dem Zweig `data` (Satellitenbild, Stationsvorhersage, Messwerte), abgefragt nur nach Gebiet (1° × 1°), nicht nach dem genauen Ort

Den Standort fragt die App nur nach Antippen von „Aktueller Standort“, „Mein Standort“ oder „Meinen Standort verwenden“ ab. Tippt man auf die Radarkarte, gehen die Koordinaten dieser Stelle an Open-Meteo und OpenStreetMap (Ortsname). Der Knopf „Daten auf diesem Gerät löschen“ (Einstellungen → Datenschutz) löscht Einstellungen, Favoriten, Datenspeicher, Radar- und Satellitenbilder, App-Dateien und Service Worker von Rainbow Radar und meldet das Gerät ab. Dort steht auch die vollständige Datenschutzerklärung.

## Datenquellen

| Zweck | Quelle |
|---|---|
| Vorhersage, Ensemble, Feinmodelle, Ortssuche, Wettermodelle, Wolken nachts und außerhalb Europas | [Open-Meteo](https://open-meteo.com/) (CC BY 4.0, von der App aufbereitet); Modelldaten u. a. von DWD, ECMWF, NOAA, ECCC (Kanada), Météo-France, UK Met Office, JMA, KNMI, DMI, MeteoSchweiz und MET Norway; Ortssuche mit Daten von [GeoNames](https://www.geonames.org/) (CC BY 4.0) |
| Klima (1991–2020, letztes Jahr), Meerestemperatur | [Open-Meteo Historical Weather](https://open-meteo.com/en/docs/historical-weather-api) (ERA5-Reanalyse von Copernicus C3S/ECMWF), [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) (Meerestemperatur erst ab 2023) |
| Luftqualität, Pollen | [Open-Meteo Air Quality](https://open-meteo.com/en/docs/air-quality-api) (Copernicus CAMS); Pollenstufen nach den Belastungsklassen von [MeteoSchweiz](https://www.meteoschweiz.admin.ch/) |
| Radar in Deutschland und Umgebung, mit Hochrechnung | [Deutscher Wetterdienst](https://www.dwd.de/) über [Bright Sky](https://brightsky.dev/) |
| Radar weltweit, Regen oder Schnee | [RainViewer](https://www.rainviewer.com/api.html) |
| Wolken (Satellitenbild Meteosat, Europa) | [Deutscher Wetterdienst](https://www.dwd.de/) (Geodienst, Open Data), als Kacheln im Zweig `data`, sonst direkt vom Geodienst; Satellitendaten von EUMETSAT |
| Höhen rund um den Ort (Bild der Sichtweite-Kachel) | [Open-Meteo Elevation](https://open-meteo.com/en/docs/elevation-api) (Copernicus DEM) |
| Lage der Städte auf der Radarkarte und für das Bild der Sichtweite-Kachel | [GeoNames](https://www.geonames.org/) (CC BY 4.0) |
| Karte, Ortsname beim Standort | [OpenStreetMap](https://www.openstreetmap.org/copyright)-Mitwirkende ([Nominatim](https://nominatim.org/)), [Leaflet](https://leafletjs.com/) |
| Amtliche Warnungen, Messwerte (Sonnenschein, Temperatur), Stationsvorhersage | [Deutscher Wetterdienst](https://www.dwd.de/), Messwerte über [Bright Sky](https://brightsky.dev/), Stationsvorhersage aus dem Zweig `data`; jeweils das andere als Ersatz (nur Deutschland) |

Höhendaten: Copernicus DEM, © DLR e. V. 2010 bis 2014 und © Airbus Defence and Space GmbH 2014 bis 2018, bereitgestellt im Rahmen von Copernicus durch die Europäische Union und die ESA; alle Rechte vorbehalten. Enthält veränderte Informationen der Copernicus-Dienste (CAMS, C3S, Marine). Weder die Europäische Kommission noch das ECMWF haften für die Nutzung dieser Informationen. Daten des Deutschen Wetterdienstes unter [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.de), von der App aufbereitet (Quelle: Deutscher Wetterdienst; Radar: „Datenbasis: Deutscher Wetterdienst, Rasterdaten bildlich wiedergegeben“; Wolken: „Deutscher Wetterdienst, enthält veränderte Meteosat-Daten von EUMETSAT“ mit Jahr). Auf der Karte stehen OpenStreetMap, Deutscher Wetterdienst, EUMETSAT, RainViewer und Open-Meteo.com ausgeschrieben mit Link, sobald ihre Daten zu sehen sind; Lizenzen und Änderungen hinter dem Infoknopf.

## Entwicklung

JavaScript-Module ohne Framework und API-Key. Versionen der Werkzeuge stehen in `.github/workflows/tests.yml`. Die App liegt in `js/`, alle einstellbaren Werte in `js/config/`, die Gestaltung in `css/`. Den Zugang mit Einladung regelt ein Cloudflare Worker in `cloudflare/`.

```
npm test             # Node-Tests, ohne Installation
node tests/e2e.cjs   # Browser-Tests, brauchen playwright
npx eslint .         # Code-Regeln, brauchen eslint und globals
```

## Lizenz

[GNU AGPL v3](LICENSE)
