// Feinparameter der Rechenverfahren: Radar-Hochrechnung, Modellbild der Karte, Glättung der Radarkacheln –
// und wie viel die App im Speicher behält. Nur Werte, keine Logik. Die Werte sind an echten Radarbildern
// geeicht (siehe Kommentare in den genannten Dateien); Änderungen ändern das Bild, nicht nur die Anzeige.

import { frozen } from './freeze.js';

// ---------------- Radar-Hochrechnung (js/nowcast.js) ----------------

/** Radar-Hochrechnung: Bewegung aus älteren Bildern schätzen und das neueste Bild damit weiterschieben */
export const NOWCAST = frozen({
  dbzDiv: 10,           // Stärke einer Zelle = dBZ / dbzDiv (mindestens minIntensity)
  cell: 4,              // px je Rasterzelle der Bewegungsschätzung
  minIntensity: 0.3,    // Mindestgewicht eines Niederschlagspixels (Intensität ≈ dBZ / 10)
  minSamples: 8,        // so viele nasse Zellen braucht ein Vergleich, sonst zählt er nicht
  pathPenalty: 0.002,   // leichte Bevorzugung kleiner Wege beim Blockvergleich
  maxSpeedKmh: 150,     // Suche je Bildpaar bis zu dieser Zuggeschwindigkeit
  maxShift: 20,         // Zellen – Suchweite, wenn keine Geschwindigkeit vorgegeben ist
  window: 24,           // Zellen – Fenster der lokalen Schätzung
  step: 12,             // Zellen – Abstand der lokalen Fenster
  localDiv: 6,          // lokale Suche: Suchweite / localDiv (um die globale Bewegung herum)
  wetCell: 0.05,        // Zelle gilt als nass ab dieser Intensität …
  wetShare: 0.04,       // … und ein Fenster zählt ab diesem Anteil nasser Zellen
  fillSigma: 1.6,       // Lücken füllen: Reichweite (Fenster) des gewichteten Mittels
  globalPull: 0.05,     // Lücken füllen: schwacher Zug zur globalen Bewegung
  pairs: { minMin: 5, maxMin: 40, count: 3 }, // ältere Bilder für die Bewegung: Abstand und Anzahl
  longFromMin: 20,      // langfristige Schätzung nur aus einem Paar mit mindestens diesem Abstand
  shortUntilMin: 10,    // bis hierhin zählt allein das Mittel aller Paare …
  longFromLeadMin: 30,  // … ab hier allein das längste Paar, dazwischen fließend
  snowCell: 16,         // px – ortsfestes Schnee-Raster
  snowMinPx: 4,         // so viele Niederschlagspixel braucht eine Zelle des Schnee-Rasters
  snowFillPasses: 8,    // Lücken im Schnee-Raster so viele Zellen weit von den Nachbarn füllen
  snowMask: 4,          // px – Schnee-Maske der Hochrechnung für die Schneeflocken der Karte
  minZoom: 3,           // gerechnet wird bei Zoom minZoom … RV_TILE.maxZoom (js/config/sources.js)
  margin: { km: 150, minPx: 192, maxPx: 512 }, // Rand für hereinziehende Niederschläge
  tiles: { small: 6, large: 10, smallDevice: 4 }, // Kacheln je Richtung; small auf Geräten mit ≤ smallDevice GB/Kernen
  point: { radiusKm: 2, nearKm: 30, zoom: 7, viewDeg: 0.02, maxTiles: 3, minRadiusPx: 1.5 }, // „Regen in X Minuten“
});

/** Wolkige Struktur (fraktales Rauschen): Wellenlängen der Stufen (Zellen) und Abnahme je Stufe */
export const NOISE = frozen({ octaves: [10, 5, 2.5, 1.25], decay: 0.55 });

// ---------------- Modellbild der Radarkarte (js/model-render.js, js/radar-model.js) ----------------

/** Bezugszoom des Modell-Rasters (Weltpixel) – Gitter, Rauschen und Windversatz rechnen hierin */
export const MODEL_ZOOM = 7;

/** Modellbild (Niederschlag aus Vorhersagewerten, wo es kein Radar gibt, z. B. „Bis morgen“) */
export const MODEL_IMG = frozen({
  noiseSize: 512,       // Rauschfeld in Zellen (gespiegelt fortgesetzt)
  noiseCell: 4,         // Weltpixel je Rauschzelle (~4 km)
  noiseSeed: 20240607,
  strat: 1.4,           // Landregen: Schwankung um das Mittel, keine Löcher
  cellsFrom: 0.48, cellsExp: 1.4, cellsGain: 32, // Schauer: einzelne Zellen mit kräftigem Kern (mengentreu geeicht)
  convUnknown: 0.5,     // Schaueranteil, wenn das Modell keinen liefert
  snowFillPasses: 6,    // Schneeanteil: Punkte ohne Niederschlag so weit von Nachbarn übernehmen
  coarse: 4,            // px – Zwischenraster für die bikubische Interpolation
  edgeMin: 0.06,        // mm/h – darunter nichts; …
  edgeWidth: 0.3,       // … darüber weicher Rand dieser Breite
});

