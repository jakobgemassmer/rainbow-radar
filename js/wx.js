// Fachregeln rund um Niederschlag und Wetter-Codes – an einer Stelle, damit Heute, Vorschau, Radar,
// Klima und Hochrechnung gleich urteilen. Rein, ohne Browser (auch von den Tests genutzt).

import { SNOW_CM_PER_MM, MIN_PRECIP, RAIN_RATE, SNOW_RATE, CLOUD_CODE } from './config/thresholds.js';
import { WET_CODES, SNOW_CODES, DRIZZLE_CODES, PLAIN_DRIZZLE_CODES, CLOUD_CODES, RATE_ROWS, FEW_CODES, isThunder, isFog } from './weathercodes.js';
// Die Zahlen stehen alle in js/config/thresholds.js; hier nur die Regeln.

/** Schneehöhe (cm) -> Wassermenge (mm) */
export const snowToMm = (cm) => cm / SNOW_CM_PER_MM;

// Tagesabschnitt mit Niederschlags-Symbol: ab SHOW_PRECIP in Summe. Tagessymbol und Tropfen folgen den
// Abschnitten (js/days.js: dayCode), so passen Tageszeile, Diagramm und Abschnitte immer zusammen.

// Code-Gruppen stehen bei der WMO-Tabelle (js/weathercodes.js); hier weitergereicht für die bisherigen Nutzer
export { WET_CODES, SNOW_CODES, DRIZZLE_CODES };
/** Code mit Niederschlag oder Gewitter (auch „Vereinzelt …“ 151/161/171) */
export const isPrecipCode = (c) => WET_CODES.has(c) || isThunder(c) || FEW_CODES.has(c);

/** Code nur nach Bewölkung (%): klar, leicht, wolkig, bedeckt (CLOUD_CODE) */
export const cloudCode = (cloud) => CLOUD_CODES[cloud == null || cloud >= CLOUD_CODE.overcast ? 3
  : cloud >= CLOUD_CODE.partly ? 2 : cloud >= CLOUD_CODE.mostlyClear ? 1 : 0];

// Die Modelle melden mitunter Regen- oder Schnee-Codes, obwohl keine messbare Menge fällt
// („Leichter Regen“ bei 0 mm). Dann zählt die Menge: Anzeige nach Bewölkung (meist „Bedeckt“).
/** Wetter-Code passend zur Menge: ohne Niederschlag Code der Bewölkung */
export function dryCode(code, precip, cloud) {
  if (!WET_CODES.has(code) || precip == null || precip >= MIN_PRECIP) return code;
  return cloudCode(cloud);
}

/** Codes, die der Radarabgleich nicht verändert: Gewitter, Nebel und das schon abgeglichene „Vereinzelt …“ */
export const keepCode = (code) => code == null || isThunder(code) || isFog(code) || FEW_CODES.has(code);

/**
 * Stärke nach mm/h: 0 leicht, 1 mäßig, 2 stark (RAIN_RATE / SNOW_RATE; mm/h Wasser aus dem Radar bzw.
 * abgeglichene Stundenmenge). Dieselben Schwellen und Wörter für Symbol und Satz (js/rain-soon.js: rainText).
 */
export function rateLevel(rate, snow) {
  const { moderate, heavy } = snow ? SNOW_RATE : RAIN_RATE;
  return rate < moderate ? 0 : rate < heavy ? 1 : 2;
}
/** Stark (Stufe 2): „Starker Regen“ / „Starker Schneefall“ */
export const isHeavy = (rate, snow) => rateLevel(rate, snow) === 2;

/** Code nach Stärke: Regen 61/63/65, Schnee 71/73/75 */
export function codeForRate(rate, snow) {
  return (snow ? RATE_ROWS.snow : RATE_ROWS.rain)[rateLevel(rate, snow)];
}

// Gleiche Art, Stärke nach Stufe: Regen, Schnee, Schauer, Schneeschauer (85 leicht, 86 stark)
const LEVELS = Object.values(RATE_ROWS);
/**
 * Code gleicher Art mit der Stärke nach mm/h (Radar misst, Modell rechnet). Niesel wird ab mäßiger Stärke
 * zu Regen (so viel ist kein Niesel); gefrierender Niederschlag und Schneegriesel bleiben.
 */
export function withRate(code, rate, snow) {
  const lv = rateLevel(rate, snow);
  const row = LEVELS.find((r) => r.includes(code));
  if (row) return row[lv];
  if (PLAIN_DRIZZLE_CODES.has(code)) return lv ? codeForRate(rate, false) : code;
  return code;
}
