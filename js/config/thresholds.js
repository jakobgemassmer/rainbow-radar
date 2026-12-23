// Alle fachlichen Schwellen der App an einer Stelle – zum Prüfen und Anpassen. Jedes Modul nimmt seine Werte
// nur von hier. Nur Zahlen (und die Stufen-Namen, die zu ihnen gehören), keine Logik; die Regeln dazu stehen
// an den jeweils genannten Stellen. Nicht hier: Technik (Cache-Zeiten, Timeouts, Pixel, Animationstempo) und
// die Rechen-Interna der Radar-Hochrechnung und des Modellbilds (js/config/tuning.js) sowie die Kartenfarben
// (js/config/palette.js).
//
// Wo es passt, steht zum Vergleich dabei, was der Deutsche Wetterdienst (DWD) bzw. Open-Meteo nimmt.
// Quellen: DWD-Wetterlexikon („Niederschlagsintensität“, „Niederschlagstag“, „Schneedichte“, „Schneetag“),
// DWD-Warnkriterien (dwd.de/warnkriterien), Open-Meteo WeatherCode.swift (Symbole der Vorhersage-Stunden).
//
// Einheiten: mm = Liter je m² (Wasser, bei Schnee geschmolzen), mm/h = Stärke, cm = Neuschnee-Höhe,
// km/h = Wind, % = Anteil, min = Minuten.
//
//  1. Niederschlag: Menge          7. UV
//  2. Niederschlag: Stärke         8. Luftdruck
//  3. Regen oder Schnee            9. Luftqualität und Pollen
//  4. Tropfen und Legende         10. Klima
//  5. Radar und Hochrechnung      11. Modellvergleich (Spannbreite)
//  6. Wolken, Sonne, Wind         12. Orte und Gebiete
//                                 13. Warnungen (berechnet)

import { frozen } from './freeze.js';

// =====================================================================================================
// 1. Niederschlag: Menge – ab wann es „nass“ ist
// =====================================================================================================

/** mm – kleinste Menge, die Open-Meteo ausweist: darunter passt kein Regen-/Schnee-Symbol (Stunde, „jetzt“).
 *  DWD: Niederschlagstag ab 0,1 mm. */
export const MIN_PRECIP = 0.1;

/** mm – ab hier wird Niederschlag angezeigt: Tropfen in der Vorschau, Regenangabe, Symbol der Tagesabschnitte
 *  und damit das Tagessymbol (js/days.js). DWD: – (eigene Wahl). */
export const SHOW_PRECIP = 0.2;

/** % – Regenrisiko, ab dem es in den Tagesabschnitten angezeigt wird. Darunter zeigt die Stunde weder Regensymbol
 *  noch Menge, auch wenn ein einzelnes Modell welche rechnet (js/settle.js). DWD: – (eigene Wahl). */
export const SHOW_POP = 20;

/** % – Regenrisiko einer Stunde, ab dem sie mindestens leichten Niederschlag zeigt, auch wenn das angezeigte Modell
 *  trocken ist (die mittlere Menge des Ensembles, mindestens MIN_PRECIP); Abschnitt und Tag zeigen dann das Symbol
 *  auch unter SHOW_PRECIP (js/days.js). Zwischen SHOW_POP und RISK_WET gilt das Modell. Verhindert „Bedeckt, Risiko
 *  88 %“ (js/settle.js). DWD: – (eigene Wahl). */
export const RISK_WET = 60;

// =====================================================================================================
// 2. Niederschlag: Stärke – leicht / mäßig / stark („Leichter Regen“, „Schneefall“, „Starker Regen“)
//    Gilt für das Radar („jetzt“, nächste Stunde, Satz über den Balken). Die übrigen Vorhersage-Stunden
//    mit der Menge des Modells zeigen das Symbol von Open-Meteo mit dessen eigenen Schwellen (rechts genannt).
// =====================================================================================================

/** Regen (auch Schauer), mm/h: ab moderate „Regen“, ab heavy „Starker Regen“.
 *  DWD: mäßig ab 2,5, stark ab 10, sehr stark ab 50 (Schauer je 10 min: ≈ 3 / 10 mm/h).
 *  Open-Meteo: 2,5 / 7,6 (darunter bis 1,3 mm/h „Nieselregen“). */
export const RAIN_RATE = frozen({ moderate: 2.5, heavy: 7.6 });

