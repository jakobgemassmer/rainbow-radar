// Einheiten-Umrechnung und Formatierung. Die API liefert immer metrisch
// (°C, km/h, hPa, mm, m); umgerechnet wird nur bei der Anzeige.
import { getSettings } from './state.js';
import { UV_LEVEL, VIS_LEVEL, BEAUFORT_KMH } from './config/thresholds.js';
import { LOCALE } from './config/display.js';

/** mm je Zoll (Niederschlag in inch) */
const MM_PER_INCH = 25.4;
/** cm je Zoll (Schnee in inch) */
const CM_PER_INCH = 2.54;
/** km/h je mph (Wind) */
const KMH_PER_MPH = 1.609344;
/** m je Meile (Sichtweite) */
const M_PER_MILE = KMH_PER_MPH * 1000;
/** Sichtweite: unter 1 km auf so viele m gerundet; ab so vielen km bzw. Meilen „über …“ */
const VIS_STEP_M = 50, VIS_TOP = 50;
/** km/h je m/s (Wind) */
const KMH_PER_MS = 3.6;
/** inHg je hPa (Luftdruck) */
const INHG_PER_HPA = 0.0295299830714;
/** °F = °C · 9/5 + 32 */
const F_PER_C = 9 / 5;
/** °F bei 0 °C */
const F_OFFSET = 32;
/** Himmelsrichtungen der Windrose (16) */
const COMPASS_POINTS = 16;

/** °C → °F; °F → °C; Temperaturdifferenz °C → °F */
const cToF = (c) => c * F_PER_C + F_OFFSET;
export const fToC = (f) => (f - F_OFFSET) / F_PER_C;
export const cToFDiff = (d) => d * F_PER_C;
/** mm → in */
export const mmToIn = (mm) => mm / MM_PER_INCH;

const nf = new Map();
const num = (v, d = 0) => {
  let f = nf.get(d);
  if (!f) nf.set(d, (f = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d })));
  // typografisches Minus (U+2212) statt Bindestrich – überall gleich, auch neben „−3 °C“ aus tempRange
  return f.format(Object.is(Math.round(v * 10 ** d), -0) ? 0 : v).replace('-', '−');
};
export const fmtNum = num;
const nfShort = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });
/** Zahl mit so vielen Nachkommastellen wie nötig (höchstens 2): 1 · 1,5 · 0,25 */
export const fmtNumShort = (v) => nfShort.format(v).replace('-', '−');

export const UNIT_OPTIONS = {
  temp: [['c', '°C'], ['f', '°F']],
  wind: [['kmh', 'km/h'], ['mph', 'mph'], ['ms', 'm/s']],
  pressure: [['hpa', 'hPa'], ['inhg', 'inHg']],
  precip: [['mm', 'mm'], ['in', 'in']],
};

const valid = (v) => v != null && !Number.isNaN(v);

export function temp(c, withUnit = false) {
  if (!valid(c)) return '–';
  return num(Math.round(tempValue(c))) + (withUnit ? (getSettings().temp === 'f' ? ' °F' : ' °C') : '°');
}
/** Liegt c unter der Grenze (beide °C), so wie beide dastehen? −0,3° steht als 0° da und ist kein Frost */
export const tempBelow = (c, limit) => Math.round(tempValue(c)) < Math.round(tempValue(limit));
/** Bereich "12 bis 15 °C" (gleiche Werte: "12 °C") */
export function tempRange(lo, hi) {
  if (!valid(lo) || !valid(hi)) return '–';
  const f = getSettings().temp === 'f';
  const a = Math.round(tempValue(lo)), b = Math.round(tempValue(hi));
  return (a === b ? num(a) : `${num(a)} bis ${num(b)}`) + (f ? ' °F' : ' °C');
}
const REST = 1e6; // Rechenrest: 14,499999999999998 ist 14,5 – sonst stünde der Tag mit 14° neben seiner Stunde mit 15°
export const tempValue = (c) => Math.round((getSettings().temp === 'f' ? cToF(c) : c) * REST) / REST;

export function windValue(kmh) {
  const u = getSettings().wind;
  return u === 'mph' ? kmh / KMH_PER_MPH : u === 'ms' ? kmh / KMH_PER_MS : kmh;
}
export const windUnit = () => ({ kmh: 'km/h', mph: 'mph', ms: 'm/s' })[getSettings().wind] || 'km/h';
export function wind(kmh, withUnit = true) {
  if (!valid(kmh)) return '–';
  const v = windValue(kmh);
  return num(v, getSettings().wind === 'ms' && v < 10 ? 1 : 0) + (withUnit ? ' ' + windUnit() : '');
}
/** Spanne in km/h: „60–70 km/h“; gleiche Werte „um 65 km/h“, nach oben offen (hi null) „über 140 km/h“, nach unten „bis 85 km/h“ */
export function windSpan(lo, hi) {
  if (lo == null) return `bis ${wind(hi)}`;
  if (hi == null) return `über ${wind(lo)}`;
  return lo === hi ? `um ${wind(lo)}` : `${wind(lo, false)}–${wind(hi)}`;
}

/**
 * Böen weit voraus, in der eingestellten Einheit auf step gerundet: „~70 km/h“. Nie unter dem Wind, der daneben steht
 * („23 km/h, Böen ~20“).
 */
export function gustRough(kmh, windKmh, step, withUnit = true) {
  if (!valid(kmh)) return '–';
  const by = step[getSettings().wind] ?? step.kmh, floor = valid(windKmh) ? Math.ceil(Math.round(windValue(windKmh)) / by) * by : 0;
  return '~' + num(Math.max(floor, Math.round(windValue(kmh) / by) * by)) + (withUnit ? ' ' + windUnit() : '');
}

