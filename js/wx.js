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
 * Code nach Stärke: Regen bis 2,5 / 7,6 mm/h leicht / mäßig / stark, Schnee bis 1 / 4 (mm/h Wasser
 * aus dem Radar bzw. abgeglichene Stundenmenge).
 */
export function codeForRate(rate, snow) {
  if (snow) return rate < 1 ? 71 : rate < 4 ? 73 : 75;
  return rate < 2.5 ? 61 : rate < 7.6 ? 63 : 65;
}
