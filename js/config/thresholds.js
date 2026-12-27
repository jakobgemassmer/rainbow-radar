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

/** % – die eine Grenze für Regen und Schnee, an allen Tagen: Ab so viel Risiko zeigen Stunde, Abschnitt und Tag das Symbol
 *  und eine Menge, darunter keins von beidem (js/rain.js). Die wachsende Unsicherheit steckt schon in den Prozentzahlen.
 *  Geprüft an 212 ECMWF-Ensembles und Messwerten (6 Orte, Mai bis Dezember 2026): Weit voraus liegen die Risiken meist
 *  bei 30 bis 50 %; ab 60 % blieben an Tag 11 bis 14 nur 16 % der Regentage übrig, ab 40 % wäre dort fast jeder zweite Tag
 *  ein Regentag. DWD: – (eigene Wahl: wahrscheinlicher als nicht). */
export const RAIN_FROM = 50;

/** % – Regenrisiko, ab dem es an trockenen Tagesabschnitten dabeisteht (nasse nennen es immer). DWD: – (eigene Wahl). */
export const SHOW_POP = 20;

// =====================================================================================================
// 2. Niederschlag: Stärke – leicht / mäßig / stark („Leichter Regen“, „Schneefall“, „Starker Regen“)
//    Gilt überall: Radar, Satz über den Balken und jede Vorhersage-Stunde nach ihrer angezeigten Menge
//    (js/settle.js). Zum Vergleich stehen die Schwellen von Open-Meteo dabei.
// =====================================================================================================

/** Regen (auch Schauer), mm/h: ab moderate „Regen“, ab heavy „Starker Regen“.
 *  DWD: mäßig ab 2,5, stark ab 10, sehr stark ab 50 (Schauer je 10 min: ≈ 3 / 10 mm/h).
 *  Open-Meteo: 2,5 / 7,6 (darunter bis 1,3 mm/h „Nieselregen“). */
export const RAIN_RATE = frozen({ moderate: 2.5, heavy: 7.6 });

/** Schnee (auch Schneeschauer), mm/h Wasser: ab moderate „Schneefall“, ab heavy „Starker Schneefall“.
 *  DWD: mäßig ab 1, stark ab 5 (Schneeschauer je 10 min: ≈ 1,2 / 5,4 mm/h).
 *  Open-Meteo: 0,2 / 0,8 cm/h ≈ 0,3 / 1,1 mm/h (Schneeschauer nur leicht / stark ab 0,8 cm/h). */
export const SNOW_RATE = frozen({ moderate: 1, heavy: 4 });

/** mm/h – bis hierher heißt Regen „Nieselregen“ (auch gefrierender), darüber „Leichter Regen“ (js/wx.js: withRate), für Tag
 *  und Abschnitt im Mittel der nassen Stunden. Nur die Menge zählt, nicht der Code des Modells: Sonst hieße gleich viel
 *  Regen mal so, mal so. Dieselbe Grenze zieht die Karte (WET_DBZ ≈ 0,2 mm/h, darunter „Niesel“). Schauer bleiben Schauer.
 *  DWD: – (nach der Tropfengröße, bis 0,5 mm; die sagt kein Modell für alle Tage voraus). */
export const DRIZZLE_MAX = 0.2;

/** „Dauerregen“ bzw. „Anhaltender Schneefall“ als Tagestext (js/days.js: dayCode): ab mm in mindestens hours Stunden,
 *  ab darkMm mit dunkler statt heller Wolke. Gezählt wird wie beim Tagessymbol ab DRY_DAY_FROM Uhr, ohne die Nacht, heute
 *  samt den vergangenen Stunden. Mit hours regnet es mehr als die Hälfte dieser 18 Stunden. Die Stärke einer Stunde sagt
 *  darüber nichts: 30 mm in 22 Stunden sind Stunde für Stunde „Leichter Regen“. DWD: „mehrere Stunden mit geringer
 *  Intensität“ ohne Menge; Warnung vor Dauerregen ab 25 mm in 12 oder 30 mm in 24 Stunden (darkMm). */
export const LONG_RAIN = frozen({ mm: 10, hours: 10, darkMm: 25 });