/** Schnee (auch Schneeschauer), mm/h Wasser: ab moderate „Schneefall“, ab heavy „Starker Schneefall“.
 *  DWD: mäßig ab 1, stark ab 5 (Schneeschauer je 10 min: ≈ 1,2 / 5,4 mm/h).
 *  Open-Meteo: 0,2 / 0,8 cm/h ≈ 0,3 / 1,1 mm/h (Schneeschauer nur leicht / stark ab 0,8 cm/h). */
export const SNOW_RATE = frozen({ moderate: 1, heavy: 4 });

// Niesel: keine eigenen Stufen (immer „Nieselregen“). Meldet das Modell Niesel, das Radar aber mindestens
// RAIN_RATE.moderate, wird daraus Regen (js/wx.js: withRate).
// DWD (Sprühregen): leicht < 0,1, mäßig 0,1–0,5, stark ≥ 0,5 mm/h – unterschieden nach Tropfengröße.
// Open-Meteo: alles unter 1,3 mm/h ohne Schauer ist Niesel (51/53/55 bis 0,5 / 1,0 / 1,3).

// =====================================================================================================
// 3. Regen oder Schnee
// =====================================================================================================

/** cm Neuschnee je mm Wasser (Faktor von Open-Meteo, mit dem auch dessen Schneefall-Werte gerechnet sind).
 *  DWD: Neuschnee 50–150 kg/m³, also 1 mm ≈ 0,7–2 cm (Faustregel 1 cm). */
export const SNOW_CM_PER_MM = 0.7;

/** Anteil Schnee an der Menge, ab dem Symbol, Radar, Modellkarte, Kachel und Klima Schnee zeigen. DWD: –. */
export const SNOW_SHARE = 0.5;

/** Art für die Risiko-Angabe (Tropfen, Flocke oder beides) nach Schneeanteil der Menge: Schnee ab snow, Regen
 *  bis rain, dazwischen gemischt (Schneeregen). DWD: –. */
export const KIND_SHARE = frozen({ snow: 0.8, rain: 0.2 });
/** °C – ohne Menge (nur Regenrisiko) entscheidet die Temperatur: bis hier Schnee, darüber Regen. */
export const SNOW_TEMP = 0;
/** °C – weicht die angezeigte Temperatur vom Modell ab (Messwert, MOSMIX, Median), verschiebt sich der Schneeanteil
 *  mit dem Anteil nach Temperatur (js/settle.js): bis SNOW_TEMP ganz Schnee, ab RAIN_TEMP ganz Regen (auch kein
 *  gefrierender mehr), dazwischen linear (Mitte +1 °C: dort fallen über Land etwa gleich oft Regen und Schnee).
 *  DWD: keine feste Grenze, die Modelle rechnen die Niederschlagsart selbst. */
export const RAIN_TEMP = 2;
/** °C – darunter zeigt die App Schnee statt Regen (gefrierender Regen bleibt). Open-Meteo rechnet die Temperatur auf die
 *  Höhe des Orts um, die Niederschlagsart aber nicht: Auf der Zugspitze stand so Regen bei −9 °C (js/settle.js).
 *  DWD: – (eigene Wahl; bis etwa −2 °C kommt auch unterkühlter Regen vor). */
export const RAIN_MIN_TEMP = -2;

// =====================================================================================================
// 4. Tropfen und Legende
// =====================================================================================================

/** Tropfen in der Vorschau nach Tagesmenge (mm): 1 ab SHOW_PRECIP, 2 ab two, 3 ab three.
 *  DWD: – (Dauerregen-Warnung ab 30 mm in 24 h). */
export const DROPS_MM = frozen({ two: 2, three: 10 });

/** mm Regen bzw. Schnee in einer Stunde, ab denen die Legende des Diagramms „Regen“ / „Schnee“ nennt. */
export const LEGEND_MM = 0.05;

// =====================================================================================================
// 5. Radar und Hochrechnung („Regen in X Minuten“, Radar-Ansicht)
// =====================================================================================================

/** dBZ, ab der ein Radarpixel als Niederschlag am Boden zählt (≈ 0,2 mm/h). DWD: –. */
export const WET_DBZ = 12;

