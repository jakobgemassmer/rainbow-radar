// Alle Schwellen rund um Niederschlag (Regen, Schnee, Niesel) an einer Stelle – zum Prüfen und Anpassen.
// Nur Zahlen, keine Logik: die Regeln dazu stehen in js/wx.js (Stärke, Symbol) und an den genannten Stellen.
// Hinter jedem Wert steht zum Vergleich, was der Deutsche Wetterdienst (DWD) bzw. Open-Meteo nimmt.
// Quellen: DWD-Wetterlexikon „Niederschlagsintensität“, „Niederschlagstag“, „Schneedichte“, „Schneetag“;
// DWD-Warnkriterien (dwd.de/warnkriterien); Open-Meteo WeatherCode.swift (Symbole der Vorhersage-Stunden).
//
// Einheiten: mm = Liter je m² (Wasser, bei Schnee geschmolzen), mm/h = Stärke, cm = Neuschnee-Höhe.

// =====================================================================================================
// 1. Menge: ab wann es „nass“ ist
// =====================================================================================================

/** mm – kleinste Menge, die Open-Meteo ausweist: darunter passt kein Regen-/Schnee-Symbol (Stunde, „jetzt“).
 *  DWD: Niederschlagstag ab 0,1 mm. */
export const MIN_PRECIP = 0.1;

/** mm – ab hier wird Niederschlag angezeigt: Tropfen in der Vorschau, Regenangabe, Symbol der Tagesabschnitte
 *  und damit das Tagessymbol (js/days.js). DWD: – (eigene Wahl). */
export const SHOW_PRECIP = 0.2;

/** % – Regenrisiko, ab dem es in den Tagesabschnitten angezeigt wird. DWD: – (eigene Wahl). */
export const SHOW_POP = 20;

// =====================================================================================================
// 2. Stärke: leicht / mäßig / stark (Symbol und Satz „Leichter Regen“, „Schneefall“, „Starker Regen“)
//    Gilt für das Radar („jetzt“, nächste Stunde, Satz über den Balken). Die übrigen Vorhersage-Stunden
//    zeigen das Symbol von Open-Meteo mit dessen eigenen Schwellen (rechte Spalte).
// =====================================================================================================

/** Regen (auch Schauer), mm/h: ab moderate „Regen“, ab heavy „Starker Regen“.
 *  DWD: mäßig ab 2,5, stark ab 10, sehr stark ab 50 (Schauer je 10 min: ≈ 3 / 10 mm/h).
 *  Open-Meteo: 2,5 / 7,6 (darunter bis 1,3 mm/h „Nieselregen“). */
export const RAIN_RATE = { moderate: 2.5, heavy: 7.6 };

/** Schnee (auch Schneeschauer), mm/h Wasser: ab moderate „Schneefall“, ab heavy „Starker Schneefall“.
 *  DWD: mäßig ab 1, stark ab 5 (Schneeschauer je 10 min: ≈ 1,2 / 5,4 mm/h).
 *  Open-Meteo: 0,2 / 0,8 cm/h ≈ 0,3 / 1,1 mm/h (Schneeschauer nur leicht / stark ab 0,8 cm/h). */
export const SNOW_RATE = { moderate: 1, heavy: 4 };

/** Niesel: keine eigenen Stufen (immer „Nieselregen“). Meldet das Modell Niesel, das Radar aber mindestens
 *  RAIN_RATE.moderate, wird daraus Regen (js/wx.js: withRate).
 *  DWD (Sprühregen): leicht < 0,1, mäßig 0,1–0,5, stark ≥ 0,5 mm/h – unterschieden nach Tropfengröße.
 *  Open-Meteo: alles unter 1,3 mm/h ohne Schauer ist Niesel (51/53/55 bis 0,5 / 1,0 / 1,3). */

// =====================================================================================================
// 3. Regen oder Schnee
// =====================================================================================================

/** cm Neuschnee je mm Wasser (Faktor von Open-Meteo, mit dem auch dessen Schneefall-Werte gerechnet sind).
 *  DWD: Neuschnee 50–150 kg/m³, also 1 mm ≈ 0,7–2 cm (Faustregel 1 cm). */
export const SNOW_CM_PER_MM = 0.7;

/** Anteil Schnee an der Menge, ab dem Symbol, Radar und Modellkarte Schnee zeigen (überwiegt). DWD: –. */
export const SNOW_SHARE = 0.5;

/** Art für die Risiko-Angabe (Tropfen, Flocke oder beides): Schnee ab snow, Regen bis rain, dazwischen
 *  gemischt (Schneeregen). Ohne Menge: Schnee bis SNOW_TEMP °C. DWD: –. */
export const KIND_SHARE = { snow: 0.8, rain: 0.2 };
export const SNOW_TEMP = 0;

// =====================================================================================================
// 4. Tropfen in der Vorschau (Tagesmenge, mm)
// =====================================================================================================