// =====================================================================================================
// 3. Regen oder Schnee
// =====================================================================================================

/** cm Neuschnee je mm Wasser (Faktor von Open-Meteo, mit dem auch dessen Schneefall-Werte gerechnet sind).
 *  DWD: Neuschnee 50–150 kg/m³, also 1 mm ≈ 0,7–2 cm (Faustregel 1 cm). */
export const SNOW_CM_PER_MM = 0.7;

/** Anteil Schnee an der Menge, ab dem Radar, Modellkarte und Klima Schnee zeigen (sie kennen nur Regen oder Schnee). DWD: –. */
export const SNOW_SHARE = 0.5;

/** Art nach dem Schneeanteil der Menge, für Symbol, Text und das Zeichen vor dem Risiko (js/wx.js: kindOf): Schnee ab snow,
 *  Regen bis rain, dazwischen beides („Schneeregen“, am Tag „Regen und Schnee“). DWD: –. */
export const KIND_SHARE = frozen({ snow: 0.8, rain: 0.2 });
/** °C – Schneeanteil nach der Temperatur, wo es keine Menge gibt: bis SNOW_TEMP ganz Schnee, ab RAIN_TEMP ganz Regen. */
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
/** °C – ab hier zeigt die App Regen statt Schnee, auch wenn Modell oder Radar Schnee melden (js/wx.js: snowByTemp).
 *  Gemessen (sechs DWD-Stationen, September bis Dezember 2026): ab 3 °C in 1.163 Stunden mit Niederschlag kein Schnee
 *  und kein Schneeregen, bei 2 bis 3 °C in 4 von 73. DWD: – (eigene Wahl). */
export const SNOW_MAX_TEMP = 3;

// =====================================================================================================
// 4. Tropfen und Legende
// =====================================================================================================

/** Tropfen in der Vorschau nach Tagesmenge (mm): 1 an jedem Tag mit Regensymbol, 2 ab two, 3 ab three.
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

/** % effektive Bewölkung -> Symbol ohne Niederschlag: ab mostlyClear „Heiter“, ab partly „Wolkig“,
 *  ab mostlyCloudy „Stark bewölkt“, ab overcast „Bedeckt“, darunter „Sonnig“. */
export const CLOUD_CODE = frozen({ mostlyClear: 12, partly: 30, mostlyCloudy: 60, overcast: 85 });

/** min – so viel Sonne höchstens in einer Stunde mit Regen- oder Schneesymbol, dazu mindestens CLOUD_CODE.overcast
 *  Bewölkung (js/settle.js). Menge und Risiko kommen aus vielen Läufen, Wolken und Sonne aus einem Modell; ohne diese
 *  Regel stünde Regen neben voller Sonne. Gemessen (sechs Orte, Mai bis Dezember 2026): bei Regen im Mittel 1 bis 4 min. */
export const RAIN_SUN_MIN = 10;

/** [% effektive Bewölkung, Anteil der Stunde] – so viel Sonne höchstens in einer trockenen Stunde, dazwischen linear, unter
 *  dem ersten Punkt unbegrenzt (js/settle.js). Open-Meteo zählt Sonne nach der Strahlung und nennt auch bei „Bedeckt“ oft
 *  volle Sonnenstunden: gegen DWD-Messwerte im Mittel 1,2 bis 2,8 Stunden am Tag zu viel. Mit dieser Grenze (an gemessener
 *  Sonne und Bewölkung abgelesen; sechs Orte, Juni bis Dezember 2026, 718 Tage) liegt die Tagessumme morgen um 1,9 statt
 *  2,6 (Sommer) und 1,4 statt 1,6 Stunden (Herbst) daneben. DWD: –. */
export const SUN_LIMIT = frozen([[CLOUD_CODE.mostlyCloudy, 1], [75, 0.75], [CLOUD_CODE.overcast, 0.5], [100, 0.15]]);

/** Schauer („zwischendurch trocken, mit Sonne“) oder anhaltender Niederschlag? Mit mindestens share der möglichen Sonne zeigen
 *  Tag und Tagesabschnitt die Sonne im Regensymbol, darunter nicht – so passt es immer zu den Sonnenstunden (js/days.js:
 *  sunny). Unter minH Stunden Tageslicht entscheidet in den Abschnitten der Wettercode. DWD: – (eigene Wahl). */