/** Anteil nasser Pixel im Kreis um den Ort, ab dem es dort regnet / schneit. */
export const RADAR_WET = 0.35;
/** Nasser Anteil am Ort darunter: lückenhaft -> „Vereinzelt Regen/Schnee“. */
export const RADAR_PATCHY = 0.6;
/** Nasser Anteil im Umkreis (~30 km), ab dem es „in der Nähe“ regnet -> „Vereinzelt …“ statt trocken. */
export const RADAR_NEAR = 0.05;
/** % Bewölkung laut Modell, darunter gelten Radarechos am Ort als Störung (kein Niederschlag). */
export const RADAR_CLEAR_SKY = 15;

/** min – so weit reicht die Hochrechnung (Balken auf „Heute“, Radar-Ansicht). */
export const RADAR_SPAN_MIN = 90;
/** min ab dem neuesten Radarbild, bis zu denen die Hochrechnung als verlässlich gilt; danach „möglich“ / „unsicher“. */
export const RADAR_SURE_MIN = 50;
/** min – älter darf das neueste Radarbild nicht sein, sonst keine Aussage. */
export const RADAR_MAX_AGE_MIN = 30;
/** min Vergangenheit, die die Radar-Ansicht zeigt. */
export const RADAR_PAST_MIN = 90;

/** min ohne Niederschlag, ab denen er „aufhört“ (kürzere Lücken gehören dazu). */
export const RAIN_GAP_MIN = 20;
/** min – höchstens so lang ist ein „Kurzer Schauer“ (nur wenn stark). */
export const SHOWER_MAX_MIN = 15;
/** min nach dem Ende, ab denen weiterer Niederschlag laut Modell „lässt nach“ statt „hört auf“ ergibt –
 *  in einer späteren Stunde, oder in derselben, wenn das Ende in deren ersten RAIN_SAME_HOUR_MIN liegt. */
export const RAIN_GOES_ON_MIN = 15;
/** min – endet der Niederschlag so früh in einer Stunde, zählt Modell-Niederschlag derselben Stunde als „weiter“. */
export const RAIN_SAME_HOUR_MIN = 30;
/** min, ab denen der Satz „Über 1 Stunde“ bzw. „Danach über 1 Stunde trocken“ sagt; der Text folgt dem Wert
 *  (90 -> „Über 1,5 Stunden“, 120 -> „Über 2 Stunden“, 45 -> „Über 45 Minuten“). Wirkt nur bis RADAR_SPAN_MIN. */
export const RAIN_LONG_MIN = 60;

/** Gewicht des Radars beim Abgleich der Stunden „Jetzt“ und der nächsten (Rest: Modell), wenn es die
 *  Stunde verlässlich abdeckt; Punkte nach RADAR_SURE_MIN zählen nur mit unsure. */
export const RADAR_WEIGHT = frozen({ sure: 0.8, unsure: 0.5 });
/** min verlässliche Radardaten, die das Symbol der nächsten Stunde braucht. */
export const RADAR_HOUR_SURE_MIN = 15;

/** mm/h, ab der die Modellkarte (Radar ohne Messung, z. B. morgens) Niederschlag zeichnet. */
export const MODEL_MAP_RATE = 0.12;
/** mm, ab denen ein Rasterpunkt der Modellkarte einen eigenen Schnee- bzw. Schaueranteil hat (sonst Nachbarn). */
export const MODEL_MAP_MIN_MM = 0.05;

// Kartenfarben (Blau, je stärker desto dunkler; Gelb erst ab 48 dBZ ≈ 36 mm/h, Gewitterkerne) stehen in js/config/palette.js (RADAR_RAIN).
// DWD zum Vergleich: stark ab 10 mm/h ≈ 39 dBZ, sehr stark ab 50 mm/h ≈ 50 dBZ (Marshall-Palmer).

// =====================================================================================================
// 6. Wolken, Sonne, Wind
// =====================================================================================================

/** So viel zählen hohe Wolken (ab 8 km), wo sie allein am Himmel stehen: durch Schleierwolken scheint die Sonne.
 *  Wie die effektive Bewölkung des DWD (MOSMIX „Neff“), siehe effectiveCloud in js/wx.js. */
export const HIGH_CLOUD_WEIGHT = 0.5;

/** % effektive Bewölkung -> Symbol ohne Niederschlag: ab mostlyClear „Überwiegend sonnig“, ab partly „Wolkig“,
 *  ab mostlyCloudy „Stark bewölkt“, ab overcast „Bedeckt“, darunter „Sonnig“. */