/** Wolkenebene der Radarkarte (Bewölkung laut Modell) */
export const MODEL_CLOUDS = frozen({
  min: 0.08,            // Bedeckung (0…1), darunter nichts
  noiseScale: 2,        // Rauschen gröber als beim Niederschlag
  noiseAmp: 0.5, noiseDamp: 0.6, // Struktur: Stärke, bei dichter Bedeckung schwächer
  floor: 0.1, gamma: 1.15, // Deckkraft ab floor, Verlauf
  minAlpha: 0.01,
  scale: 3,             // Bild in 1/scale der Kartenauflösung (der Browser glättet)
  minPx: 32,
});

/** Wolken aus dem Satellitenbild (js/radar-satellite.js): Helligkeit -> Bedeckung 0…1, getrennt für das Farbbild
 *  (Tag: helle Wolken über dunklem Land) und das Infrarotbild (Nacht, grau: kalte Wolken hell). Nachts sieht der
 *  Satellit tiefe Wolken kaum: dann zählt auch das Modell, zu modelShare, der stärkere Wert gewinnt. */
export const SAT_CLOUDS = frozen({
  lum: [0.3, 0.59, 0.11], // Helligkeit aus Rot, Grün, Blau
  day: { lo: 120, hi: 230 }, // Farbbild: darunter klar, darüber dicht
  night: { lo: 85, hi: 165 }, // Infrarotbild
  greyMax: 12,          // Farbunterschied (max − min) darunter: grau – Infrarotbild, wenn die Sonne …
  dayElev: 5,           // … tiefer als so viele Grad steht (sonst eine weiße Wolke am Tag)
  cell: 16,             // px – Sonnenhöhe je Feld dieser Größe
  gamma: 1.1,
  modelShare: 0.7,      // nachts: Modell-Bedeckung zu 70 %
  nightMin: 0.01,       // Anteil Nachtpixel, ab dem das Modell dazukommt
  nightPoints: 120,     // Rasterpunkte des Modells dafür (statt MODEL_GRID.maxPoints)
  scale: 2,             // Bild in 1/scale der Kartenauflösung (der Browser glättet)
  maxPx: 1024, minPx: 64,
  coarse: 4,            // erstes Bild (nicht im Speicher): zuerst 1/4 so breit, der Server liefert es schneller
  pad: 0.15,            // Rand um den Ausschnitt (Anteil), Verschieben und Zoomen ohne neues Bild
  snapPx: 256,          // Gebiet auf ganze Kacheln gerundet: gleiche Abfrage, Bild aus dem eigenen Speicher
  windGrid: 3,          // Höhenwind auf 3 × 3 Punkten über dem Ausschnitt (ein Aufruf)
  warpMinPx: 0.5,       // Bildpunkte – ziehen alle Felder bis auf so viel gleich, wird nur das ganze Bild verschoben
  blendFromMin: 60,     // ab +60 Minuten langsam ins Modell überblenden …
  blendToMin: 90,       // … bei +90 Minuten (Ende der Zeitleiste) ganz
});

/** Gitter der Modell-Abfrage: wie dicht die Punkte im Kartenausschnitt liegen und wie viele abgefragt werden */
export const MODEL_GRID = frozen({
  spacing: 8,           // Weltpixel – engstes Gitter; gröber in Stufen von √2
  slack: 1.15,          // so viel mehr Punkte als verlangt sind erlaubt
  maxStep: 40,          // Sicherheitsgrenze der Stufen
  keyDecimals: 3,       // Nachkommastellen der Gitterpunkte (Schlüssel im Zwischenspeicher)
  maxPoints: 240,       // Rasterpunkte je Kartenausschnitt (ein Aufruf)
  perRequest: 300,      // Punkte je Abfrage
  maxImagePx: 1400, minImagePx: 64, // Bildgröße: etwa ein Bildpixel je Kartenpixel, begrenzt
  snowMaskPx: 4,        // px je Feld der Schnee-Maske im Modellbild
});

// ---------------- Radarkacheln (js/radar-tiles.js) ----------------

/** Speicherformat der Radarwerte: Bit 0–6 = round(dBZ · scale), Bit 7 = Schnee (7 Bit · 1,5 → bis 84 dBZ) */
export const DBZ_CODE = frozen({ scale: 1.5, snowBit: 128 });