export const SHOWER_SUN = frozen({ share: 1 / 3, minH: 1 });

/** Uhr – der Tag beginnt hier, für Symbol, Tageszeile, Risiko und Fazit: Regen davor gehört zur Nacht (js/days.js: byDay). */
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
/** Böen ab Tag fromDay (0 = heute) nur noch gerundet, mit „~“. Gemessen (sechs DWD-Stationen, Herbst 2026): Der mittlere Fehler
 *  wächst von 6 km/h am nächsten Tag auf 16 km/h nach sieben Tagen; von zwölf für dann angesagten Sturmböen kam jede zweite. */
export const GUST_ROUGH = frozen({ fromDay: 5, step: { kmh: 10, mph: 5, ms: 2 } });
/** km/h – ab hier „Sturmböen“ im Hinweis, und das Tagesfazit nennt die Böen vor allem Übrigen (DWD: Warnung vor Sturmböen ab 65) */
export const STORM_GUST_KMH = 65;
/** h – so viel Tageslicht muss ein Tag (heute: der Rest) noch haben, damit nur die hellen Stunden seinen Himmel bestimmen */
export const DAY_LIGHT_H = 2;
/** Tagesfazit im Wetterkopf (js/day-text.js) */
export const DAY_TEXT = frozen({
  halfFrom: 12, nightFrom: 21, // Uhr – ab hier „Heute noch …“ bzw. nur noch „Nacht“
  tomorrowFrom: 20, // Uhr – spätestens ab hier ein Satz zu morgen, sonst ab Sonnenuntergang
  gapH: 2,         // h – so kurze Regenpausen zählen zum Regen
  longH: 4,        // h – länger: „ab nachmittags“ statt „nachmittags“
  soonH: 2,        // h – Regen von jetzt, der bis dahin aufhört, steht nur als „Noch …, danach …“ da …
  soonMm: 5,       // mm – … außer er bringt mindestens so viel
  wetShare: 0.6,   // Anteil nasser Stunden, ab dem der ganze Tag als nass gilt
  showerPop: 40,   // % – ohne Regensymbol: ab hier „Schauer möglich“, ab SHOW_POP „meist trocken“
  dropsMm: 0.3, someMm: 1.5, // mm – bis dahin „ein paar Tropfen“ bzw. „etwas Regen“
  trendH: 6, trendSteps: 2, // h / Stufen der Bewölkung – ab so viel Tageslicht und Unterschied „erst …, später …“
  fogH: 2,         // h – ab so viel Nebel nennt ihn das Fazit
  sumMm: 5, muchMm: 8, // mm – darunter „leichter Regen“ an einem ganz nassen Tag; ab muchMm morgen „viel Regen“
  snowCm: 1, muchSnowCm: 5, // cm – darunter „etwas Schnee“, ab muchSnowCm „viel Schnee“
  gustKmh: 50, stormKmh: STORM_GUST_KMH, gustStep: 5, // km/h – ab hier nennt das Fazit Böen (DWD: Windböen ab 50), ab stormKmh weiter vorn, gerundet auf gustStep
  hotC: 30, warmNightC: 20, frostC: 0, // °C – heißer Tag, Tropennacht, Frost (Kenntage des DWD)
  // Tageszeiten bis zu dieser Uhrzeit: wann (at) und ab wann (from)
  parts: [{ to: 3, at: 'nach Mitternacht', from: 'ab Mitternacht' }, { to: 6, at: 'gegen Morgen', from: 'gegen Morgen' }, { to: 9, at: 'morgens', from: 'ab dem Morgen' },
    { to: 12, at: 'vormittags', from: 'ab vormittags' }, { to: 14, at: 'mittags', from: 'ab mittags' }, { to: 18, at: 'nachmittags', from: 'ab nachmittags' },
    { to: 21, at: 'abends', from: 'ab dem Abend' }, { to: 24, at: 'spätabends', from: 'ab dem späten Abend' }],
  // Regen von Anfang an, bis zu dieser Uhrzeit
  until: [{ to: 3, name: 'bis Mitternacht' }, { to: 6, name: 'bis in die Nacht' }, { to: 9, name: 'morgens' }, { to: 12, name: 'vormittags' }, { to: 14, name: 'bis zum Mittag' }, { to: 18, name: 'bis nachmittags' }, { to: 21, name: 'bis zum Abend' }, { to: 24, name: 'bis in den Abend' }],
});
/** km/h, ab denen der Kompass Windlinien bzw. einen pendelnden Pfeil zeigt. */
export const WIND_FX_KMH = frozen({ streaks: 3, sway: 1 });

