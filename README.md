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

- **Heute:** Aktuelles Wetter und Stundenverlauf kommen aus dem fein aufgelösten Wettermodell, das Open-Meteo für den Ort wählt. „Regen in X Minuten“ beruht auf der Radar-Hochrechnung im Umkreis von 2 km. Ab 50 Minuten zählt auch das Wettermodell mit. Das Regenrisiko für heute und morgen ist zu 50 % der Anteil der Ensemble-Läufe mit Regen und zu 50 % der Anteil fein aufgelöster Modelle (1–5 km, Europa, Nordamerika, Japan). Zeigen diese labile Luft oder Blitzgefahr, erscheint das Gewittersymbol. Liegt eine DWD-Station nah und auf ähnlicher Höhe, gleicht die App die nächsten 6 Stunden an deren aktuelle Temperatur an. Sonnenschein der vergangenen Stunden ist an DWD-Stationen gemessen (beides nur Deutschland). Luftqualität und Pollen stammen aus dem Copernicus-Dienst CAMS (Pollen nur Europa).
- **Vorschau:** Heute und morgen wie in der Ansicht „Heute“. Ab Tag 3 kommt die Vorschau aus Ensembles: 5 Wetterdienste (ECMWF, DWD, NOAA, Kanada, UK Met Office) rechnen ihre Vorhersage je 18- bis 51-mal mit leicht veränderten Startwerten, zusammen 161 Läufe. Jeder Dienst zählt gleich viel. Die Temperatur geht in den 12 Stunden davor gleitend vom Wettermodell zum Median über.
  - *Temperatur:* Gewichteter Median der Läufe. Die Spanne umfasst die mittleren 80 %.
  - *Niederschlag:* Das Risiko ist der Anteil der Läufe mit mind. 1 mm. Symbol und Tropfen erscheinen erst ab 40 %. Die Menge ist der Median der Läufe mit Niederschlag.
  - *Einigkeit (●●● bis ●○○):* hängt von der Temperaturspanne ab und davon, ob die Läufe beim Niederschlag gespalten sind.
  - *Ohne Ensemble* (Dienst nicht erreichbar): Temperatur als Median aus 7 einzelnen Wettermodellen.
- **Radar:** Die letzten 90 Minuten sind gemessene Radarbilder von RainViewer. Für die nächsten 90 Minuten schätzt die App die Zugrichtung aus den älteren Bildern und schiebt das neueste Bild weiter. Ab 50 Minuten heißt das „Prognose · unsicher“. „Morgen“ zeigt das Wettermodell.
- **Klima:** Die Mittelwerte 1991–2020 und das letzte volle Jahr stammen aus der ERA5-Reanalyse von Copernicus C3S/ECMWF. Die Meerestemperatur stammt aus Open-Meteo Marine (erst ab 2023).
- **Warnungen:** Amtlich vom DWD (nur Deutschland). Dazu kommen aus der Vorhersage berechnete Hinweise, die als nicht amtlich markiert sind.

**Kontingent:** Open-Meteo zählt jeden Ensemble-Lauf wie ein eigenes Modell (rund 32 Abrufe je Ort). Darum wird das Ensemble nur für die obersten 2 Favoriten vorgeladen; Schwellen und Schalter stehen in `js/config/thresholds.js` (`ENSEMBLE`, `HIRES`, `BLEND`).

## Datenschutz

Keine Tracker, keine Cookies, kein Konto, kein eigener Server. Favoriten, Einstellungen und zwischengespeicherte Wetterdaten bleiben im Browser.

Das Gerät ruft die Datendienste direkt ab. Sie sehen dabei die IP-Adresse und die Koordinaten des gewählten Ortes (auf etwa 10 m gerundet) bzw. den Kartenausschnitt, bei der Ortssuche den Suchbegriff:

