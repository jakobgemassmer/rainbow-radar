// Fachregeln rund um Niederschlag und Wetter-Codes – an einer Stelle, damit Heute, Vorschau, Radar,
// Klima und Hochrechnung gleich urteilen. Rein, ohne Browser (auch von den Tests genutzt).

import { WARN_CONFIG, SNOW_CM_PER_MM, MIN_PRECIP, RAIN_RATE, SNOW_RATE, DRIZZLE_MAX, CLOUD_CODE, HIGH_CLOUD_WEIGHT, SNOW_SHARE, KIND_SHARE, RAIN_MIN_TEMP, SNOW_MAX_TEMP } from './config/thresholds.js';
import { tempSnow } from './temps.js';
import { WMO, WET_CODES, SNOW_CODES, MIXED_CODES, SLEET, TO_SNOW, TO_RAIN, TO_STEADY, LIGHT_CODES, CLOUD_CODES, RATE_ROWS, FEW_CODES, isThunder, isFreezing, isCloudCode } from './weathercodes.js';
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

// Untergrenzen der Stufen ab „Heiter“, in der Reihenfolge von CLOUD_CODES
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

const NEAR = 1e-9; // Rechenrest: 0,56 cm ÷ 0,7 ÷ 1 mm soll genau 0,8 sein, (0,1 + 0,2 + 0,3) ÷ 3 genau 0,2
/** Leichter Regen nach mm/h: bis DRIZZLE_MAX „Nieselregen“, gefrierend ebenso */
export const lightCode = (rate, freezing = false) => (rate <= DRIZZLE_MAX + NEAR ? (freezing ? WMO.freezingDrizzle : WMO.drizzle) : freezing ? WMO.freezingRain : WMO.lightRain);

/** Code nach Stärke: Niesel 51, Regen 61/63/65, Schnee 71/73/75 */
export function codeForRate(rate, snow) {
  const code = (snow ? RATE_ROWS.snow : RATE_ROWS.rain)[rateLevel(rate, snow)];
  return LIGHT_CODES.has(code) ? lightCode(rate) : code;
}

// Gleiche Art, Stärke nach Stufe: Regen, Schnee, Schauer, Schneeschauer (85 leicht, 86 stark)
const LEVELS = Object.values(RATE_ROWS);
/**
 * Code gleicher Art mit der Stärke nach mm/h (Radar misst, Modell rechnet). Niesel ist die unterste Stufe von Regen (lightCode),
 * auch gefrierend; Schneegriesel wird ab mäßiger Stärke zu Schnee, Schneeregen hat keine Stufen.
 */
export function withRate(code, rate, snow) {
  if (isFreezing(code)) return lightCode(rate, true);
  if (LIGHT_CODES.has(code) || RATE_ROWS.rain.includes(code)) return codeForRate(rate, snow);
  const lv = rateLevel(rate, snow), row = LEVELS.find((r) => r.includes(code));
  if (row) return row[lv];
  return code === WMO.snowGrains && lv ? codeForRate(rate, snow) : code;
}
/** Code gleicher Art, mindestens mäßig („Regen“, „Schneefall“); Schneeschauer kennen nur leicht und stark. Alle anderen Codes bleiben */
export function atLeastModerate(code) {
  if (code === RATE_ROWS.snowShowers[0]) return RATE_ROWS.snowShowers.at(-1);
  if (LIGHT_CODES.has(code)) return RATE_ROWS.rain[1];
  const row = LEVELS.find((r) => r.includes(code));
  return row ? row[Math.max(1, row.indexOf(code))] : code === WMO.snowGrains ? RATE_ROWS.snow[1] : code;
}
/** Nennt der Code selbst schon starken Regen oder Schneefall? */
export const isHeavyCode = (code) => LEVELS.some((r) => r.at(-1) === code);
/** „Glatteis“ (sonst „Glätte“): gefrierender Regen, kein Niesel, ab dieser Menge – für den Hinweis und das Fazit */
export const isBlackIce = (code, mm) => WARN_CONFIG.ice.blackIce.includes(code) && mm >= WARN_CONFIG.ice.precipMin;
/** Schauer-Code ohne Sonne: anhaltender Niederschlag gleicher Stärke (alle anderen Codes bleiben) */
export const steady = (code, rate) => (code in TO_STEADY ? withRate(TO_STEADY[code], rate, SNOW_CODES.has(code)) : code);