// =====================================================================================================
// 7. UV und Sichtweite
// =====================================================================================================

/** UV-Index-Stufen (WHO): ab moderate „Mäßig“, high „Hoch“, veryHigh „Sehr hoch“, extreme „Extrem“. Es zählt der gerundete Wert, wie er dasteht (js/units.js: uvLevel). */
export const UV_LEVEL = frozen({ moderate: 3, high: 6, veryHigh: 8, extreme: 11 });
/** UV-Index, ab dem die Tagesabschnitte der Vorschau ihn nennen. */
export const UV_SHOW = 3;
/** m – Sichtweite: unter low „Sehr gering“ (Nebel), unter fair „Gering“, unter good „Mäßig“, unter veryGood „Gut“, sonst „Sehr gut“ */
export const VIS_LEVEL = frozen({ low: 1000, fair: 4000, good: 10000, veryGood: 20000 });

// =====================================================================================================
// 8. Luftdruck und Landschaft
// =====================================================================================================

/** Luftdruck-Tendenz: mehr als hpa Änderung in hours Stunden „steigend“ bzw. „fallend“ (sonst „konstant“). */
export const PRESSURE_TREND = frozen({ hpa: 1, hours: 3 });
/** hPa auf Meereshöhe – darunter „Tiefdruck“, darüber „Hochdruck“; normal: Mittel der Erde, min und max: Enden des Barometers; dayHpa: so viel Unterschied vom Anfang zum Ende eines Tages heißt „steigt“ bzw. „fällt“ */
export const PRESSURE_LEVEL = frozen({ low: 1005, high: 1021, normal: 1013, min: 980, max: 1046, dayHpa: 3 });
/**
 * Landschaft in der Sichtweite-Kachel (js/scene.js). rings: Höhen rund um den Ort [km, Anzahl]; Stadt: ab 200.000 Einwohnern im Umkreis
 * cityKm, ab 100.000 in townKm; Küste: mindestens seaPoints Punkte auf 0 m (ohne den äußeren Ring); Berge: Höhenunterschied ab relief (m),
 * hoch gelegene Orte (high) schon ab highRelief. clearM: ab dieser Sicht (m) sind Ferne, Mitte und Nähe ganz zu sehen, faint: so viel bleibt immer
 */
export const SCENE = frozen({ rings: [[2, 6], [5, 8], [10, 10]], cityKm: 9, townKm: 5, seaPoints: 3, relief: 450, high: 650, highRelief: 180, clearM: [16000, 5000, 600], faint: [0.05, 0.12, 0.5] });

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

/** Ab diesem Tag (0 = heute) zeigt die Vorschau den Median der Modelle statt der automatischen Modellwahl. */
export const MEDIAN_FROM_DAY = 2;
/**
 * Übergang zur Median-Temperatur (js/spread.js: blendRamp). Ohne ihn springt die Stundenkurve um Mitternacht vor
 * Tag MEDIAN_FROM_DAY von der automatischen Modellwahl auf den Median. Mit on: true gleitet sie in den letzten hours
 * Stunden davor linear hinüber (Gewicht des Medians 0 → 1); Tiefst- und Höchstwert des Vortags folgen der Kurve.
 */