- **Open-Meteo** (OpenMeteo GmbH, Schweiz): Wetter, Ensemble, Luftqualität, Klima, Ortssuche; Server-Protokolle bis 90 Tage
- **RainViewer** (MeteoLab Inc., USA): Radarbilder rund um den gewählten Ort („Regen in X Minuten“) und des Kartenausschnitts
- **OpenStreetMap** (OpenStreetMap Foundation, Großbritannien): Kartenkacheln, Ortsname beim aktuellen Standort (Nominatim)
- **Deutscher Wetterdienst** (Deutschland): amtliche Warnungen, nur für Orte in Deutschland
- **Bright Sky** (Open-Source-Projekt, Server in Deutschland): Messwerte des DWD (Sonnenschein, Temperatur), nur für Orte in Deutschland; ohne eigene Datenschutzerklärung, [Aufbau des Servers öffentlich](https://github.com/jdemaeyer/brightsky-infrastructure)
- **GitHub Pages** (GitHub Inc., USA): Auslieferung der App

Den Standort fragt die App nur nach Antippen von „Aktueller Standort“ ab. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO; die Speicherung im Browser ist für die Funktionen technisch erforderlich (§ 25 Abs. 2 TDDDG). Jeder Dienst ist für seine Verarbeitung selbst verantwortlich; Open-Meteo löscht Server-Protokolle nach 90 Tagen.

Alle Daten auf dem Gerät löscht der Knopf „Daten auf diesem Gerät löschen“ (Orte → Info → Datenschutz): Einstellungen, Favoriten, Datenspeicher, App-Dateien und Service Worker. Die vollständige Datenschutzerklärung mit Widerspruchsrecht steht ebenfalls dort. Kontakt über GitHub: öffentlich als [Issue](https://github.com/jakobgemassmer/rainbow-radar/issues) oder [vertraulich](https://github.com/jakobgemassmer/rainbow-radar/security/advisories/new).

## Datenquellen

| Zweck | Quelle |
|---|---|
| Vorhersage, Ensemble, Feinmodelle, Ortssuche, Wettermodelle, Wolken | [Open-Meteo](https://open-meteo.com/) (CC BY 4.0, von der App aufbereitet); Modelldaten u. a. von DWD, ECMWF, NOAA, ECCC (Kanada), Météo-France, UK Met Office, JMA, KNMI, DMI, MeteoSchweiz und MET Norway; Ortssuche mit Daten von [GeoNames](https://www.geonames.org/) (CC BY 4.0) |
| Klima (1991–2020, letztes Jahr), Meerestemperatur | [Open-Meteo Historical Weather](https://open-meteo.com/en/docs/historical-weather-api) (ERA5-Reanalyse von Copernicus C3S/ECMWF), [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) (Meerestemperatur erst ab 2023) |
| Luftqualität, Pollen | [Open-Meteo Air Quality](https://open-meteo.com/en/docs/air-quality-api) (Copernicus CAMS); Pollenstufen nach den Belastungsklassen von [MeteoSchweiz](https://www.meteoschweiz.admin.ch/) |
| Radar | [RainViewer](https://www.rainviewer.com/api.html) |
| Karte, Ortsname beim Standort | [OpenStreetMap](https://www.openstreetmap.org/copyright)-Mitwirkende ([Nominatim](https://nominatim.org/)), [Leaflet](https://leafletjs.com/) |
| Amtliche Warnungen, Messwerte (Sonnenschein, Temperatur) | [Deutscher Wetterdienst](https://www.dwd.de/), Messwerte über [Bright Sky](https://brightsky.dev/) (nur Deutschland) |

Enthält veränderte Informationen der Copernicus-Dienste (CAMS, C3S, Marine). Weder die Europäische Kommission noch das ECMWF haften für die Nutzung dieser Informationen. Daten des Deutschen Wetterdienstes nach der Nutzungsverordnung GeoNutzV (Quelle: Deutscher Wetterdienst). RainViewer-Daten nach den [API-Bedingungen](https://www.rainviewer.com/api.html) für persönliche und kleine, nicht-kommerzielle Projekte.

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