export const CLOUD_CODE = frozen({ mostlyClear: 12, partly: 30, mostlyCloudy: 60, overcast: 85 });

/** Tagessymbol ohne Niederschlag: Mittel der Stunden ab DRY_DAY_FROM Uhr (die Nacht zählt nicht). */
export const DRY_DAY_FROM = 6;

/** Sonnenkachel: Anteil Sonne je Zeitschritt, ab dem er „sonnig“ bzw. „teils sonnig“ gezeichnet wird. */
export const SUN_LEVEL = frozen({ sun: 0.6, part: 0.25 });
/** min nach Sonnenuntergang, ab denen Sonne, UV und Pollen „Morgen“ zeigen; so lange (auch vor Sonnenaufgang)
 *  zeigt der Himmel der Sonnenkachel Dämmerung statt Nacht. */
export const TWILIGHT_MIN = 30;
/** min nach Sonnenaufgang bzw. vor Sonnenuntergang, in denen der Himmel der Sonnenkachel Morgen- bzw.
 *  Abendfarben zeigt. */
export const SKY_GLOW_MIN = 90;

/** km/h – Untergrenzen der Beaufort-Stufen 1 bis 12 (Leiser Zug … Orkan). */
export const BEAUFORT_KMH = frozen([1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118]);
/** km/h, ab denen der Kompass Windlinien bzw. einen pendelnden Pfeil zeigt. */
export const WIND_FX_KMH = frozen({ streaks: 3, sway: 1 });

// =====================================================================================================
// 7. UV
// =====================================================================================================

/** UV-Index-Stufen (WHO): ab moderate „Mäßig“, high „Hoch“, veryHigh „Sehr hoch“, extreme „Extrem“. */
export const UV_LEVEL = frozen({ moderate: 3, high: 6, veryHigh: 8, extreme: 11 });
/** UV-Index, ab dem die Tagesabschnitte der Vorschau ihn nennen. */
export const UV_SHOW = 3;

// =====================================================================================================
// 8. Luftdruck
// =====================================================================================================

/** Luftdruck-Tendenz: ab hpa Änderung in hours Stunden „steigend“ bzw. „fallend“ (sonst „konstant“). */
export const PRESSURE_TREND = frozen({ hpa: 1, hours: 3 });

// =====================================================================================================
// 9. Luftqualität und Pollen
// =====================================================================================================

/** Europäischer Luftqualitätsindex (EAQI, Europäische Umweltagentur): Untergrenzen der Stufen. */
export const AQI_LEVELS = frozen([[0, 'Gut'], [20, 'Ordentlich'], [40, 'Mäßig'], [60, 'Schlecht'], [80, 'Sehr schlecht'], [100, 'Extrem schlecht']]);
/** EAQI, ab dem die Kachel den Hauptschadstoff nennt. */
export const AQI_MAIN = 20;

/** Pollen je m³ (Tagesmittel): Untergrenzen für gering, mittel, stark – Belastungsklassen von MeteoSchweiz
 *  („stark“ und „sehr stark“ zusammengefasst); Olive wie Birke und Erle. */
export const POLLEN_LEVELS_AT = frozen({
  grass: [1, 20, 50],
  birch: [1, 11, 70],
  alder: [1, 11, 70],
  mugwort: [1, 6, 15],
  ragweed: [1, 6, 11],
  olive: [1, 11, 70],
});

// =====================================================================================================
// 10. Klima (Monatswerte 1991–2020)
// =====================================================================================================

/** mm – Tag mit Niederschlag (Regen- oder Schneetag). DWD: Niederschlagstag ab 0,1 mm;
 *  1 mm ist der internationale Standard für „nasse Tage“ (WMO). Schneetag: mindestens SNOW_SHARE der Menge
 *  Schnee (DWD: 24 h ausschließlich Schnee, 06–06 UTC). */
export const WET_DAY_MM = 1;

/** „Nächste Tage wärmer/kälter als üblich“: Mittel der nächsten days Vorhersagetage, nur mit mindestens minDays. */
export const CLIMATE_ANOMALY = frozen({ days: 7, minDays: 3 });

/** Tage mit Daten, ab denen ein Monat eines Jahres zählt (fehlende Tage am Ende verfälschen sonst Summen). */
export const CLIMATE_FULL_MONTH_DAYS = 25;

