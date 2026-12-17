# Rainbow Radar <img src="icons/icon-192.png" alt="" width="56" height="56" align="top">

Wetter-Web-App ohne Framework, Build-Schritt oder API-Key – als PWA installierbar, ohne Tracking.

**App öffnen:** https://jakobgemassmer.github.io/rainbow-radar/

## Funktionen

- **Heute:** aktuelles Wetter, Information zu Regen/Schnee in nächsten 90 Minuten, Stundenansicht für 24 Stunden, Sonnenbogen mit Sonnenschein, Wind, Detailkacheln zu Luftfeuchtigkeit, UV, Luftqualität und Pollen (nur Europa), Niederschlag und Luftdruck
- **Vorschau:** 14 Tage mit Diagramm und Tagesabschnitten; Niederschlagsrisiko, Spannen und Einigkeit aus rund 160 Ensemble-Läufen von 5 Wetterdiensten (siehe [Methodik](#methodik-der-vorschau))
- **Radar:** Niederschlag der letzten 90 Minuten, eigene Hochrechnung für die nächsten 90 Minuten, lädt neue Radarbilder automatisch nach, „Morgen“-Modus aus dem Wettermodell
- **Klima:** typisches Wetter im aktuellen Monat mit Vergleich der nächsten 7 Tage, Klimadiagramm und Klimatabelle (Temperatur, Tage mit Regen und Schnee, Sonnenstunden und Wassertemperatur) – Mittel 1991–2020 sowie das letzte volle Jahr
- **Warnungen:** amtlich vom DWD (nur Deutschland) und aus der Vorhersage berechnet
- **Orte:** Suche, Favoriten, GPS-Standort
- **Allgemein:** Erscheinungsbild wählbar, bis zu drei Pollenarten für die Pollen-Kachel wählbar, Einheiten einstellbar, offline nutzbar

## Methodik der Vorschau

- **Heute und morgen:** das fein aufgelöste Modell, das Open-Meteo für den Ort wählt (in Deutschland meist ICON-D2 des DWD).
- **Ab Tag 3 – Ensemble:** ECMWF, DWD (ICON-EPS), NOAA (GEFS), Kanada (GEPS) und UK Met Office (MOGREPS-G) rechnen ihre Vorhersage je 18- bis 51-mal mit leicht veränderten Startwerten, zusammen 161 Läufe. Jeder Dienst zählt gleich viel, egal wie viele Läufe er hat.
- **Temperatur:** gewichteter Median der Läufe; die Spanne umfasst die mittleren 80 % der Läufe.
- **Niederschlag:** Risiko = gewichteter Anteil der Läufe mit mindestens 1 mm (am Tag bzw. im Tagesabschnitt). Symbol und Tropfen erst ab 40 %. Menge = Median der Läufe mit Niederschlag, Spanne wie bei der Temperatur.
- **Einigkeit (●●● bis ●○○):** nach der Temperaturspanne und danach, ob die Läufe beim Niederschlag gespalten sind. Spanne und Risiko für heute und morgen kommen ebenfalls aus dem Ensemble.
- **Ohne Ensemble** (Dienst nicht erreichbar): Temperatur als Median aus 7 einzelnen Wettermodellen.
- **Kontingent:** Open-Meteo zählt jeden Lauf wie ein eigenes Modell (rund 32 Abrufe je Ort). Darum wird das Ensemble nur für die obersten 2 Favoriten vorgeladen; Schwellen und Schalter stehen in `js/config/thresholds.js` (`ENSEMBLE`).

## Datenschutz

Keine Tracker, keine Cookies, kein Server. Einstellungen und Favoriten bleiben im Browser: die Datendienste erhalten nur die Koordinaten des gewählten Ortes.

## Datenquellen

| Zweck | Quelle |
|---|---|
| Vorhersage, Ortssuche, Wettermodelle, Wolken | [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) |
| Klima (1991–2020, letztes Jahr), Meerestemperatur | [Open-Meteo Historical Weather](https://open-meteo.com/en/docs/historical-weather-api) (ERA5-Reanalyse von Copernicus/ECMWF), [Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) (Meerestemperatur erst ab 2023) |
| Luftqualität, Pollen | [Open-Meteo Air Quality](https://open-meteo.com/en/docs/air-quality-api) (Copernicus CAMS); Pollenstufen nach den Belastungsklassen von [MeteoSchweiz](https://www.meteoschweiz.admin.ch/) |
| Radar | [RainViewer](https://www.rainviewer.com/api.html) |
| Karte | [OpenStreetMap](https://www.openstreetmap.org/copyright), [Leaflet](https://leafletjs.com/) |
| Ortsname für GPS | [Nominatim](https://nominatim.org/) |
| Amtliche Warnungen | [Deutscher Wetterdienst](https://www.dwd.de/) |
| Gemessener Sonnenschein | DWD-Stationen über [Bright Sky](https://brightsky.dev/) |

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