export const BLEND = frozen({ on: true, hours: 12 });
/**
 * Ensemble (js/ensemble.js, Schalter on: false = einzelne Wettermodelle nach denselben Regeln, js/spread.js). Es bestimmt
 * Risiko und Menge an allen Tagen mit (js/rain.js), ab MEDIAN_FROM_DAY auch die Temperatur (gewichteter Median):
 * - hourMm: ein Lauf zählt in einer Stunde als nass ab so viel Niederschlag (jeder Tropfen, der messbar ist),
 * - wetMm: … in einem Tagesabschnitt oder am Tag ab so viel (WMO: 1 mm, nennenswerter Regen),
 * - minShare: Niederschlagssymbol und Menge ab diesem Anteil (RAIN_FROM),
 * - band: Spanne von … bis (Anteil der Läufe darunter: 10 % bis 90 %),
 * - fadeH: Reicht ein Dienst nicht bis zum letzten Tag, läuft sein Gewicht über so viele Stunden vor seinem Ende aus.
 */
export const ENSEMBLE = frozen({ on: true, wetMm: 1, hourMm: 0.1, minShare: RAIN_FROM / 100, band: [0.1, 0.9], fadeH: 48 });
/**
 * Heute und morgen (js/hires.js): Mini-Ensemble aus Feinmodellen (HIRES_MODELS) und den Läufen des Ensembles.
 * - on: Schalter, days: so viele Tage ab heute,
 * - wetMm: ein Modell bzw. Lauf (ENSEMBLE.hourMm) zählt in einer Stunde als nass ab so viel Niederschlag
 *   (wie Open-Meteos Regenrisiko: über 0,1 mm),
 * - Risiko und Menge = (1 − weight) · Ensemble + weight · Feinmodelle; die Feinmodelle zählen erst ab minModels (sonst
 *   nur das Ensemble),
 * - Gewitter: Stufe 1 (möglich) ab cape[0] J/kg CAPE oder lpi[0] J/kg Blitzpotenzial, Stufe 2 (wahrscheinlich) ab
 *   cape[1] bzw. lpi[1]; es zählt ab stormLevel. Das Symbol gibt es nur in nassen Stunden (RAIN_FROM); ab stormShare
 *   Regenrisiko steht „Gewitter möglich“ dabei. Ein Hinweis kommt erst bei Stufe 2 dazu (WARN_CONFIG.thunder.likely).
 *   Vorläufig: CAPE nach üblichen Stufen (schwach/mäßig labil), LPI nach Fällen.
 */
export const HIRES = frozen({ on: true, days: 2, wetMm: 0.1, minModels: 2, weight: 0.5,
  cape: frozen([300, 1000]), lpi: frozen([1, 5]), stormLevel: 1, stormShare: 0.3 });
/** Einstufung „einig“, „weitgehend einig“, „uneinig“ (js/spread.js: daySpreads).
 *  Temperatur und Risiko: uneinig ab unsure °C Spannbreite (oder ab unsureRain, wenn offen ist, ob es regnet), einig bis sure °C
 *  bei klarer Regenlage. Offen: angezeigtes Risiko zwischen rainSplit[0] und rainSplit[1]
 *  (ohne Anzeige der Anteil der Modelle, ab rainModels).
 *  Regenmenge an Regentagen: Liegt die Spanne mindestens gapMm auseinander, zählt das Verhältnis der höchsten zur niedrigsten
 *  Menge – ab factor[0] höchstens „weitgehend einig“, ab factor[1] eine Stufe schlechter als nach Temperatur und Risiko. */
export const SPREAD_LEVEL = frozen({ unsure: 6, unsureRain: 4, sure: 3, rainSplit: [0.25, 0.75], rainModels: 3, gapMm: 5, factor: [3, 5] });
/** Einzelne Wettermodelle statt des Ensembles (js/spread.js): Ihr Regenrisiko zählt nur, wo mindestens so viele so weit
 *  reichen, sonst das der Vorhersage. Ab Tag 11 sind es noch zwei, dann hieße „eins von beiden“ schon 50 %. */
export const SPREAD_RAIN_MODELS = 4;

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
/** Ersatz-Vorhersage (js/dwd-forecast.js, nur Deutschland), wenn Open-Meteo ausfällt: DWD-Stationsvorhersage über days Tage
 *  bis maxKm Entfernung, sobald die gespeicherte Vorhersage älter als afterH Stunden ist oder fehlt – bei
 *  einem Fehler sofort, ohne Antwort nach waitS Sekunden. */