/** 1 Tropfen ab SHOW_PRECIP, 2 ab two, 3 ab three. DWD: – (Dauerregen-Warnung ab 30 mm in 24 h). */
export const DROPS_MM = { two: 2, three: 10 };

// =====================================================================================================
// 5. Radar
// =====================================================================================================

/** dBZ, ab der ein Radarpixel als Niederschlag am Boden zählt (≈ 0,2 mm/h). DWD: –. */
export const WET_DBZ = 12;

/** Anteil nasser Pixel im Kreis um den Ort, ab dem es dort regnet / schneit (Hochrechnung). */
export const RADAR_WET = 0.35;
/** Nasser Anteil am Ort darunter: lückenhaft -> „Vereinzelt Regen/Schnee“. */
export const RADAR_PATCHY = 0.6;
/** Nasser Anteil im Umkreis (~30 km), ab dem es „in der Nähe“ regnet -> „Vereinzelt …“ statt trocken. */
export const RADAR_NEAR = 0.05;
/** % Bewölkung laut Modell, darunter gelten Radarechos am Ort als Störung (kein Niederschlag). */
export const RADAR_CLEAR_SKY = 15;

/** mm/h, ab der die Modellkarte (Radar ohne Messung, z. B. morgens) Niederschlag zeichnet. */
export const MODEL_MAP_RATE = 0.12;

// Kartenfarben (Gelb ab 35 dBZ ≈ 5,6 mm/h, Pink ab 55 dBZ ≈ 100 mm/h) stehen in js/radar-tiles.js (STOPS).
// DWD zum Vergleich: stark ab 10 mm/h ≈ 39 dBZ, sehr stark ab 50 mm/h ≈ 50 dBZ (Marshall-Palmer).

// =====================================================================================================
// 6. Klima (Monatswerte 1991–2020)
// =====================================================================================================

/** mm – Tag mit Niederschlag (Regen- oder Schneetag). DWD: Niederschlagstag ab 0,1 mm;
 *  1 mm ist der internationale Standard für „nasse Tage“ (WMO). */
export const WET_DAY_MM = 1;
/** Schneetag: Tag ab WET_DAY_MM, an dem mindestens SNOW_SHARE der Menge Schnee war.
 *  DWD: Schneetag = 24 h ausschließlich Schnee (06–06 UTC). */

/** Schnee als eigene Spalte und Kachel, wenn es im Mittel so viele Schneetage im Jahr gibt. */
export const SNOW_DAYS_MIN = 5;
/** Monatssymbol Schnee: ab few Schneetagen (und mindestens die Hälfte der nassen Tage), „Schneefall“ ab many. */
export const MONTH_SNOW_DAYS = { few: 3, many: 8 };

// =====================================================================================================
// 7. Modellvergleich (Spannbreite in der Vorschau)
// =====================================================================================================

/** mm am Tag, ab dem ein Modell „Regen“ meldet (uneinig, wenn 25–75 % der Modelle Regen melden). */
export const SPREAD_RAIN_MM = 1;

// =====================================================================================================
// 8. Berechnete Warnungen (nicht amtlich; nächste 48 Stunden, Stundenwerte von Open-Meteo)
//    Wind, Frost und Hitze stehen in js/warn-config.js.
// =====================================================================================================

/** Starkregen: Stundenmenge (mm) oder 6-Stunden-Summe (mm).
 *  DWD: Starkregen 15–25 / 1 h oder 20–35 / 6 h (Stufe 2), heftig 25–40 / 35–60 (3), extrem > 40 / > 60 (4). */
export const WARN_RAIN = [
  { hour: 15, sum6: 20, level: 2, title: 'Starkregen' },
  { hour: 25, sum6: 35, level: 3, title: 'Heftiger Starkregen' },
];

/** Schneefall: Neuschnee (cm) in 12 Stunden.
 *  DWD (bis 800 m): 12 h: 10–15 (Stufe 2), 15–25 (3), > 25 (4); 6 h: 5–10 / 10–20 / > 20;
 *  24 h: 15–30 / 30–40 / > 40. Darüber höhere Werte. Dauerregen (DWD ab 25 mm in 12 h) gibt es hier nicht. */
export const WARN_SNOW = [
  { sum12: 10, level: 2, title: 'Schneefall' },
  { sum12: 25, level: 3, title: 'Starker Schneefall' },
];

/** Gewitter: Stundenmenge (mm), die zusammen mit Wettercode 95–99 „Starkes“ bzw. „Schweres Gewitter“ ergibt.
 *  Bewusst unter dem DWD-Starkregen (15 / 25), weil Stundenwerte Gewitterschauer glätten. */
export const WARN_THUNDER_RAIN = { strong: 10, severe: 25 };

/** Glätte: Schneefall bei höchstens snowTempMax °C, oder Regen bei rainTempMin … rainTempMax °C (Boden
 *  friert), jeweils ab precipMin mm/h (einzelne Zehntel zählen nicht). Gefrierender Regen/Niesel immer. */
export const WARN_ICE = { precipMin: 0.2, snowTempMax: 1, rainTempMin: -6, rainTempMax: 0 };
