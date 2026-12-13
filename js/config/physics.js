// Naturkonstanten, Umrechnungen und feste Formeln – keine Stellschrauben: hier steht, was nicht von der App
// abhängt. Gesammelt, damit jede Zahl genau einmal vorkommt (vorher teils doppelt in mehreren Dateien).

import { frozen } from './freeze.js';

// ---------------- Erde und Karte ----------------

/** km – mittlerer Erdradius (Abstand zweier Orte) */
export const EARTH_RADIUS_KM = 6371;
/** km – Erdumfang am Äquator (Kilometer je Kartenpixel) */
export const EARTH_CIRCUMFERENCE_KM = 40075;
/** Grad – Web-Mercator reicht bis ±85,05° (darüber/darunter wird begrenzt) */
export const MERCATOR_MAX_LAT = 85;
/** ° – gültige geografische Breite (±) */
export const MAX_LAT = 90;
/** Grad – Modell-Raster nur bis hierhin (oberhalb ist das Raster zu verzerrt) */
export const MODEL_MAX_LAT = 80;
/** px – Kantenlänge einer Kartenkachel (Web-Mercator, auch RainViewer) */
export const TILE_PX = 256;

// ---------------- Radar: Reflektivität ↔ Niederschlag ----------------

/** Marshall-Palmer: Z = a · R^b (Z in mm⁶/m³, R in mm/h); dBZ = 10 · log10(Z) */
export const ZR = frozen({ a: 200, b: 1.6 });

// ---------------- Sonne ----------------

/** Grad – Neigung der Erdachse; Sonnendeklination = TILT · sin(2π/365 · (Tag − SPRING_DAY)) */
export const AXIAL_TILT = 23.44;
/** Tag im Jahr mit Deklination 0 (Frühlingsanfang ≈ 22. März) */
export const SPRING_DAY = 81;
/** Tage je Jahr (ohne Schalttag) */
export const YEAR_DAYS = 365;
/** Grad Erddrehung je Stunde */
export const DEG_PER_HOUR = 15;
/** Tag im Jahr der Monatsmitte (Januar … Dezember, ohne Schalttag) */
export const MONTH_MID_DAY = frozen([15.5, 45, 74.5, 105, 135.5, 166, 196.5, 227.5, 258, 288.5, 319, 349.5]);

// ---------------- Einheiten ----------------

/** mm je Zoll (Niederschlag in inch) */
export const MM_PER_INCH = 25.4;
/** cm je Zoll (Schnee in inch) */
export const CM_PER_INCH = 2.54;
/** m je Meile (Sichtweite) */
export const M_PER_MILE = 1609.344;
/** km/h je mph (Wind) */
export const KMH_PER_MPH = 1.609344;
/** km/h je m/s (Wind) */
export const KMH_PER_MS = 3.6;
/** inHg je hPa (Luftdruck) */
export const INHG_PER_HPA = 0.0295299830714;
/** °F = °C · 9/5 + 32 */
export const F_PER_C = 9 / 5;
/** °F bei 0 °C */
export const F_OFFSET = 32;
/** Himmelsrichtungen der Windrose (16) */
export const COMPASS_POINTS = 16;