// Regen oder Schnee: Die Modelle melden bei Mischniederschlag um 0–3 °C oft einen Regen-Code, obwohl der
// Großteil der Menge als Schnee fällt (Schneeanteil = Schneehöhe ÷ 0,7 cm je mm). Symbol und Text folgen dann
// dem Anteil (kindOf) – passend zu den Balken (blau/lila). Gefrierender Regen und Gewitter bleiben.
/** Gleiche Stärke, anderer Typ: snow true -> Schnee-Code, false -> Regen-Code */
export const precipType = (code, snow) => (snow ? TO_SNOW : TO_RAIN)[code] ?? code;
/** Anteil Schnee an der Menge (0…1) */
export const snowShare = (mm, cm) => (mm > 0 && cm > 0 ? Math.min(1, cm / SNOW_CM_PER_MM / mm) : 0);
// Eine Regel für „überwiegend Schnee“ (SNOW_SHARE), wo es nur Regen oder Schnee gibt: Radar, Hochrechnung, Modellkarte, Klima
/** Überwiegend Schnee bei einem Schneeanteil (0…1) */
export const snowMostly = (share) => share >= SNOW_SHARE;
/** Schnee? Zu kalt für Regen: ja, zu warm für Schnee: nein, dazwischen (und ohne Temperatur) wie angegeben */
export const snowByTemp = (snow, temp) => (temp == null ? snow : temp < RAIN_MIN_TEMP || (temp < SNOW_MAX_TEMP && snow));
/** Überwiegend Schnee nach Menge (mm) und Schneehöhe (cm) */
export const isSnowy = (mm, cm) => snowMostly(snowShare(mm, cm));
/** Mehrheit Schnee: n von total Punkten (bzw. Modellen) sind Schnee */
export const snowMajority = (n, total) => n >= total * SNOW_SHARE;
/** Die eine Regel für Regen, Schnee oder beides ('rain' | 'snow' | 'mix') nach dem Schneeanteil (KIND_SHARE) – für Symbole,
 *  Texte und das Zeichen vor dem Risiko, von der Stunde bis zum Tag */
export const kindOf = (share) => (share >= KIND_SHARE.snow - NEAR ? 'snow' : share <= KIND_SHARE.rain + NEAR ? 'rain' : 'mix');
/** Art, die ein Code mit Niederschlag nennt; Gewitter: null (sagt nichts darüber) */
export const codeKind = (code) => (isThunder(code) ? null : MIXED_CODES.has(code) ? 'mix' : SNOW_CODES.has(code) ? 'snow' : 'rain');
/** Was ein Code vor allem meldet: 'storm' | 'ice' (gefrierend) | 'mix' | 'snow' | 'rain', null: trocken. Danach richten sich
 *  Symbol, Tageszeile und Fazit; die Wörter dazu: js/config/display.js (RAIN_WORDS) */
export const codeSort = (code) => (!isPrecipCode(code) ? null : isThunder(code) ? 'storm' : isFreezing(code) ? 'ice' : codeKind(code));
/** Code gleicher Stärke zum Schneeanteil: Regen, Schneeregen oder Schnee; gefrierender Regen und Gewitter bleiben */
export function kindCode(code, share) {
  if (isFreezing(code) || isThunder(code)) return code;
  const kind = kindOf(share);
  return kind === 'mix' ? SLEET : precipType(code, kind === 'snow');
}
/** Wetter-Code zur Menge einer Stunde: Art nach dem Schneeanteil, Stärke nach mm; ohne Menge oder Schneeangabe unverändert */
export function typeCode(code, mm, cm) {
  if (!WET_CODES.has(code) || !(mm >= MIN_PRECIP) || cm == null) return code;
  const share = snowShare(mm, cm);
  return withRate(kindCode(code, share), mm, kindOf(share) === 'snow');
}
/** Art des Niederschlags für die Risiko-Angabe (kindOf): nach der Menge, ohne Menge nach dem Symbol, sonst der Temperatur */
export function precipKind(mm, cm, code, temp) {
  if (mm >= MIN_PRECIP) return kindOf(snowShare(mm, cm));
  if (isPrecipCode(code)) return codeKind(code) ?? 'rain';
  return temp == null ? 'rain' : kindOf(tempSnow(temp));
}
