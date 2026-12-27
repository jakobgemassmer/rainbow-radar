# Rainbow Radar <img src="icons/icon-192.png" alt="" width="56" height="56" align="top">

Wetter-Web-App ohne Framework, eigenen Server oder API-Key – als PWA installierbar, ohne Tracking.

**App öffnen:** https://jakobgemassmer.github.io/rainbow-radar/

## Funktionen

- **Erster Start:** Deutschlandkarte mit laufendem Radar, von dort über den Standort oder die Suche nach „Heute“
- **Heute:** aktuelles Wetter mit Fazit für den ganzen Tag (ab Sonnenuntergang mit einem Blick auf morgen; waagerecht darüber wischen zeigt die nächsten 24 Stunden, ebenso Antippen einer Stunde in der Leiste), Information zu Regen/Schnee in nächsten 90 Minuten, Stundenansicht für 24 Stunden, Diagramm mit Temperatur und Niederschlag (leicht, mittel, stark) über denselben Zeitraum wie die Zeitleiste im Kopf, Sonnenbogen mit Sonnenschein, Wind, Detailkacheln zu Niederschlag, UV, Luftqualität, Sichtweite, Pollen (nur Europa) und Mond (Antippen zeigt einen ganzen Umlauf); Luftfeuchtigkeit, Luftdruck und alles Ausgeblendete stehen als Zeilen unter „Weitere Werte“; die ersten vier Kacheln sind breit (auf Tablet und Computer stehen sie in gleich hohen Reihen zu zweit und zu viert), kleine drehen sich beim Antippen um und zeigen den Verlauf; Kacheln gedrückt halten, um sie zu verschieben oder auszublenden; Antippen des Ortsnamens öffnet die Favoriten
- **Vorschau:** 14 Tage mit Diagramm und einer Zeile je Tag (Antippen zeigt die Tagesabschnitte); Niederschlagsrisiko, Spannen und Einigkeit aus rund 160 Ensemble-Läufen von 5 Wetterdiensten
- **Radar:** Niederschlag der letzten 90 Minuten und Hochrechnung für die nächsten 90 Minuten (in Deutschland und Umgebung vom DWD, sonst eigene), lädt neue Radarbilder automatisch nach, „Morgen“-Modus aus dem Wettermodell, Wolken aus dem Satellitenbild, Infoknopf mit Farben und Mengen (mm/h); Antippen der Karte zeigt Wetter und Regenverlauf an dieser Stelle (in Stadtnähe rastet es auf die Stadt ein)
- **Klima:** typisches Wetter im aktuellen Monat mit Vergleich der nächsten 7 Tage, Klimadiagramm und Klimatabelle (Temperatur, Tage mit Regen und Schnee, Sonnenstunden und Wassertemperatur) – Mittel 1991–2020 sowie das letzte volle Jahr
- **Warnungen:** amtlich vom DWD (nur Deutschland) und aus der Vorhersage berechnet
- **Orte:** Suche, Favoriten mit dem Himmel des jeweiligen Orts, GPS-Standort; oben rechts (und ganz unten in „Heute“) die Einstellungen (Modus, Einheiten, Pollen, Methodik, Quellen, Datenschutz) und „Gesten ausprobieren“: vier Übungen an echten Teilen der App, ohne etwas zu verstellen
- **Tablet quer und Computer (ab 1000 px Breite):** Seitenleiste mit Favoriten, Übersicht mit Radarkarte und 14 Tagen auf einem Blick
- **Allgemein:** Erscheinungsbild wählbar, bis zu drei Pollenarten für die Pollen-Kachel wählbar, Einheiten einstellbar, offline nutzbar
- **Bewegung:** Startbild (nur beim allerersten Öffnen) und Ziehen zum Aktualisieren mit dem Regenbogen des Logos (`js/rainbow.js`), Diagramm und Favoritenliste bauen sich je Ort und Sitzung einmal auf (`js/stage.js`); „Bewegung reduzieren“ schaltet das ab

## Methodik

