// Zeiten: wie lange Daten gelten, wie lange auf Antworten gewartet wird, wie oft nachgesehen wird.
// Nur Werte, keine Logik. Einheit steht im Namen (_MIN Minuten, _S Sekunden, _MS Millisekunden).
// Animations- und Gestenzeiten der Oberfläche: Zeitleiste und Hinweise in js/config/display.js, Übergänge, die
// auch das CSS braucht, in css/tokens.css, reine Gestenzeiten oben in js/swipe.js, js/sheet.js, js/ptr.js.
//
// Hängt zusammen (prüft tests/config.test.mjs):
// - NOWCAST_STEP_MIN teilt den RainViewer-Takt (RV_STEP_S, js/config/sources.js) und die Radar-Reichweite
//   (RADAR_SPAN_MIN, js/config/thresholds.js) ohne Rest.

import { frozen } from './freeze.js';

// ---------------- Zwischenspeicher: so lange gelten Daten als aktuell ----------------

/** min – so lange gilt ein gespeicherter Abruf als aktuell (danach wird neu geladen) */
export const TTL_MIN = frozen({
  forecast: 15,       // Vorhersage (danach lädt die App neu, auch wenn sie offen bleibt); auch Favoritenliste
  spread: 60,         // Modellvergleich
  ensemble: 3 * 60,   // Ensemble (rechnet alle 6–12 Stunden neu; kostet rund 32 Abrufe je Ort)
  air: 60,            // Luftqualität und Pollen
  airShow: 12 * 60,   // gespeicherte Luft-/Pollenwerte beim Start noch zeigen
  sunObs: 10,         // Messwerte der vergangenen Stunden von heute (Sonne, Wolken, Regen)
  station: 10,        // aktuelle Temperatur der nächsten DWD-Station (Messwert-Anpassung)
  mosmix: 60,         // DWD-Stationsvorhersage (MOSMIX rechnet alle paar Stunden neu)
  hires: 60,          // Feinmodelle für heute und morgen (rechnen stündlich bis dreistündlich neu)
  warnings: 10,       // amtliche Warnungen
  radarList: 5,       // Liste der Radarbilder (höchstens so alt; sonst richtet sich das Neuladen nach dem Takt)
  rainPreload: 15,    // Vorladen: eine gespeicherte Hochrechnung so lange nicht neu rechnen
  model: 60,          // Modell-Raster der Radarkarte (Modelle rechnen stündlich neu; schont das Kontingent)
  favForecast: 60,    // Favoritenliste: geladene Vorhersage eines Favoriten statt der Sammelabfrage
  climateYear: 24 * 60, // Klima: unvollständiges Vorjahr (ERA5 kommt einige Tage verzögert) höchstens so oft nachladen
  climateYearFail: 5,  // Klima: Vorjahr nicht erreichbar – so lange nicht erneut fragen (die Mittelwerte stehen schon da)
  appUpdate: 60,      // neue App-Version: beim Zurückkehren in die App höchstens so oft nachfragen (beim Start immer)
});
/** s – ältere (gespeicherte) „jetzt“-Werte von Open-Meteo verwerfen, dann gelten die Stundenwerte */
export const LIVE_MAX_AGE_S = 3600;
/** h – fehlt die Sicht in dieser Stunde, gilt die nächstgelegene, höchstens so weit entfernt */
export const VIS_NEAR_H = 3;
/** min – nach einem Ratenlimit ohne genaue Angabe so lange warten: minute bei einem Minutenlimit, sonst unknown */
export const RATE_RETRY_MIN = frozen({ minute: 1, unknown: 5 });
/** s – Radarbilder dürfen so weit „in der Zukunft“ liegen (Uhren von Gerät und Server weichen ab) */
export const CLOCK_SKEW_S = 300;

/** h – Daten aus dem Zweig „data“ (js/daten.js) nur bis zu diesem Alter, sonst die Ersatzquelle: MOSMIX ab Ausgabe (stündlich neu),
 *  Satellitenbild ab Aufnahme (alle 3 h, rund 1 h später da) */
export const DATEN_MAX_AGE_H = frozen({ mosmix: 6, sat: 5 });

/** h – Zusatzdaten (js/place-cache.js) ohne neuen Abruf höchstens so lange zeigen, z. B. offline nach einem Neustart: Messwerte
 *  vergangener Stunden, aktuelle Temperatur, Stationsvorhersage, amtliche Warnungen (dazu nur, solange sie gelten) */