/** Schnee als eigene Spalte und Kachel, wenn es im Mittel so viele Schneetage im Jahr gibt. */
export const SNOW_DAYS_MIN = 5;

/** Monatssymbol: Schnee ab few Schneetagen (und mindestens die Hälfte der nassen Tage), „Schneefall“ ab many;
 *  Schauer ab wetDays nassen Tagen bei weniger als sunBelow Sonnenanteil; sonst nach Sonnenanteil der
 *  Tageslänge (ERA5 schätzt Sonne eher hoch, daher höher als bei Messwerten). */
export const MONTH_ICON = frozen({
  snowDays: { few: 3, many: 8 },
  showers: { wetDays: 14, sunBelow: 0.45 },
  sun: { clear: 0.8, mostlyClear: 0.62, partly: 0.4, mostlyCloudy: 0.25 },
});

// =====================================================================================================
// 11. Modellvergleich (Spannbreite in der Vorschau)
// =====================================================================================================

/** mm am Tag, ab dem ein Modell „Regen“ meldet. */
export const SPREAD_RAIN_MM = 1;
/** Ab diesem Tag (0 = heute) zeigt die Vorschau den Median der Modelle statt der automatischen Modellwahl. */
export const MEDIAN_FROM_DAY = 2;
/**
 * Übergang zur Median-Temperatur (js/spread.js: blendRamp). Ohne ihn springt die Stundenkurve um Mitternacht vor
 * Tag MEDIAN_FROM_DAY von der automatischen Modellwahl auf den Median. Mit on: true gleitet sie in den letzten hours
 * Stunden davor linear hinüber (Gewicht des Medians 0 → 1); Tiefst- und Höchstwert des Vortags folgen der Kurve.
 */
export const BLEND = frozen({ on: true, hours: 12 });
/**
 * Ensemble (js/ensemble.js, Schalter on: false = bisheriger Vergleich einzelner Modelle). Ab MEDIAN_FROM_DAY bestimmt
 * es in der Vorschau Temperatur (gewichteter Median), Symbol, Tropfen, Menge und Risiko:
 * - wetMm: ein Lauf zählt an einem Tag bzw. in einem Tagesabschnitt als nass ab so viel Niederschlag (WMO: 1 mm),
 * - minShare: Niederschlagssymbol und Tropfen erst, wenn mindestens dieser Anteil der Läufe nass ist,
 * - band: Spanne von … bis (Anteil der Läufe darunter: 10 % bis 90 %).
 */
export const ENSEMBLE = frozen({ on: true, wetMm: 1, hourMm: 0.1, minShare: 0.4, band: [0.1, 0.9] });
/**
 * Heute und morgen (js/hires.js): Mini-Ensemble aus Feinmodellen (HIRES_MODELS) und den Läufen des Ensembles.
 * - on: Schalter, days: so viele Tage ab heute,
 * - wetMm: ein Modell bzw. Lauf (ENSEMBLE.hourMm) zählt in einer Stunde als nass ab so viel Niederschlag
 *   (wie Open-Meteos Regenrisiko: über 0,1 mm),
 * - Regenrisiko = (1 − weight) · Anteil der Ensembleläufe + weight · Anteil der Feinmodelle; die Feinmodelle zählen
 *   erst ab minModels (sonst nur das Ensemble),
 * - Gewitter: Stufe 1 (möglich) ab cape[0] J/kg CAPE oder lpi[0] J/kg Blitzpotenzial, Stufe 2 (wahrscheinlich) ab
 *   cape[1] bzw. lpi[1]; das Symbol erscheint ab stormLevel, wenn zugleich das Regenrisiko mindestens stormShare ist
 *   (ohne Niederschlag kein Gewitter). Ein Hinweis kommt erst bei Stufe 2 dazu (WARN_CONFIG.thunder.likely).
 *   Vorläufig: CAPE nach üblichen Stufen (schwach/mäßig labil), LPI nach Fällen.
 */
export const HIRES = frozen({ on: true, days: 2, wetMm: 0.1, minModels: 2, weight: 0.5,
  cape: frozen([300, 1000]), lpi: frozen([1, 5]), stormLevel: 1, stormShare: 0.3 });
