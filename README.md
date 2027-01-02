# Daten für Rainbow Radar

Dieser Zweig wird automatisch geschrieben (Workflow „Daten“, `tools/daten/` im Zweig main) und bei jedem Lauf
ersetzt. Bitte nichts von Hand ändern.

| Pfad | Inhalt | Quelle |
|---|---|---|
| `sat/<Unixzeit>/<z>/<x>/<y>.jpg` | Die zwei neuesten Satellitenbilder Meteosat (tagsüber Farbbild, nachts Infrarot) als Kacheln 256 × 256, Web-Mercator | © EUMETSAT, Deutscher Wetterdienst (Geodienst) |
| `mosmix/<Zelle>.json` | Stationsvorhersage MOSMIX_S: Temperatur je Stunde | Deutscher Wetterdienst |
| `obs/<Zelle>.json` | Messwerte der Stationen: Temperatur, Bewölkung, Sonnenscheindauer und Niederschlag je Stunde | Deutscher Wetterdienst |
| `stationen.json` | Stationen (Kennung, Name, Lage, Höhe) | Deutscher Wetterdienst |
| `meta.json` | Stand der einzelnen Teile (Unixzeit in Sekunden) | |

Zelle: Südwestecke eines Gebiets von 1° × 1°, z. B. `52_13`; jede Datei enthält auch die Stationen bis 0,25° um die Zelle.

Daten des Deutschen Wetterdienstes (Open Data, https://opendata.dwd.de), aufbereitet (Auswahl, Einheiten, Kacheln).