export const KEEP_H = frozen({ sunObs: 24, station: 2, mosmix: 24, warnings: 6, scene: 8760 }); // scene: Die Landschaft ändert sich nicht

/** Vorrat des Servers für Berlin (js/berlin.js): waitMs – so lange auf ihn warten, dann selbst abrufen; reuseMs – so lange gilt eine
 *  Antwort für alle, die danach fragen; failMs – nach einem Fehler so lange gar nicht fragen; rainMin, snowMin – älteres Radarbild
 *  bzw. Regen-oder-Schnee-Bild daraus nicht nehmen */
export const BERLIN_PACK = frozen({ waitMs: 800, reuseMs: 30000, failMs: 5 * 60 * 1000, rainMin: 20, snowMin: 40 });
/** ms – Zusatzdaten, die kurz nacheinander eintreffen, zusammen zeichnen: spätestens so lange nach der ersten (js/extras.js) */
export const GATHER_MS = 700;

/** ms – hat der eigene Server ein Radarbild nicht oder antwortet er nicht, so lange direkt laden (js/europe-tiles.js) */
export const EUROPE_PAUSE_MS = 5 * 60 * 1000;

// ---------------- Zeitlimits für Abrufe (ms) ----------------

/** ms – so lange auf eine Antwort warten, dann gilt der Abruf als fehlgeschlagen */
export const TIMEOUT_MS = frozen({
  fetch: 15000,        // Standard (Vorhersage, Modellvergleich, Luft)
  search: 8000,        // Ortssuche
  searchVariant: 4000, // Ortssuche: Varianten bei Tippfehlern (eine hängende hält die Liste nicht lange auf)
  reverse: 6000,       // Ortsname zum GPS-Standort
  radarList: 10000,    // Liste der Radarbilder
  dwdRadar: 20000,     // DWD-Radar über Bright Sky (ein Ausschnitt, alle Bilder auf einmal)
  sunObs: 10000,       // Messwerte der vergangenen Stunden von heute
  station: 8000,       // aktuelle Temperatur der nächsten DWD-Station
  mosmix: 10000,       // DWD-Stationsvorhersage über Bright Sky
  daten: 6000,         // Datei aus dem Zweig „data“ (js/daten.js), danach die Ersatzquelle
  warnings: 10000,     // amtliche Warnungen
  satellite: 20000,    // Satellitenbild der Wolken (ein Ausschnitt)
  wind: 6000,          // Höhenwind der Satellitenwolken (ohne ihn kommt das Bild ungezogen, statt zu warten)
  scene: 8000,         // Höhen rund um den Ort (Bild der Sichtweite-Kachel)
  climateNormal: 40000, // Klima: 30 Jahre Tageswerte
  climateYear: 20000,  // Klima: ein Jahr, Meerestemperatur
  model: 20000,        // Modell-Raster der Radarkarte
  europe: 4000,        // Kachel vom eigenen Server (js/europe-tiles.js), danach direkt von RainViewer
  tile: 15000,         // eine Radar- oder Abdeckungskachel (hängt sie, gälte sie sonst bis zum Neustart als „lädt“)
  store: 2000,         // Datenspeicher (IndexedDB) öffnen, sonst bleibt es in dieser Sitzung bei localStorage
  ncPrepare: 30000,    // Hochrechnung vorbereiten (Worker, ab Rechenbeginn); danach Worker neu, zuletzt Hauptthread
  ncAsk: 20000,        // Hochrechnung: einzelnes Bild (ebenso)
  tileWork: 10000,     // Radarkachel dekodieren oder malen im Worker (ebenso)
});

/** ms – Standort: erst schnell aus Netz/Cache (quick; die Position darf bis maxAge alt sein), dann einmal genau
 *  mit GPS (precise). answer: Frist über das Zeitlimit hinaus – manche Browser (Firefox: Berechtigungsabfrage
 *  weggeklickt) antworten nie; ohne Frist bliebe „Standort wird bestimmt …“ stehen und ein neuer Versuch gesperrt. */
export const GEO_MS = frozen({ quick: 8000, maxAge: 5 * 60 * 1000, precise: 20000, answer: 30000 });

// ---------------- Takt ----------------