/** Ab so vielen Modellen bleiben der höchste und der tiefste Wert unberücksichtigt (Ausreißer). */
export const SPREAD_TRIM_FROM = 5;
/** Einstufung: unsicher ab unsure °C Spannbreite (oder ab unsureRain, wenn die Modelle beim Regen uneins
 *  sind), sicher bis sure °C ohne Regen-Uneinigkeit. Uneins beim Regen: zwischen rainSplit[0] und
 *  rainSplit[1] der Modelle melden Regen (ab rainModels Modellen). */
export const SPREAD_LEVEL = frozen({ unsure: 6, unsureRain: 4, sure: 3, rainSplit: [0.25, 0.75], rainModels: 3 });

// =====================================================================================================
// 12. Orte und Gebiete
// =====================================================================================================

/** m – so weit darf sich die GPS-Position ändern, ohne dass ein neuer Ort (und neue Daten) geladen wird. */
export const GPS_SAME_M = 500;
/** km – bis hierher werden gespeicherte Klimadaten eines nahen Ortes mitbenutzt (spart Abrufe). */
export const CLIMATE_SAME_KM = 10;
/** km – weiter entfernte DWD-Stationen zählen nicht für die gemessene Sonnenscheindauer. */
export const SUN_STATION_KM = 25;
/** Messwert-Anpassung der ersten Stunden (js/station.js, nur Deutschland): aktuelle Temperatur der nächsten
 *  DWD-Station (Bright Sky). Zählt nur, wenn die Station höchstens maxKm entfernt und höchstens maxDh Meter
 *  höher oder tiefer als der Ort liegt und der Messwert höchstens maxAgeMin alt ist. Unterschiede unter minDelta °C
 *  bleiben unberücksichtigt, größere werden auf maxDelta °C gedeckelt. Der Unterschied zählt beim Messwert voll
 *  und läuft über decayH Stunden linear aus. on: Schalter. */
export const STATION = frozen({ on: true, maxKm: 15, maxDh: 150, maxAgeMin: 90, minDelta: 0.3, maxDelta: 5, decayH: 6 });
/** Stationsvorhersage (js/mosmix.js, nur Deutschland): Temperatur der DWD-Stationsvorhersage MOSMIX
 *  (statistisch an Messungen angepasst, über Bright Sky) mit dem Modell mischen. Anteil weight bis fullH Stunden
 *  voraus, danach linear bis endH Stunden auf 0. Nur, wenn der Vorhersagepunkt höchstens maxKm entfernt und höchstens
 *  maxDh Meter höher oder tiefer als der Ort liegt; der Unterschied zum Modell zählt höchstens bis ±maxDelta °C.
 *  on: Schalter. Anteil vorläufig; nach einigen Wochen Vergleich mit Messwerten (63 Orte) anpassen. */
export const MOSMIX = frozen({ on: true, weight: 0.8, fullH: 36, endH: 60, maxKm: 15, maxDh: 100, maxDelta: 4 });
/** Gebiet der amtlichen DWD-Warnungen (Deutschland, grob): Breite / Länge. */
export const DWD_AREA = frozen({ lat: [47.2, 55.1], lon: [5.8, 15.1] });
/** Gebiet des europäischen Pollenmodells (CAMS Europa): Breite / Länge. */
export const POLLEN_AREA = frozen({ lat: [30, 72], lon: [-25, 45] });

// =====================================================================================================
// 13. Warnungen (berechnet, nicht amtlich; Stundenwerte von Open-Meteo)
//     Stufen: 2 = markant (orange), 3 = schwer (rot). Stufe 1 (gering) gibt es bei berechneten Hinweisen
//     bewusst nicht – zu häufig, zu wenig aussagekräftig. Orientierung an den DWD-Warnkriterien, vereinfacht.
// =====================================================================================================

/** Stunden, die berechnete Warnungen vorausschauen. */
export const WARN_HOURS = 48;
/** Kleinste angezeigte Stufe – gilt für berechnete UND amtliche (DWD „Minor“ = Stufe 1 entfällt). */
export const MIN_LEVEL = 2;
/** Stunden Pause, ab denen eine Warnung als neuer Zeitraum zählt (mehr als 1 Stunde). */
export const WARN_GAP_H = 1;
/** h – Starkregen: Summe über so viele Stunden (sum6 in WARN_CONFIG.rain) */
export const WARN_RAIN_SUM_H = 6;
/** h – Neuschnee: Summe über so viele Stunden (sum12 in WARN_CONFIG.snow) */
export const WARN_SNOW_SUM_H = 12;

