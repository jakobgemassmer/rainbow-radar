// WMO-Wettercodes (Open-Meteo) -> deutscher Text + Icon-Schlüssel

/** Eigene Codes „Vereinzelt …“ (nicht WMO) */
export const FEW = { drizzle: 151, rain: 161, snow: 171 };

/** Einzelne WMO-Codes beim Namen, wo Regeln sie brauchen */
export const WMO = { clear: 0, mostlyClear: 1, partly: 2, overcast: 3, fog: 45, rimeFog: 48, drizzle: 51, freezingDrizzle: 56, lightRain: 61, freezingRain: 66, lightSnow: 71, snowGrains: 77, thunder: 95, thunderMax: 99 };
/** Eigener Code „Stark bewölkt“ (nicht WMO: dort liegt zwischen 2 und 3 keine Stufe) */
export const MOSTLY_CLOUDY = 102;
/** Regen und Schnee zugleich: eine Stunde „Schneeregen“ (WMO 68, das Modell meldet ihn nicht) */
export const SLEET = 68;
/** Eigene Codes nur für den Tag (js/days.js: dayCode): gemischt sowie Dauerregen und anhaltender Schneefall [helle, dunkle Wolke] */
export const DAY = { mixed: 168, rain: [163, 165], snow: [173, 175] };
/** Codes nur nach Bewölkung: sonnig, heiter, wolkig, stark bewölkt, bedeckt (Index = Stufe) */
export const CLOUD_CODES = [WMO.clear, WMO.mostlyClear, WMO.partly, MOSTLY_CLOUDY, WMO.overcast];
/** Trocken und ohne Nebel: nur Bewölkung */
export const isCloudCode = (code) => CLOUD_CODES.includes(code);
/** Codes mit Niederschlag (ohne Gewitter 95–99 und ohne „Vereinzelt …“ 151/161/171) */
export const WET_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, SLEET, 71, 73, 75, 77, 80, 81, 82, 85, 86, DAY.mixed, ...DAY.rain, ...DAY.snow]);
/** Schnee-Codes (einschließlich „Vereinzelt Schnee“) */
export const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86, FEW.snow, ...DAY.snow]);
/** Regen und Schnee zugleich */
export const MIXED_CODES = new Set([SLEET, DAY.mixed]);
/** Niesel (vom Radar schlecht erfasst), auch gefrierender */
export const DRIZZLE_CODES = new Set([51, 53, 55, 56, 57]);
/** Niesel und leichter Regen: welcher von beiden, sagt die Menge (js/wx.js: lightCode) */
export const LIGHT_CODES = new Set([51, 53, 55, WMO.lightRain]);
/** Gleiche Art in den Stärken leicht / mäßig / stark (Schneeschauer kennt nur 85 leicht und 86 stark) */
export const RATE_ROWS = { rain: [61, 63, 65], snow: [71, 73, 75], showers: [80, 81, 82], snowShowers: [85, 85, 86] };
/** Eigene Codes „Vereinzelt …“ als Menge */
export const FEW_CODES = new Set(Object.values(FEW));
/** Gewitter (95, 96, 99) */
export const isThunder = (code) => code >= WMO.thunder && code <= WMO.thunderMax;
/** Gleiche Stärke, anderer Typ: Regen/Niesel/Schauer → Schnee bzw. Schnee → Regen */
export const TO_SNOW = { 51: 71, 53: 71, 55: 73, 61: 71, 63: 73, 65: 75, 80: 85, 81: 85, 82: 86, [SLEET]: 71, [DAY.mixed]: 71, [FEW.drizzle]: FEW.snow, [FEW.rain]: FEW.snow };
export const TO_RAIN = { 71: 61, 73: 63, 75: 65, 77: 61, 85: 80, 86: 81, [SLEET]: 61, [DAY.mixed]: 61, [FEW.snow]: FEW.rain };
/** Gefrierender Regen/Niesel -> ungefroren (js/settle.js: angezeigte Temperatur zu warm dafür) */
export const TO_THAWED = { 56: 51, 57: 55, 66: 61, 67: 65 };
/** Gefrierender Regen und Niesel */
export const isFreezing = (code) => code in TO_THAWED;
/**
 * Schauer -> anhaltender Niederschlag gleicher Stärke. Schauer sagen „zwischendurch trocken, mit Sonne“, ihr Symbol zeigt sie:
 * Das passt nicht zu „jetzt“ (Hero, Spalte „Jetzt“, Orte; ein Augenblick kennt kein „kurz“, dort heißt es wie im Satz zum
 * Radar „Leichter Regen“) und nicht zu Stunden und Tagen ohne Sonne (SHOWER_SUN).
 */
export const TO_STEADY = { 80: 61, 81: 63, 82: 65, 85: 71, 86: 75 };
/** Umgekehrt, für Tage und Abschnitte mit Sonne */
export const TO_SHOWERS = { 51: 80, 53: 80, 55: 80, 61: 80, 63: 81, 65: 82, 71: 85, 73: 85, 75: 86, 77: 85 };
/** Nebel (45, 48) */
export const isFog = (code) => code === WMO.fog || code === WMO.rimeFog;