/** min – Rechenschritt der Radar-Hochrechnung und von „Regen in X Minuten“ */
export const NOWCAST_STEP_MIN = 5;
/** RainViewer: neues Radarbild abholen */
export const RV_POLL = frozen({
  grace: 30,          // s – so lange nach der Bilduhrzeit ist ein Bild meist da
  retryMs: 10000,     // ms – ist es noch nicht da, so oft nachsehen …
  late: 10 * 60,      // s – … fehlt es länger, nur noch alle TTL_MIN.radarList (Störung bei RainViewer)
  safety: 2,          // vor dem fälligen Bild spätestens nach safety × TTL_MIN.radarList nachsehen
});
/** DWD-Radar über Bright Sky (js/dwd-radar.js): ein Bild alle 5 min, rund 4–6 min nach seiner Uhrzeit abrufbar.
 *  Wie RV_POLL; failMin: nach einem Fehler so lange RainViewer, dann neu versuchen. */
export const DWD_POLL = frozen({ grace: 270, retryMs: 20000, late: 15 * 60, safety: 2, failMin: 10 });
/** ms – Radarkarte, solange sie offen ist: so oft prüfen, ob ein neues Bild fällig ist (check; lädt nur
 *  dann), und spätestens so oft alles auffrischen (rebuild; auch im Modus „Bis morgen“) */
export const RADAR_REFRESH_MS = frozen({ check: 10000, rebuild: 60000 });
/** ms – Satellitenbild der Wolken (js/radar-satellite.js): caps – so lange gilt die bekannte neueste Uhrzeit;
 *  wind – Höhenwind je Gegend; retry – nach einem Fehler so lange das Modell zeigen; maxAge – älteres Bild nicht zeigen */
export const SAT_MS = frozen({ caps: 10 * 60 * 1000, wind: 30 * 60 * 1000, retry: 5 * 60 * 1000, maxAge: 6 * 3600 * 1000 });
/** ms – Modell-Raster höchstens so oft neu abfragen */
export const MODEL_MIN_INTERVAL_MS = 15000;
/** ms – App offen: so oft „Heute“ neu zeichnen und prüfen, ob die Vorhersage abgelaufen ist */
export const CLOCK_MS = 60000;
/** ms – Vorladen der Favoriten im Hintergrund */
export const PRELOAD_MS = frozen({
  gap: 250,           // Pause zwischen zwei Abrufen
  idle: 2000,         // höchstens so lange warten, bis der Browser Leerlauf meldet
  idleFallback: 50,   // Browser ohne Leerlauf-Meldung (requestIdleCallback): kurze Pause
  readyPoll: 300,     // so oft nachsehen, ob die sichtbare Ansicht fertig ist (sie hat Vorrang)
  ensembleDwell: 1000, // Ensemble eines gewählten Orts außerhalb der obersten Favoriten erst nach so langer Wahl (rund 32 Abrufe je Ort)
  climateDwell: 3000, // Klima des gewählten Orts erst vorladen, wenn er so lange gewählt bleibt (Durchklicken: rund 900 Abrufe je Ort)
  radarWait: 600,     // Radar vorladen: höchstens so lange warten, bis Heute seine Vorhersage hat (erst Heute, dann Radar)
  paintIdle: 200,     // Radar vorladen: vor jeder Kachel, die vorab gemalt wird, höchstens so lange auf Leerlauf warten
});
/** ms – Radarkacheln malen (js/radar-tiles.js): keep: gemalte, die so kurz zuvor gezeigt wurden, nicht verdrängen (eine
 *  Runde des Films); neighbors: auf noch ladende Nachbarkacheln (weicher Rand) höchstens so lange warten */
export const PAINT_MS = frozen({ keep: 20000, neighbors: 150 });
/** ms – neue App-Version wartet nach 'activate' noch (js/app-update.js): so lange danach erneut bitten */
export const SW_ACTIVATE_RETRY_MS = 1000;
/** … nach so vielen vergeblichen Bitten einmal neu laden (löst einen hängenden Wechsel in Chrome) */
export const SW_ACTIVATE_TRIES = 3;
/** ms – Blob-URLs von Bildern so lange behalten */
export const BLOB_KEEP_MS = 15000;

/** So lange muss ein einmaliger Tipp zu sehen sein, bis er als gesehen gilt (js/hint.js) */
export const HINT_SEEN_MS = 2000;
