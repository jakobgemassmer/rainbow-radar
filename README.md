# Rainbow Radar <img src="icons/icon-192.png" alt="" width="56" height="56" align="top">

Wetter-Web-App ohne Framework, Build-Schritt oder API-Key – als PWA installierbar, ohne Tracking.

**App öffnen:** https://jakobgemassmer.github.io/rainbow-radar/

## Funktionen

- **Heute:** aktuelles Wetter, Information zu Regen/Schnee in nächsten 90 Minuten, Stundenansicht für 24 Stunden, Sonnenbogen mit Sonnenschein, Wind, Detailkacheln zu Luftfeuchtigkeit, UV, Luftqualität und Pollen (nur Europa), Niederschlag und Luftdruck
- **Vorschau:** 14 Tage mit Diagramm und Tagesabschnitten; Niederschlagsrisiko, Spannen und Einigkeit aus rund 160 Ensemble-Läufen von 5 Wetterdiensten (siehe [Methodik](#methodik))
- **Radar:** Niederschlag der letzten 90 Minuten, eigene Hochrechnung für die nächsten 90 Minuten, lädt neue Radarbilder automatisch nach, „Morgen“-Modus aus dem Wettermodell
- **Klima:** typisches Wetter im aktuellen Monat mit Vergleich der nächsten 7 Tage, Klimadiagramm und Klimatabelle (Temperatur, Tage mit Regen und Schnee, Sonnenstunden und Wassertemperatur) – Mittel 1991–2020 sowie das letzte volle Jahr
- **Warnungen:** amtlich vom DWD (nur Deutschland) und aus der Vorhersage berechnet
- **Orte:** Suche, Favoriten, GPS-Standort
- **Allgemein:** Erscheinungsbild wählbar, bis zu drei Pollenarten für die Pollen-Kachel wählbar, Einheiten einstellbar, offline nutzbar

## Methodik

- **Heute:** Aktuelles Wetter und Stundenverlauf kommen aus dem fein aufgelösten Wettermodell, das Open-Meteo für den Ort wählt. „Regen in X Minuten“ beruht auf der Radar-Hochrechnung im Umkreis von 2 km. Ab 50 Minuten zählt auch das Wettermodell mit. Liegt eine DWD-Station nah und auf ähnlicher Höhe, gleicht die App die nächsten 6 Stunden an deren aktuelle Temperatur an. Sonnenschein der vergangenen Stunden ist an DWD-Stationen gemessen (beides nur Deutschland). Luftqualität und Pollen stammen aus dem Copernicus-Dienst CAMS (Pollen nur Europa).
- **Vorschau:** Heute und morgen wie in der Ansicht „Heute“. Ab Tag 3 kommt die Vorschau aus Ensembles: 5 Wetterdienste (ECMWF, DWD, NOAA, Kanada, UK Met Office) rechnen ihre Vorhersage je 18- bis 51-mal mit leicht veränderten Startwerten, zusammen 161 Läufe. Jeder Dienst zählt gleich viel.
  - *Temperatur:* Gewichteter Median der Läufe. Die Spanne umfasst die mittleren 80 %.
  - *Niederschlag:* Das Risiko ist der Anteil der Läufe mit mind. 1 mm. Symbol und Tropfen erscheinen erst ab 40 %. Die Menge ist der Median der Läufe mit Niederschlag.
  - *Einigkeit (●●● bis ●○○):* hängt von der Temperaturspanne ab und davon, ob die Läufe beim Niederschlag gespalten sind.
  - *Ohne Ensemble* (Dienst nicht erreichbar): Temperatur als Median aus 7 einzelnen Wettermodellen.
- **Radar:** Gezeigt werden die letzten 90 Minuten gemessene Radarbilder und eine Hochrechnung für die nächsten 90 Minuten. Ab 50 Minuten heißt sie „Prognose · unsicher“. „Morgen“ zeigt das Wettermodell.
  - *Deutschland und Umgebung:* Die Bilder kommen vom Deutschen Wetterdienst (Radarkomposit RV über [Bright Sky](https://brightsky.dev/docs/#/operations/getRadar)), alle 5 Minuten und auf 1 km genau. Auch leichter Niesel ist zu sehen. Die Hochrechnung ist hier die Vorhersage des DWD (bis +2 h). „Regen in X Minuten“ nutzt sie immer, die Karte ab Zoomstufe 7. Geladen wird der Kartenausschnitt mit einem Sechstel Rand je Seite, sodass leichtes Verschieben und Zoomen nichts nachlädt; danach nur die neuen Bilder.
  - *Übrige Welt:* Die Bilder kommen von RainViewer, alle 10 Minuten. Für die Hochrechnung schätzt die App die Zugrichtung aus den älteren Bildern und schiebt das neueste Bild weiter.
  - *Am Rand des DWD-Gebiets* gehen beide über 30 km ineinander über. Gemischt wird die Regenstärke, nicht die Farbe. Ob es regnet oder schneit, zeigt überall RainViewer. Das DWD-Gebiet (`js/dwd-coverage.js`) erzeugt `tools/dwd-coverage.py` aus 48 Stunden Radarkomposit.
  - *Vergleich der Hochrechnungen* (17.12.2026, 54 Läufe, flächiger Winterregen, Treffer ab 0,2 mm/h als CSI): nach 10 min DWD 0,75 / eigene 0,69, nach 30 min 0,51 / 0,47, nach 60 min 0,35 / 0,35, nach 120 min 0,23 / 0,21 (Beibehalten des letzten Bildes: 0,59 / 0,39 / 0,25 / 0,08). „Regen in 60 min“ am Ort: erkannt 60 % / 55 %, Fehlalarme 36 % / 38 %. Für Schauer und Gewitter steht der Vergleich noch aus (Sommer).
- **Klima:** Die Mittelwerte 1991–2020 und das letzte volle Jahr stammen aus der ERA5-Reanalyse von Copernicus/ECMWF. Die Meerestemperatur stammt aus Open-Meteo Marine (erst ab 2023).
- **Warnungen:** Amtlich vom DWD (nur Deutschland). Dazu kommen aus der Vorhersage berechnete Hinweise, die als nicht amtlich markiert sind.

**Kontingent:** Open-Meteo zählt jeden Ensemble-Lauf wie ein eigenes Modell (rund 32 Abrufe je Ort). Darum wird das Ensemble nur für die obersten 2 Favoriten vorgeladen; Schwellen und Schalter stehen in `js/config/thresholds.js` (`ENSEMBLE`).

## Datenschutz

Keine Tracker, keine Cookies, kein Konto, kein eigener Server. Favoriten, Einstellungen und zwischengespeicherte Wetterdaten bleiben im Browser.

Das Gerät ruft die Datendienste direkt ab. Sie sehen dabei die IP-Adresse und die Koordinaten des gewählten Ortes (auf etwa 10 m gerundet) bzw. den Kartenausschnitt, bei der Ortssuche den Suchbegriff:

- **Open-Meteo** (OpenMeteo GmbH, Schweiz): Wetter, Ensemble, Luftqualität, Klima, Ortssuche; Server-Protokolle bis 90 Tage
- **RainViewer** (MeteoLab Inc., USA): Radarbilder des Kartenausschnitts bzw. der Umgebung des Ortes
- **OpenStreetMap** (OpenStreetMap Foundation, Großbritannien): Kartenkacheln, Ortsname beim aktuellen Standort (Nominatim)
- **Deutscher Wetterdienst** (Deutschland): amtliche Warnungen, nur für Orte in Deutschland
- **Bright Sky** (Open-Source-Projekt, Server in Deutschland): Messwerte des DWD (Sonnenschein, Temperatur), nur für Orte in Deutschland, und Radarbilder des DWD für den Kartenausschnitt bzw. ein Gebiet von etwa 120 km um den Ort (Deutschland und Umgebung); ohne eigene Datenschutzerklärung, [Aufbau des Servers öffentlich](https://github.com/jdemaeyer/brightsky-infrastructure)
- **GitHub Pages** (GitHub Inc., USA): Auslieferung der App

Den Standort fragt die App nur nach Antippen von „Aktueller Standort“ ab. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO; die Speicherung im Browser ist für die Funktionen technisch erforderlich (§ 25 Abs. 2 TDDDG). Jeder Dienst ist für seine Verarbeitung selbst verantwortlich; Open-Meteo löscht Server-Protokolle nach 90 Tagen.

Alle Daten auf dem Gerät löscht der Knopf „Daten auf diesem Gerät löschen“ (Orte → Info → Datenschutz): Einstellungen, Favoriten, Datenspeicher, App-Dateien und Service Worker. Die vollständige Datenschutzerklärung mit Widerspruchsrecht steht ebenfalls dort. Kontakt über GitHub: öffentlich als [Issue](https://github.com/jakobgemassmer/rainbow-radar/issues) oder [vertraulich](https://github.com/jakobgemassmer/rainbow-radar/security/advisories/new).

## Datenquellen

| Zweck | Quelle |
|---|---|
| Vorhersage, Ensemble, Ortssuche, Wettermodelle, Wolken | [Open-Meteo](https://open-meteo.com/) (CC BY 4.0); Modelldaten von ECMWF, DWD, NOAA, ECCC (Kanada) und UK Met Office |
| Klima (1991–2020, letztes Jahr), Meerestemperatur | [Open-Meteo Historical Weather](https://open-meteo.com/en/docs/historical-weather-api) (ERA5-Reanalyse von Copernicus/ECMWF), [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) (Meerestemperatur erst ab 2023) |
| Luftqualität, Pollen | [Open-Meteo Air Quality](https://open-meteo.com/en/docs/air-quality-api) (Copernicus CAMS); Pollenstufen nach den Belastungsklassen von [MeteoSchweiz](https://www.meteoschweiz.admin.ch/) |
| Radar in Deutschland und Umgebung, mit Vorhersage | Radarkomposit RV des [Deutschen Wetterdienstes](https://www.dwd.de/) über [Bright Sky](https://brightsky.dev/) |
| Radar weltweit, Regen oder Schnee | [RainViewer](https://www.rainviewer.com/api.html) |
| Karte | [OpenStreetMap](https://www.openstreetmap.org/copyright), [Leaflet](https://leafletjs.com/) |
| Ortsname für GPS | [Nominatim](https://nominatim.org/) |
| Amtliche Warnungen | [Deutscher Wetterdienst](https://www.dwd.de/) |
| Gemessener Sonnenschein, aktuelle Temperatur | DWD-Stationen über [Bright Sky](https://brightsky.dev/) |

Enthält veränderte Informationen der Copernicus-Dienste (CAMS, C3S, Marine). Weder die Europäische Kommission noch das ECMWF haften für die Nutzung dieser Informationen. Daten des Deutschen Wetterdienstes nach der Nutzungsverordnung GeoNutzV bzw. CC BY 4.0 (Quelle: Deutscher Wetterdienst; Radar: „Datenbasis: Deutscher Wetterdienst, Rasterdaten bildlich wiedergegeben“). RainViewer-Daten nach den [API-Bedingungen](https://www.rainviewer.com/api.html) für persönliche und kleine, nicht-kommerzielle Projekte.

## Struktur

| Ordner | Inhalt |
|---|---|
| `js/` | App (ES-Module), Einstieg `js/app.js` |
| `js/config/` | Alle einstellbaren Werte an einer Stelle: fachliche Schwellen (`thresholds.js`), Datenquellen (`sources.js`), Zeiten (`timing.js`), Anzeige (`display.js`), Farben (`palette.js`), Abstimmung von Hochrechnung und Modellbild (`tuning.js`) |
| `css/`, `icons/` | Gestaltung (Farben, Radien, Laufzeiten in `css/tokens.css` – Maße und Laufzeiten, die auch das JavaScript braucht, stehen nur dort und werden über `js/css-vars.js` gelesen) und App-Symbole |
| `vendor/` | Leaflet (eingebunden, eigene Lizenz) |
| `tests/` | Tests mit simulierten Daten |
| `tools/` | Wartungs-Check, Leaflet-Update, Logo-Erzeugung, Vorschaubild für geteilte Links |

## Neue Version veröffentlichen

Die App startet aus dem Offline-Speicher des Service Workers, ohne beim Server nachzufragen. Eine Änderung kommt bei den Nutzern deshalb nur an, wenn `APP_VERSION` in `js/config/sources.js` erhöht wird: Die App fragt beim Start nach der Version, lädt eine neue im Hintergrund und startet einmal neu, sobald sie gerade nicht bedient wird (`js/app-update.js`). Beim Entwickeln im Browser hilft in den Entwicklertools „Update on reload“ bzw. „Bypass for network“ (Application → Service Workers).

## Wartung

Eine GitHub-Action (`.github/workflows/wartung.yml`) prüft wöchentlich, ob alle Datenquellen noch wie erwartet antworten und ob es Updates oder Sicherheitslücken gibt. Befunde erscheinen als Issue mit dem Label `wartung`. Eine neue Leaflet-Version kommt als Pull Request.

## Lizenz und Urheber

**Rainbow Radar** · © 2026 Jakob Gemassmer · [GNU AGPL v3](LICENSE)