- **Heute**
  - *Wetter und Stunden:* das fein aufgelöste Wettermodell, das Open-Meteo für den Ort wählt.
  - *Bewölkung:* fünf Stufen nach der Bewölkung in Prozent, überall gleich: unter 12 % sonnig, ab 12 % heiter, ab 30 % wolkig, ab 60 % stark bewölkt, ab 85 % bedeckt (nachts klar und meist klar). Hohe Schleierwolken, durch die die Sonne scheint, zählen halb, wie bei der [effektiven Bewölkung des DWD](https://www.dwd.de/DE/leistungen/met_verfahren_mosmix/faq/elemente_neff.html).
  - *Regen in X Minuten:* Radar-Hochrechnung im Umkreis von 2 km, ab 50 Minuten zusammen mit dem Wettermodell.
  - *Regen, an allen Tagen nach einer Regel:* Ab 50 % Risiko zeigt die App Regensymbol und Menge, darunter keins von beidem. Das Risiko einer Stunde ist der Anteil der Rechnungen mit mind. 0,1 mm, das von Tagesabschnitt und Tag (6 bis 24 Uhr) der Anteil mit mind. 1 mm, nie kleiner als das der höchsten Stunde. Die Menge ist das Mittel aller Rechnungen. Ist nur der Zeitpunkt offen, regnet es in den wahrscheinlichsten Stunden. In den nächsten 90 Minuten hat das Radar Vorrang.
  - *Heute gilt ab jetzt:* Symbol, Text, Risiko und große Mengenangabe nennen nur, was noch kommt, ebenso der laufende Tagesabschnitt. Was schon fiel, steht als „Bisher“ darunter.
  - *Tagessymbol, Fazit, Tageszeile und Tagesdetail* sagen dasselbe, weil alle dieselbe Aussage abfragen (`js/day-story.js`, das Symbol aus `js/days.js`): Regen, Schnee, Schauer oder Gewitter und jede Stufe der Bewölkung heißen überall so, wie es das Symbol zeigt. Der Himmel zählt nur aus den hellen, trockenen Stunden, Regen aus allen, auch am Abend. Kommt noch Regen, nennt ihn das Fazit, auch einen kurzen Schauer.
  - *Was ein Tag bringt:* Gewitter und gefrierender Regen zählen ab einer Stunde und stehen mit eigener Tageszeit da („Ganztags Regen, nachmittags Gewitter“, „morgens Glatteis“, bei wenig „Glätte“), ebenso der Wechsel von Regen zu Schnee („Regen, abends Schnee“). Bringt eine Stunde starken Regen oder Schneefall, zeigt das Symbol mindestens „Regen“ bzw. „Schneefall“, und der Text sagt „teils stark“. „Ab …“ nennt die Tageszeit der ersten nassen Stunde. Ohne Regensymbol heißt es ab 20 % Risiko „meist trocken“, ab 40 % „Schauer möglich“.
  - *Frost, Dauerfrost, Hitze und warme Nacht* gelten für die gerundete Temperatur, die daneben steht. Böen nennt das Fazit ab 50 km/h, ab 65 km/h (Hinweis „Sturmböen“) vor allem Übrigen.
  - *Rechnungen für heute und morgen:* zu 50 % die Läufe der Ensembles, zu 50 % fein aufgelöste Modelle (1–5 km; Europa, Nordamerika, Japan). Zeigen diese labile Luft oder Blitzgefahr, wird aus dem Regensymbol ein Gewitter; ab 30 % Regenrisiko heißt es „Gewitter möglich“.
  - *Sonnenstunden* passen zur Bewölkung: Open-Meteo zählt sie nach der Strahlung und liegt oft zu hoch. Bei 85 % Wolken zählt höchstens eine halbe Stunde Sonne je Stunde, mit Regen höchstens 10 Minuten.
  - *Regen oder Schnee* folgt der angezeigten Temperatur, auch wenn Messung oder Stationsvorhersage sie verschieben. Unter −2 °C zeigt die App keinen Regen (außer gefrierendem), ab 3 °C keinen Schnee. Sind mehr als 20 und weniger als 80 % der Menge Schnee, heißt es „Schneeregen“, am Tag „Regen und Schnee“.
  - *Wörter für Regen und Schnee* nach der Menge je Stunde: „Nieselregen“ bis 0,2 mm, darüber „Leichter Regen“, „Regen“ ab 2,5 mm, „Starker Regen“ ab 7,6 mm, „Leichter Schneefall“ unter 1 mm, „Starker Schneefall“ ab 4 mm Schmelzwasser. Abschnitt und Tag: Mittel der Regenstunden entscheidet zwischen „Nieselregen“ und „Leichter Regen“. Fallen von 6 bis 24 Uhr mind. 10 mm in mind. 10 Stunden (heute zählen die vergangenen mit), heißt der Tag „Dauerregen“ bzw. „Anhaltender Schneefall“, ab 25 mm mit dunkler Wolke.
  - *Schauer mit Sonne im Symbol* zeigen Tage und Tagesabschnitte ab einem Drittel der möglichen Sonnenstunden.
  - *Temperatur (nur Deutschland, mit DWD-Station in der Nähe und auf ähnlicher Höhe):* die nächsten 36 Stunden zu 80 % aus ihrer Stationsvorhersage (MOSMIX), bis 60 Stunden auslaufend; ihre aktuelle Messung gleicht die nächsten 6 Stunden an.
  - *Vergangene Stunden von heute:* Sonne, Wolken und Regen gemessen an DWD-Stationen in der Nähe (nur Deutschland). *Luftqualität und Pollen:* Copernicus CAMS (Pollen nur Europa).
  - *Wenn Open-Meteo ausfällt (nur Deutschland):* Ist die gespeicherte Vorhersage älter als 12 Stunden oder fehlt sie, zeigt die App nach 6 Sekunden ohne Antwort (bei einem Fehler sofort) die Stationsvorhersage des DWD (MOSMIX, über Bright Sky): rund 10 Tage, ohne UV-Index, als „Vereinfacht“ gekennzeichnet.
- **Vorschau:** Heute und morgen wie „Heute“. Ab Tag 3 aus Ensembles von 5 Wetterdiensten (ECMWF, DWD, NOAA, Kanada, UK Met Office), zusammen 161 Läufe; jeder Dienst zählt gleich viel. Die Temperatur geht in den 12 Stunden davor gleitend dorthin über.
  - *Temperatur:* gewichteter Median der Läufe; die Spanne umfasst die mittleren 80 %.
  - *Niederschlag:* dieselbe Regel wie heute und morgen, aus allen Läufen. Weil der Zeitpunkt so weit voraus offen ist, bekommen die Regenstunden zusammen das Mittel für den ganzen Tag. Ist keine einzelne Stunde für sich wahrscheinlich, heißt es „Eher ab mittags Regen“ und im Tagesdetail „Uhrzeit unsicher“. Die Spanne nennt die Menge, falls es regnet.
  - *Einigkeit (●●● bis ●○○):* Temperatur bis 3 °C Spanne einig, ab 6 °C uneinig; ein Regenrisiko zwischen 25 und 75 % senkt das Urteil. An Regentagen zählt auch die Menge, wenn sie mind. 5 mm auseinanderliegt: ab dem 3-Fachen höchstens „weitgehend einig“, ab dem 5-Fachen eine Stufe schlechter.
  - *Böen* ab Tag 6 nur gerundet („~70“): Nach sieben Tagen liegen sie im Mittel 16 km/h daneben.
  - *Ohne Ensemble:* dieselbe Rechnung aus 7 einzelnen Wettermodellen, Regen nur, wo mindestens 4 so weit reichen.
- **Radar:** letzte 90 Minuten gemessen, nächste 90 Minuten hochgerechnet (ab 50 Minuten „unsicher“). „Morgen“ zeigt ein einzelnes Wettermodell; die Stundenleiste mischt viele und kann abweichen.
  - *Deutschland und Umgebung:* Radar und Hochrechnung des DWD (über Bright Sky), alle 5 Minuten, 1 km genau; auf der Karte ab Zoomstufe 7 (beim Herauszoomen bis 6).
  - *Übrige Welt:* RainViewer, alle 10 Minuten; die App schiebt das neueste Bild in Zugrichtung weiter.
  - *Am Rand des DWD-Gebiets* gehen beide über 30 km ineinander über. Regen oder Schnee erkennt überall RainViewer.
  - *Ist der DWD-Radar nicht erreichbar,* zeigt die Karte RainViewer und daneben „DWD-Radar nicht erreichbar“.
  - *Farben:* Hell-, Mittel-, Dunkelblau = leichter Regen, Regen, starker Regen; Violett = Schnee; Gelb = Gewitterkern. Blasses Blau-Lila = Niesel, blasses Rosa-Lila = Griesel: unter etwa 0,2 mm/h, zählt nicht als Regen. Die Legende zeigt je vier Stufen, das Infoblatt (ⓘ) alle Farben mit Mengen.
  - *Graue Balken:* Das Radar sieht dort etwas, das am Ort nicht als Regen zählt, etwa bei wolkenlosem Himmel.
  - *Ortsschild und Blase* zeigen Temperatur, Wetter und Regensatz aus derselben Rechnung wie „Heute“ (`js/place-weather.js`).
  - *Wolken:* Meteosat-Bild des DWD (alle 3 Stunden, Europa), mit dem Höhenwind an 9 Punkten weitergeschoben. Nachts zählt das Wettermodell mit (zu 70 %, der stärkere Wert gilt); ab +60 Minuten geht das Bild bis +90 Minuten ganz ins Wettermodell über. Bei „Morgen“, außerhalb Europas oder ohne Bild nur das Wettermodell.
- **Sichtweite:** Die Landschaft in der Kachel richtet sich nach dem Ort: Großstadt nach der Städteliste, Küste und Berge nach den Höhen im Umkreis von 10 km (Open-Meteo, Copernicus DEM; je Ort nur einmal abgefragt), sonst Dorf und Wald.
- **Klima:** Mittel 1991–2020 und letztes volles Jahr aus der ERA5-Reanalyse (Copernicus C3S/ECMWF), Meerestemperatur aus Open-Meteo Marine (ab 2023).
- **Warnungen:** amtlich vom DWD (nur Deutschland), dazu aus der Vorhersage berechnete, als nicht amtlich markierte Hinweise. Glatteis gilt erst ab 0,2 mm gefrierendem Regen je Stunde als „Schwer“; warnt der DWD in Deutschland nicht vor Glätte, bleibt es bei „Markant“.

## Datenschutz

Keine Tracker, keine Cookies, kein Konto, kein eigener Server. Favoriten, Einstellungen und zwischengespeicherte Wetterdaten bleiben im Browser.

Das Gerät ruft diese Dienste direkt ab. Sie sehen die IP-Adresse und die Koordinaten des Ortes (auf etwa 10 m gerundet) bzw. den Kartenausschnitt, bei der Ortssuche den Suchbegriff:

- **Open-Meteo** (OpenMeteo GmbH, Schweiz): Wetter, Ensemble, Luftqualität, Klima, Ortssuche; Server-Protokolle bis 90 Tage
- **RainViewer** (MeteoLab Inc., USA): Radarbilder um den Ort und für den Kartenausschnitt
- **OpenStreetMap** (OpenStreetMap Foundation, Großbritannien): Kartenkacheln, Ortsname beim aktuellen Standort und an einer angetippten Stelle der Karte (Nominatim)
- **Deutscher Wetterdienst** (Deutschland): Warnungen (nur Deutschland), Satellitenbilder für den Kartenausschnitt, wenn sie nicht bei GitHub liegen
- **Bright Sky** (Open-Source-Projekt, Server in Deutschland): Messwerte und ersatzweise die Vorhersage des DWD (nur Deutschland), DWD-Radar um den Ort und für den Kartenausschnitt; ohne eigene Datenschutzerklärung, [Serveraufbau öffentlich](https://github.com/jdemaeyer/brightsky-infrastructure)
- **GitHub** (GitHub Inc., USA): Auslieferung der App; aufbereitete DWD-Daten aus dem Zweig `data` (Satellitenbild, Stationsvorhersage, Messwerte), abgefragt nur nach Gebiet (1° × 1°), nicht nach dem genauen Ort

Den Standort fragt die App nur nach Antippen von „Aktueller Standort“, „Mein Standort“ oder „Meinen Standort verwenden“ ab. Tippt man auf die Radarkarte, gehen die Koordinaten dieser Stelle an Open-Meteo und OpenStreetMap (Ortsname). Der Knopf „Daten auf diesem Gerät löschen“ (Orte → Einstellungen → Datenschutz) löscht Einstellungen, Favoriten, Datenspeicher, Radar- und Satellitenbilder, App-Dateien und Service Worker. Dort steht auch die vollständige Datenschutzerklärung mit Widerspruchsrecht. Kontakt über GitHub: öffentlich als [Issue](https://github.com/jakobgemassmer/rainbow-radar/issues) oder [vertraulich](https://github.com/jakobgemassmer/rainbow-radar/security/advisories/new).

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

## Struktur

| Ordner | Inhalt |
|---|---|
| `js/` | App (ES-Module), Einstieg `js/app.js`; Ansichten `ui-*.js`, Radarkarte `radar.js` und `radar-*.js`, Zusatzdaten zur Vorhersage `extras.js`, Vorladen `prefetch.js`, Zweig `data` `daten.js`; alle Dateien stehen in `js/files.js` |
| `js/config/` | Alle einstellbaren Werte an einer Stelle: fachliche Schwellen (`thresholds.js`), Datenquellen (`sources.js`), Zeiten (`timing.js`), Anzeige (`display.js`), Farben (`palette.js`), Abstimmung von Hochrechnung und Modellbild (`tuning.js`) |
| `css/`, `icons/` | Gestaltung (Farben, Radien, Laufzeiten in `css/tokens.css` – Maße und Laufzeiten, die auch das JavaScript braucht, stehen nur dort und werden über `js/css-vars.js` gelesen) und App-Symbole |
| `vendor/` | Leaflet (eingebunden, eigene Lizenz) |
| `tests/` | Tests mit simulierten Daten: `npm test` (Node, alle zugleich), `node tests/e2e.cjs` (Browser; mit `E2E_PART=1/3` nur ein Drittel, mit `E2E_BROWSER=webkit` ein Kurztest in der Technik von Safari), `npx eslint .` (Regeln in `eslint.config.mjs`) |
| `tools/daten/` | Datenläufe: Satellitenbild als Kacheln, DWD-Stationsvorhersage (MOSMIX) und Messwerte der Stationen, aufbereitet für den Zweig `data` |
| `tools/` | Wartungs-Check (auch: Ist der Zweig `data` aktuell?), Leaflet-Update, Logo-Erzeugung, Vorschaubild für geteilte Links, DWD-Radargebiet (`dwd-coverage.py`), Städte zum Antippen auf der Radarkarte (`build-cities.py`), Testabdeckung der Node-Tests als Tabelle im CI-Job-Summary (`coverage.mjs`), Seite für GitHub Pages (`build-site.mjs`: JavaScript gebündelt und minimiert, die App startet mit 3 statt rund 90 Dateien; der Quelltext läuft auch ohne diesen Schritt – die E2E-Tests prüfen in CI genau diesen Stand) |

## Wartung

Eine GitHub-Action (`.github/workflows/wartung.yml`) prüft wöchentlich, ob alle Datenquellen noch wie erwartet antworten und ob es Updates oder Sicherheitslücken gibt. Befunde erscheinen als Issue mit dem Label `wartung`. Eine neue Leaflet-Version kommt als Pull Request.

Die Action „Daten“ (`.github/workflows/daten.yml`) holt alle 15 Minuten neue DWD-Werte (Satellitenbild alle 3 Stunden, MOSMIX und Messwerte stündlich), bereitet sie mit `tools/daten/run.mjs` auf und legt sie im Zweig `data` ab – immer nur den neuesten Stand, ohne Verlauf. Die App lädt MOSMIX und das Satellitenbild zuerst von dort (sonst von Bright Sky bzw. vom DWD-Geodienst) und die Messwerte, wenn Bright Sky ausfällt.

## Lizenz und Urheber

**Rainbow Radar** · © Jakob Gemassmer · [GNU AGPL v3](LICENSE)
