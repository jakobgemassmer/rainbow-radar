// Fachregeln rund um Niederschlag und Wetter-Codes – an einer Stelle, damit Heute, Vorschau, Radar,
// Klima und Hochrechnung gleich urteilen. Rein, ohne Browser (auch von den Tests genutzt).

import { SNOW_CM_PER_MM, MIN_PRECIP, RAIN_RATE, SNOW_RATE, CLOUD_CODE, HIGH_CLOUD_WEIGHT, SNOW_SHARE, KIND_SHARE, SNOW_TEMP, RAIN_MIN_TEMP, SNOW_MAX_TEMP } from './config/thresholds.js';
import { WMO, WET_CODES, SNOW_CODES, TO_SNOW, TO_RAIN, PLAIN_DRIZZLE_CODES, CLOUD_CODES, RATE_ROWS, FEW_CODES, isThunder, isCloudCode } from './weathercodes.js';
// Die Zahlen stehen alle in js/config/thresholds.js; hier nur die Regeln.

/** Schneehöhe (cm) -> Wassermenge (mm) */
export const snowToMm = (cm) => cm / SNOW_CM_PER_MM;

/** Code mit Niederschlag oder Gewitter (auch „Vereinzelt …“ 151/161/171) */
export const isPrecipCode = (c) => WET_CODES.has(c) || isThunder(c) || FEW_CODES.has(c);

/**
 * Effektive Bewölkung (%) wie beim DWD (MOSMIX „Neff“: Mittel aus Gesamtbewölkung und tiefen/mittleren Wolken): Wo nur
 * hohe Schleierwolken stehen, durch die die Sonne scheint, zählen sie halb (HIGH_CLOUD_WEIGHT), alle anderen voll.
 * Tiefe und mittlere Wolken überlappen sich zufällig. Ohne Angabe zu den Schichten gilt die Gesamtbewölkung
 */
export function effectiveCloud(total, low, mid) {
  if (total == null || low == null || mid == null) return total ?? null;
  const lower = Math.min(total, 100 - ((100 - low) * (100 - mid)) / 100);
  return Math.round(lower + HIGH_CLOUD_WEIGHT * (total - lower));
}

// Untergrenzen der Stufen ab „Überwiegend sonnig“, in der Reihenfolge von CLOUD_CODES
const CLOUD_FROM = Object.values(CLOUD_CODE);
/** Code nur nach Bewölkung (%): eine der fünf Stufen (CLOUD_CODE); ohne Angabe „Bedeckt“ */
export const cloudCode = (cloud) => (cloud == null ? CLOUD_CODES.at(-1) : CLOUD_CODES[CLOUD_FROM.filter((from) => cloud >= from).length]);

// Die Modelle melden mitunter Regen- oder Schnee-Codes, obwohl keine messbare Menge fällt
// („Leichter Regen“ bei 0 mm). Dann zählt die Menge: Anzeige nach Bewölkung (meist „Bedeckt“).
// Auch die trockenen WMO-Codes 0–3 (Open-Meteo kennt nur vier Stufen) weichen der Stufe aus der Bewölkung.
/** Wetter-Code passend zu Menge und Bewölkung: ohne Niederschlag immer die Stufe der Bewölkung; Nebel bleibt */
export function dryCode(code, precip, cloud) {
  if (isCloudCode(code)) return cloud == null ? code : cloudCode(cloud);
  if (!WET_CODES.has(code) || precip == null || precip >= MIN_PRECIP) return code;
  return cloudCode(cloud);
}

/** Codes, die der Radarabgleich nicht verändert: Gewitter und das schon abgeglichene „Vereinzelt …“. Nebel weicht, wenn das
 *  Radar Regen misst – sonst stünde „Nebel“ neben „Leichter Regen hält an“ */
export const keepCode = (code) => code == null || isThunder(code) || FEW_CODES.has(code);

/**
 * Stärke nach mm/h: 0 leicht, 1 mäßig, 2 stark (RAIN_RATE / SNOW_RATE; mm/h Wasser aus dem Radar bzw.
 * abgeglichene Stundenmenge). Dieselben Schwellen und Wörter für Symbol und Satz (js/rain-soon.js: rainText).
 */
function rateLevel(rate, snow) {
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
 * zu Regen (so viel ist kein Niesel), Schneegriesel ebenso zu Schnee; gefrierender Niederschlag bleibt.
 */
export function withRate(code, rate, snow) {
  const lv = rateLevel(rate, snow);
  const row = LEVELS.find((r) => r.includes(code));
  if (row) return row[lv];
  if (PLAIN_DRIZZLE_CODES.has(code) || code === WMO.snowGrains) return lv ? codeForRate(rate, snow) : code;
  return code;
}

// Regen oder Schnee: Die Modelle melden bei Mischniederschlag um 0–3 °C oft einen Regen-Code, obwohl der
// Großteil der Menge als Schnee fällt (Schneeanteil = Schneehöhe ÷ 0,7 cm je mm). Das Symbol folgt dann
// dem überwiegenden Anteil – passend zu den Balken (blau/lila). Gefrierender Regen und Gewitter bleiben.
/** Gleiche Stärke, anderer Typ: snow true -> Schnee-Code, false -> Regen-Code */
export const precipType = (code, snow) => (snow ? TO_SNOW : TO_RAIN)[code] ?? code;
/** Anteil Schnee an der Menge (0…1) */
export const snowShare = (mm, cm) => (mm > 0 && cm > 0 ? Math.min(1, cm / SNOW_CM_PER_MM / mm) : 0);
// Eine Regel für „überwiegend Schnee“ (SNOW_SHARE) – Symbol, Balken, Radar, Hochrechnung, Klima und Modellzeile
/** Überwiegend Schnee bei einem Schneeanteil (0…1) */
export const snowMostly = (share) => share >= SNOW_SHARE;
/** Schnee? Zu kalt für Regen: ja, zu warm für Schnee: nein, dazwischen (und ohne Temperatur) wie angegeben */
export const snowByTemp = (snow, temp) => (temp == null ? snow : temp < RAIN_MIN_TEMP || (temp < SNOW_MAX_TEMP && snow));
/** Überwiegend Schnee nach Menge (mm) und Schneehöhe (cm) */
export const isSnowy = (mm, cm) => snowMostly(snowShare(mm, cm));
/** Mehrheit Schnee: n von total Punkten (bzw. Modellen) sind Schnee */
export const snowMajority = (n, total) => n >= total * SNOW_SHARE;
/** Wetter-Code nach dem überwiegenden Anteil (Regen/Schnee) der Menge; ohne Menge oder Schneeangabe unverändert */
export function typeCode(code, mm, cm) {
  if (!WET_CODES.has(code) || !(mm >= MIN_PRECIP) || cm == null) return code;
  return precipType(code, isSnowy(mm, cm));
}
/**
 * Art des Niederschlags für die Risiko-Angabe: 'rain' | 'snow' | 'mix'. Mit Menge nach dem Schneeanteil
 * (≥ 80 % Schnee, ≤ 20 % Regen, dazwischen gemischt), ohne Menge nach Symbol bzw. Temperatur (≤ 0 °C: Schnee).
 */
export function precipKind(mm, cm, code, temp) {
  if (mm >= MIN_PRECIP) { const s = snowShare(mm, cm); return s >= KIND_SHARE.snow ? 'snow' : s <= KIND_SHARE.rain ? 'rain' : 'mix'; }
  return SNOW_CODES.has(code) || (temp != null && temp <= SNOW_TEMP) ? 'snow' : 'rain';
}