export const FALLBACK = frozen({ afterH: 12, waitS: 6, days: 11, maxKm: 30 });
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
/** h – Starkregen: Summe über so viele Stunden (sum in WARN_CONFIG.rain) */
export const WARN_RAIN_SUM_H = 6;
/** h – Neuschnee: Summe über so viele Stunden (sum in WARN_CONFIG.snow) */
export const WARN_SNOW_SUM_H = 12;

/** Berechnete Warnungen je Art: ab welchem Wert (min/max/hour/sum) welche Stufe (level) mit welchem
 *  Titel (title, so in der App angezeigt). Die Einheiten stehen bei jeder Art. */
export const WARN_CONFIG = frozen({
  /** Windböen in km/h, wie beim DWD: Sturmböen 65–89 und schwere Sturmböen 90–104 (Stufe 2), orkanartige Böen ab 105
   *  (Stufe 3). Orkanböen ab 120 (3) und extreme ab 140 (4) heißen hier auch „Orkanartige Böen“, der Spitzenwert steht dabei. */
  gust: [
    { min: STORM_GUST_KMH, level: 2, title: 'Sturmböen' },
    { min: 90, level: 2, title: 'Schwere Sturmböen' },
    { min: 105, level: 3, title: 'Orkanartige Böen' },
  ],

  /** Frost: Lufttemperatur in °C. */
  frost: [
    { max: -10, level: 2, title: 'Strenger Frost' },
    { max: -20, level: 3, title: 'Extremer Frost' },
  ],

  /** Glätte: Schneefall bei höchstens snowTempMax °C, oder Regen bei rainTempMin … rainTempMax °C (Boden
   *  friert), jeweils ab precipMin mm/h (einzelne Zehntel zählen nicht): Stufe level. Gefrierender Regen (blackIce) ab
   *  precipMin ist „Glatteis“, Stufe blackIceLevel; gefrierender Niesel und kleinere Mengen bleiben „Glätte“. Warnt der DWD
   *  zu dieser Zeit nicht vor Glätte (nur Deutschland, wenn er erreichbar ist), gilt auch für „Glatteis“ level. */
  ice: { precipMin: 0.2, snowTempMax: 1, rainTempMin: -6, rainTempMax: 0, level: 2, blackIce: [66, 67], blackIceLevel: 3 },

  /** Starkregen: Stundenmenge (mm) oder 6-Stunden-Summe (mm).
   *  DWD: 15–25 / 1 h oder 20–35 / 6 h (Stufe 2), heftig 25–40 / 35–60 (3), extrem > 40 / > 60 (4).
   *  Dauerregen (DWD ab 25 mm in 12 h) gibt es hier nicht. */
  rain: [
    { hour: 15, sum: 20, level: 2, title: 'Starkregen' },
    { hour: 25, sum: 35, level: 3, title: 'Heftiger Starkregen' },
  ],
  /** Starkregen möglich: Die angezeigte Menge ist das Mittel aller Läufe, einzelne Güsse gehen darin unter. Darum ein
   *  Hinweis, sobald ein Anteil von share der Läufe und Feinmodelle die unterste Stufe von rain erreicht (js/runs.js:
   *  heavyHours). Geprüft an 1.062 Tagen: 3 von 7 Ereignissen erkannt wie mit dem einzelnen Modell, 10 statt 13 Hinweise. */
  rainMaybe: { share: 0.25, level: 2, title: 'Starkregen möglich' },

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
    { sum: 10, level: 2, title: 'Schneefall' },
    { sum: 15, level: 3, title: 'Starker Schneefall' },
  ],
});
/** Welche amtliche DWD-Gruppe (EC_GROUP, klein geschrieben; mehrere durch „;“ getrennt) welche berechnete Art
 *  ersetzt: Überschneiden sich die Zeiträume, entfällt der berechnete Hinweis. */
export const WARN_DWD_COVERS = frozen({
  wind: ['gust'], frost: ['frost'], slipperiness: ['ice'], rain: ['rain'], heat: ['heat'],
  thunderstorm: ['thunder'], hail: ['thunder'], snowfall: ['snow'],
});
