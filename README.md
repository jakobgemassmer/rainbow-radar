# Rainbow Radar <img src="icons/icon-192.png" alt="" width="56" height="56" align="top">

Wetter-Web-App ohne Framework, Build-Schritt oder API-Key – als PWA installierbar, ohne Tracking.

**App öffnen:** https://jakobgemassmer.github.io/rainbow-radar/

## Funktionen

- **Heute:** aktuelles Wetter, Information zu Regen/Schnee in nächsten 90 Minuten, Stundenansicht für 24 Stunden, Sonnenbogen mit Sonnenschein, Wind, Detailkacheln zu Luftfeuchtigkeit, UV, Luftqualität und Pollen (nur Europa), Niederschlag und Luftdruck
- **Vorschau:** 14 Tage mit Diagramm und Tagesabschnitten, Unsicherheitsangabe aus dem Vergleich von bis zu 7 Wettermodellen
- **Radar:** Niederschlag der letzten 90 Minuten, eigene Hochrechnung für die nächsten 90 Minuten, lädt neue Radarbilder automatisch nach, „Morgen“-Modus aus dem Wettermodell
- **Klima:** typisches Wetter im aktuellen Monat mit Vergleich der nächsten 7 Tage, Klimadiagramm und Klimatabelle (Temperatur, Tage mit Regen und Schnee, Sonnenstunden und Wassertemperatur) – Mittel 1991–2020 sowie das letzte volle Jahr
- **Warnungen:** amtlich vom DWD (nur Deutschland) und aus der Vorhersage berechnet
- **Orte:** Suche, Favoriten, GPS-Standort
- **Allgemein:** Erscheinungsbild wählbar, bis zu drei Pollenarten für die Pollen-Kachel wählbar, Einheiten einstellbar, offline nutzbar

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

## Wartung

Eine GitHub-Action (`.github/workflows/wartung.yml`) prüft jede Woche in der Nacht von Samstag auf Sonntag um 3 Uhr, ob alle Datenquellen noch wie erwartet antworten und ob es Updates oder Sicherheitslücken gibt. Befunde erscheinen als Issue mit dem Label `wartung`. Eine neue Leaflet-Version kommt als Pull Request.

## Lizenz und Urheber

**Rainbow Radar** · © 2026 Jakob Gemassmer · [GNU AGPL v3](LICENSE)