/** Berechnete Warnungen je Art: ab welchem Wert (min/max/hour/sum6/sum12) welche Stufe (level) mit welchem
 *  Titel (title, so in der App angezeigt). Die Einheiten stehen bei jeder Art. */
export const WARN_CONFIG = frozen({
  /** Windböen in km/h. DWD: Sturmböen ab 75 (Bft 9), orkanartige Böen ab 103 (Bft 11). */
  gust: [
    { min: 75, level: 2, title: 'Sturmböen' },
    { min: 103, level: 3, title: 'Orkanartige Böen' },
  ],

  /** Frost: Lufttemperatur in °C. */
  frost: [
    { max: -10, level: 2, title: 'Strenger Frost' },
    { max: -20, level: 3, title: 'Extremer Frost' },
  ],

  /** Glätte: Schneefall bei höchstens snowTempMax °C, oder Regen bei rainTempMin … rainTempMax °C (Boden
   *  friert), jeweils ab precipMin mm/h (einzelne Zehntel zählen nicht): Stufe level. Gefrierender
   *  Regen/Niesel (freezingCodes) immer „Glatteis“, Stufe freezingLevel. */
  ice: { precipMin: 0.2, snowTempMax: 1, rainTempMin: -6, rainTempMax: 0, level: 2, freezingCodes: [56, 57, 66, 67], freezingLevel: 3 },

  /** Starkregen: Stundenmenge (mm) oder 6-Stunden-Summe (mm).
   *  DWD: 15–25 / 1 h oder 20–35 / 6 h (Stufe 2), heftig 25–40 / 35–60 (3), extrem > 40 / > 60 (4).
   *  Dauerregen (DWD ab 25 mm in 12 h) gibt es hier nicht. */
  rain: [
    { hour: 15, sum6: 20, level: 2, title: 'Starkregen' },
    { hour: 25, sum6: 35, level: 3, title: 'Heftiger Starkregen' },
  ],

  /** Hitze: gefühlte Temperatur in °C, angelehnt an die DWD-Hitzewarnung. */
  heat: [
    { min: 35, level: 2, title: 'Starke Hitze' },
    { min: 38, level: 3, title: 'Extreme Hitze' },
  ],

  /** Gewitter: nur mit Begleiterscheinung, wie beim DWD (ein einfaches Gewitter ist dort nur Stufe 1), oder wenn die
   *  Feinmodelle es für wahrscheinlich halten (likely: ab Gewitterstufe storm, siehe HIRES). Sonst nur das Symbol.
   *  Wettercode 95 = Gewitter, 96/99 = mit Hagel. Böen in km/h, Regen in mm/h – bewusst unter dem
   *  DWD-Starkregen (15 / 25), weil Stundenwerte Gewitterschauer glätten. */
  thunder: {
    codes: [95, 96, 99],
    likely: { storm: 2, level: 2, title: 'Gewitter' },
    levels: [
      { gust: 65, rain: 10, level: 2, title: 'Starkes Gewitter' },
      { gust: 100, rain: 25, level: 3, title: 'Schweres Gewitter' },
    ],
    hail: { 96: { level: 2, title: 'Gewitter mit Hagel' }, 99: { level: 3, title: 'Schweres Gewitter mit Hagel' } },
  },

  /** Schneefall: Neuschnee (cm) in 12 Stunden, wie beim DWD (Stufe 4 „extrem“ ab 25 cm gibt es hier nicht).
   *  DWD (bis 800 m): 12 h: 10–15 (Stufe 2), 15–25 (3), > 25 (4); 6 h: 5–10 / 10–20 / > 20;
   *  24 h: 15–30 / 30–40 / > 40. Darüber höhere Werte. */
  snow: [
    { sum12: 10, level: 2, title: 'Schneefall' },
    { sum12: 15, level: 3, title: 'Starker Schneefall' },
  ],
});
/** Welche amtliche DWD-Gruppe (EC_GROUP, klein geschrieben; mehrere durch „;“ getrennt) welche berechnete Art
 *  ersetzt: Überschneiden sich die Zeiträume, entfällt der berechnete Hinweis. */
export const WARN_DWD_COVERS = frozen({
  wind: ['gust'], frost: ['frost'], slipperiness: ['ice'], rain: ['rain'], heat: ['heat'],
  thunderstorm: ['thunder'], hail: ['thunder'], snowfall: ['snow'],
});