/** Geglättete Darstellung: Radius (px) für dBZ und Schneeanteil, weicher Rand (dBZ), Farbtabelle bis maxDbz
 *  in Schritten von lutStep dBZ; Schneeanteil nur, wo mindestens minWeight Niederschlag in der Nähe ist.
 *  blurSnow rundet die Grenze Regen/Schnee, snowEdge macht sie schmal: Faktor um den Anteil 0,5 (1 = über die ganze
 *  Glättung gemischt, 3 = etwa 4 px Übergang, sonst reine Farben) */
export const RADAR_PAINT = frozen({ blurDbz: 1, blurSnow: 6, snowEdge: 3, fade: 3, maxDbz: 75, lutStep: 0.25, minWeight: 1e-3 });

/** „Grob zuerst“ (RainViewer, js/radar-tiles.js): Bis die feine Kachel da ist, zeigt die Karte nach waitMs die eine Stufe
 *  gröbere, vergrößert und um dbzShift dBZ schwächer (grobe Kacheln zeigen Regen etwas zu breit und zu stark; so passt
 *  die Fläche im Mittel); ist die gröbere noch nicht da, sieht sie alle retryMs nach. Ist sie ganz trocken, ist es die
 *  feine auch (wird nicht abgerufen) */
export const RADAR_COARSE = frozen({ dbzShift: 3, waitMs: 120, retryMs: 300 });

// ---------------- Kontingent (Open-Meteo, frei: 600 Abrufe je Minute, 5000 je Stunde, 10000 je Tag) ----------------

/**
 * Kontingent-Bremse (js/api.js): Abrufe, gewichtet wie bei Open-Meteo (je Ort ein Abruf; mehr als perCallVars Werte
 * oder perCallDays Tage zählen anteilig mehr). Ab brake × hour in der letzten Stunde oder brake × day am Tag (UTC) ruhen
 * Vorladen und Modellraster, damit Vorhersage, Radar und Klima für den gewählten Ort weiter laden. Ab brake × minute
 * wartet das Vorladen nur die Minute ab (das Klima eines Orts zählt allein rund 800).
 */
export const QUOTA = frozen({ minute: 600, hour: 5000, day: 10000, brake: 0.6, perCallVars: 10, perCallDays: 14 });

// ---------------- Speicher ----------------

/** Namensraum im localStorage (js/state.js; js/theme-boot.js liest die Einstellungen mit eigener Kopie) */
export const STORAGE_NS = 'rr:v1:';
/** So beginnen alle Caches der App: rr-shell-v… (sw.js), SAT_STORE und TILE_STORE (sources.js). Alle Apps unter
 *  einer github.io-Adresse teilen sich den Speicher; am Anfang des Namens erkennt wipeDevice (js/state.js) die eigenen */
export const CACHE_NS = 'rr-';
/** Worker für Radarkacheln (js/tile-worker.js) und Hochrechnung (js/nowcast-worker.js): tilePool Worker, wenn das Gerät außerdem spareCores Kerne hat
 *  (Hauptthread, Hochrechnung); tileJobs Aufgaben zugleich je Worker (eine wartet schon, während er die andere rechnet;
 *  mehr nicht, sonst entschiede er statt der App, was zuerst dran ist); nach strikes Ausfällen (Fehler, Zeitlimit) rechnet der
 *  Hauptthread, auch bei der Hochrechnung */
export const WORKER = frozen({ tilePool: 2, spareCores: 2, tileJobs: 2, strikes: 2 });

/** Höchstzahl gespeicherter Einträge je Art (die ältesten fallen heraus) */
export const STORE = frozen({
  tiles: 500,           // Radarkacheln je Speicher: geladene und selbst gerechnete (DWD), je ~32 MB
  painted: 320,         // gemalte Radarkacheln (je 256 KB; ein Film des DWD-Radars hat etwa 19 Bilder × 15 Kacheln)
  colors: 20000,        // gemerkte Farbe → dBZ
  images: 80,           // gerechnete Modell- und Wolkenbilder
  coverage: 16,         // Abdeckungskarten
  memPlaces: 30,        // Orte im Arbeitsspeicher (amtliche Warnungen, gemessener Sonnenschein, aufbereitete Vorhersage)
  modelPoints: 6000,    // Punkte des Modell-Rasters
  rain: 16,             // gespeicherte „Regen in X Minuten“: alle Favoriten (vorgeladen) und zuletzt gesuchte Orte
  climate: 40,          // Orte mit Klimadaten (alle Favoriten werden vorgeladen)
  climatePreload: 2,    // Klima vorladen nur für so viele oberste Favoriten (kostet rund 900 Abrufe je Ort)
  ensemblePreload: 4,   // Ensemble vorladen nur für so viele oberste Favoriten (kostet rund 32 Abrufe je Ort)
  // Vorhersage, Modellvergleich, Ensemble (verdichtet) und Luft je Ort (zusammen etwa 120 KB): Platz für alle Favoriten, den gewählten
  // und einen gerade gesuchten Ort, mindestens für minPlaces Orte
  perPlace: 4, minPlaces: 3, extraPlaces: 2,
});