export function pressure(hpa) {
  if (!valid(hpa)) return '–';
  return getSettings().pressure === 'inhg' ? num(hpa * INHG_PER_HPA, 2) + ' inHg' : String(Math.round(hpa)) + ' hPa';
}

const visUnits = () => (getSettings().wind === 'mph' ? { by: M_PER_MILE, unit: 'mi' } : { by: 1000, unit: 'km' });
export const visUnit = () => visUnits().unit;
export const visValue = (m) => m / visUnits().by;
/** Sichtweite: „350 m“, „4,5 km“, „12 km“, „über 50 km“; bei Wind in mph in Meilen */
export function visibility(m) {
  if (!valid(m)) return '–';
  const { by, unit } = visUnits(), miles = unit === 'mi', v = m / by;
  if (!miles && m < 1000 - VIS_STEP_M / 2) return `${num(Math.max(VIS_STEP_M, Math.round(m / VIS_STEP_M) * VIS_STEP_M))} m`;
  return v > VIS_TOP ? `über ${VIS_TOP} ${unit}` : `${num(v, v < 10 ? 1 : 0)} ${unit}`;
}
/** Wort zur Sichtweite; fog: Das Wetter meldet Nebel – dann lobt es die Sicht nicht */
export const visWord = (m, fog = false) => (fog && m >= VIS_LEVEL.good ? 'Nebel in der Nähe' : m < VIS_LEVEL.low ? 'Sehr gering' : m < VIS_LEVEL.fair ? 'Gering' : m < VIS_LEVEL.good ? 'Mäßig' : m < VIS_LEVEL.veryGood ? 'Gut' : 'Sehr gut');

export const precipUnit = () => (getSettings().precip === 'in' ? 'in' : 'mm');
/** Niederschlag in der eingestellten Einheit mit den angezeigten Nachkommastellen */
function precipParts(mm) {
  const inch = getSettings().precip === 'in';
  const v = inch ? mmToIn(mm) : mm;
  return { v, d: inch ? 2 : v > 0 && v < 10 ? 1 : 0, inch };
}
export function precip(mm, withUnit = true) {
  if (!valid(mm)) return '–';
  const { v, d, inch } = precipParts(mm);
  return num(v, d) + (withUnit ? (inch ? ' in' : ' mm') : '');
}
/** Schneehöhe als Zahl und Einheit, wie eingestellt */
export const snowValue = (cm) => (precipUnit() === 'in' ? cm / CM_PER_INCH : cm);
export const snowUnit = () => (precipUnit() === 'in' ? 'in' : 'cm');
/** Schneehöhe in der eingestellten Einheit: „2,1 cm“, „0,8 in“; digits: Nachkommastellen in cm (Zoll immer eine) */
export const snowDepth = (cm, digits = 1) => `${num(snowValue(cm), precipUnit() === 'in' ? 1 : digits)} ${snowUnit()}`;
/** Zahlenwert, wie precip ihn zeigt (gerundet, eingestellte Einheit): z. B. „zeigt die Anzeige mehr als 0?“ */
export function precipShown(mm) {
  if (!valid(mm)) return 0;
  const { v, d } = precipParts(mm);
  return Number(v.toFixed(d));
}

export const percent = (v) => (valid(v) ? num(Math.round(v)) + ' %' : '–');

const DIRS = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const DIR_LONG = { N: 'Nord', O: 'Ost', S: 'Süd', W: 'West' };
const compass = (deg) => (valid(deg) ? DIRS[Math.round((((deg % 360) + 360) % 360) / (360 / COMPASS_POINTS)) % COMPASS_POINTS] : '–');
/** Ausgeschrieben für Screenreader, z. B. "Nordnordost" */
export const compassLong = (deg) =>
  valid(deg)
    ? compass(deg).split('').map((c) => DIR_LONG[c].toLowerCase()).join('').replace(/^./, (c) => c.toUpperCase())
    : '';

/** UV-Index, wie er überall steht: ganze Zahl. Stufe, Farbe und Schwellen gehören zu ihr */
export const uvIndex = (value) => Math.round(value);
export function uvLevel(value) {
  if (!valid(value)) return { label: '–', cls: '' };
  const uv = uvIndex(value);
  if (uv < UV_LEVEL.moderate) return { label: 'Niedrig', cls: 'uv-low' };
  if (uv < UV_LEVEL.high) return { label: 'Mäßig', cls: 'uv-mod' };
  if (uv < UV_LEVEL.veryHigh) return { label: 'Hoch', cls: 'uv-high' };
  if (uv < UV_LEVEL.extreme) return { label: 'Sehr hoch', cls: 'uv-vhigh' };
  return { label: 'Extrem', cls: 'uv-ext' };
}

/** Beaufort-Beschreibung (deutsch) für Windgeschwindigkeit in km/h */
export function beaufortText(kmh) {
  if (!valid(kmh)) return '';
  const limits = BEAUFORT_KMH;
  const names = ['Windstill', 'Leiser Zug', 'Leichte Brise', 'Schwache Brise', 'Mäßige Brise', 'Frische Brise',
    'Starker Wind', 'Steifer Wind', 'Stürmischer Wind', 'Sturm', 'Schwerer Sturm', 'Orkanartiger Sturm', 'Orkan'];
  let i = 0;
  while (i < limits.length && kmh >= limits[i]) i++;
  return names[i];
}