const T = {
  0: ['Sonnig', 'Klar'],
  1: ['Heiter', 'Meist klar'], // kurz, damit es im Wetterkopf in eine Zeile passt
  2: ['Wolkig'],
  102: ['Stark bewölkt'], // eigener Code
  3: ['Bedeckt'],
  45: ['Nebel'],
  48: ['Gefrierender Nebel'],
  // Bewusst wenige Abstufungen: seltene Zwischenstufen werden der nächsten Hauptstufe zugeordnet
  51: ['Nieselregen'],
  53: ['Nieselregen'],
  55: ['Nieselregen'],
  56: ['Gefrierender Nieselregen'],
  57: ['Gefrierender Nieselregen'],
  61: ['Leichter Regen'],
  63: ['Regen'],
  65: ['Starker Regen'],
  66: ['Gefrierender Regen'],
  67: ['Gefrierender Regen'],
  68: ['Schneeregen'],
  71: ['Leichter Schneefall'],
  73: ['Schneefall'],
  75: ['Starker Schneefall'],
  77: ['Leichter Schneefall'], // Schneegriesel
  80: ['Leichte Regenschauer'],
  81: ['Regenschauer'],
  82: ['Heftige Regenschauer'],
  85: ['Leichte Schneeschauer'],
  86: ['Starke Schneeschauer'],
  95: ['Gewitter'],
  96: ['Gewitter mit Hagel'],
  99: ['Schweres Gewitter mit Hagel'],
  // Eigene Codes (nicht WMO), nur für „jetzt“: Radar und Modell uneins, ein paar Tropfen möglich (js/rain-soon.js)
  151: ['Vereinzelt Nieselregen'],
  161: ['Vereinzelt Regen'],
  171: ['Vereinzelt Schnee'],
  // Eigene Codes für den Tag (DAY)
  163: ['Dauerregen'],
  165: ['Dauerregen'],
  168: ['Regen und Schnee'],
  173: ['Anhaltender Schneefall'],
  175: ['Anhaltender Schneefall'],
};

export function wxText(code, isDay = true) {
  const t = T[code];
  if (!t) return 'Unbekannt';
  return !isDay && t[1] ? t[1] : t[0];
}

/** Himmel als Satzteil: dasselbe Wort wie das Symbol, „stark bewölkt“ */
export const skyWord = (code, isDay = true) => wxText(code, isDay).toLowerCase();

export function wxIconKey(code, isDay = true) {
  const dn = isDay ? 'day' : 'night';
  switch (code) {
    case 0: return `clear-${dn}`;
    case 1: return `mostly-clear-${dn}`;
    case 2: return `partly-${dn}`;
    case 102: return `mostly-cloudy-${dn}`;
    case 3: return 'cloudy';
    case 45: return 'fog';
    case 48: return 'fog-freezing';
    case 51: case 53: case 55: return 'drizzle';
    case 56: case 57: case 66: case 67: return 'freezing-rain';
    case 68: case 168: return 'sleet';
    case 61: return 'rain-light';
    case 63: case 163: return 'rain';
    case 65: case 165: return 'heavy-rain';
    case 71: case 77: return 'snow-light';
    case 73: case 173: return 'snow';
    case 75: case 175: return 'heavy-snow';
    case 80: return `showers-light-${dn}`;
    case 81: return `showers-${dn}`;
    case 82: return `heavy-showers-${dn}`;
    case 85: return `snow-showers-${dn}`;
    case 86: return `heavy-snow-showers-${dn}`;
    case 95: return 'thunder';
    case 96: return 'thunder-hail';
    case 99: return 'thunder-hail-heavy';
    case 151: return 'few-drizzle';
    case 161: return 'few-rain';
    case 171: return 'few-snow';
    default: return 'unknown';
  }
}

/**
 * Himmel im Wetterkopf (Heute, Tagesdetail): Tageszeit (on-day hell, on-night dunkel – im hellen und dunklen
 * Modus gleich) und Wetterlage (sky-…, Farben in css/tokens.css)
 */
export function skyClass(code, isDay) {
  if (code == null) return 'sky-none';
  return `${isDay ? 'on-day' : 'on-night'} sky-${skyKind(code)}`;
}
function skyKind(code) {
  if (code === WMO.clear || code === WMO.mostlyClear) return 'clear';
  if (code === WMO.partly) return 'partly';
  if (code === MOSTLY_CLOUDY || code === FEW.drizzle || code === FEW.rain) return 'cloudy';
  if (code === WMO.overcast) return 'overcast';
  if (isFog(code)) return 'fog';
  if (isThunder(code)) return 'storm';
  return SNOW_CODES.has(code) ? 'snow' : 'rain';
}
