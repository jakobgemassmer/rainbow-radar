// Fachregeln rund um Niederschlag und Wetter-Codes – an einer Stelle, damit Heute, Vorschau, Radar,
// Klima und Hochrechnung gleich urteilen. Rein, ohne Browser (auch von den Tests genutzt).

/** 1 mm Wasser ≈ 0,7 cm Neuschnee */
export const SNOW_CM_PER_MM = 0.7;
/** Schneehöhe (cm) -> Wassermenge (mm) */
export const snowToMm = (cm) => cm / SNOW_CM_PER_MM;

// Schwellen für „nass“ – je nach Zweck verschieden, aber jede nur hier:
/** mm – kleinste Menge, die Open-Meteo ausweist: darunter passt kein Regen-/Schnee-Code (Stunde) */
export const MIN_PRECIP = 0.1;
/** mm – ab hier wird Niederschlag angezeigt: Tropfen, Regenangabe in Vorschau und Tagessymbol */
export const SHOW_PRECIP = 0.2;
/** % – Regenrisiko, ab dem es in den Tagesabschnitten angezeigt wird */
export const SHOW_POP = 20;
// Tagesabschnitt mit Niederschlags-Symbol: ab SHOW_PRECIP in Summe. Tagessymbol und Tropfen folgen den
// Abschnitten (js/days.js: dayCode), so passen Tageszeile, Diagramm und Abschnitte immer zusammen.

/** Codes mit Niederschlag (ohne Gewitter 95–99 und ohne „Vereinzelt …“ 151/161/171) */
export const WET_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86]);
/** Schnee-Codes (einschließlich „Vereinzelt Schnee“) */
export const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86, 171]);
/** Niesel (vom Radar schlecht erfasst) */
export const DRIZZLE_CODES = new Set([51, 53, 55, 56, 57]);
/** Code mit Niederschlag oder Gewitter (auch „Vereinzelt …“ 151/161/171) */
export const isPrecipCode = (c) => WET_CODES.has(c) || c >= 95;

/** Code nur nach Bewölkung (%): klar, leicht, wolkig, bedeckt */
export const cloudCode = (cloud) => (cloud == null || cloud >= 85 ? 3 : cloud >= 45 ? 2 : cloud >= 15 ? 1 : 0);

// Die Modelle melden mitunter Regen- oder Schnee-Codes, obwohl keine messbare Menge fällt
// („Leichter Regen“ bei 0 mm). Dann zählt die Menge: Anzeige nach Bewölkung (meist „Bedeckt“).
/** Wetter-Code passend zur Menge: ohne Niederschlag Code der Bewölkung */
export function dryCode(code, precip, cloud) {
  if (!WET_CODES.has(code) || precip == null || precip >= MIN_PRECIP) return code;
  return cloudCode(cloud);
}

/** Codes, die der Radarabgleich nicht verändert: Gewitter und Nebel */
export const keepCode = (code) => code == null || code >= 95 || code === 45 || code === 48;

/**
 * Stärke nach mm/h: 0 leicht, 1 mäßig, 2 stark – Regen bis 2,5 / 7,6, Schnee bis 1 / 4 (mm/h Wasser aus
 * dem Radar bzw. abgeglichene Stundenmenge). Dieselben Schwellen und Wörter für Symbol und Satz (js/rain-soon.js: rainText).
 */
export function rateLevel(rate, snow) {
  const [a, b] = snow ? [1, 4] : [2.5, 7.6];
  return rate < a ? 0 : rate < b ? 1 : 2;
}
/** Stark (Stufe 2): „Starker Regen“ / „Starker Schneefall“ */
export const isHeavy = (rate, snow) => rateLevel(rate, snow) === 2;

/** Code nach Stärke: Regen 61/63/65, Schnee 71/73/75 */
export function codeForRate(rate, snow) {
  return (snow ? [71, 73, 75] : [61, 63, 65])[rateLevel(rate, snow)];
}

// Gleiche Art, Stärke nach Stufe: Regen, Schnee, Schauer, Schneeschauer (85 leicht, 86 stark)
const LEVELS = [[61, 63, 65], [71, 73, 75], [80, 81, 82], [85, 85, 86]];
/**
 * Code gleicher Art mit der Stärke nach mm/h (Radar misst, Modell rechnet). Niesel wird ab mäßiger Stärke
 * zu Regen (so viel ist kein Niesel); gefrierender Niederschlag und Schneegriesel bleiben.
 */
export function withRate(code, rate, snow) {
  const lv = rateLevel(rate, snow);
  const row = LEVELS.find((r) => r.includes(code));
  if (row) return row[lv];
  if (code === 51 || code === 53 || code === 55) return lv ? codeForRate(rate, false) : code;
  return code;
}
