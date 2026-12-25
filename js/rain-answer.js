// Die Antwort auf „Regnet es gleich bei mir?“ oben auf „Heute“. Sie steht immer da, in einem von vier Zuständen:
//   rain  es fällt etwas oder kommt bald (Satz: js/rain-soon.js, rainText)
//   dry   das Radar sieht nichts, mit der Uhrzeit, bis zu der das gilt
//   none  kein Radarbild: hier misst keins, oder es ist nicht erreichbar – dann sagt die Vorhersage, wie lange es trocken bleibt
//   busy  wird gerade berechnet
// Reine Funktionen (ohne Browser testbar).
import { rainText } from './rain-soon.js';
import { isPrecipCode } from './wx.js';
import { WMO, SNOW_CODES, isThunder, isCloudCode, wxText } from './weathercodes.js';
import { isRainHour } from './days.js';
import { fmtTime, fmtHour, dayKey } from './time.js';
import { fmtNum } from './units.js';
import { HOUR_COUNT } from './config/display.js';
import { NOWCAST } from './config/tuning.js';

/** Trocken laut Radar; p: Punkte der Hochrechnung (timeline), now: Wetter-Code von jetzt */
export function dryText(p, tz, now = null) {
  const till = fmtTime(p.at(-1).t, tz);
  // Der Kopf nennt gerade doch etwas: Das Radar sieht in der Nähe Echos, am Ort aber keinen richtigen Regen
  if (isThunder(now)) return { code: now, title: 'Gewitter in der Nähe möglich', sub: `Am Ort bis mind. ${till} kein Regen` };
  if (isPrecipCode(now)) {
    const snow = SNOW_CODES.has(now);
    return { code: now, title: `Nur vereinzelt ${snow ? 'Flocken' : 'Tropfen'}`, sub: `Bis mind. ${till} kein richtiger ${snow ? 'Schnee' : 'Regen'}` };
  }
  const code = isCloudCode(now) ? now : WMO.overcast;
  return { code, title: `Trocken bis mindestens ${till}`, sub: p.some((x) => x.cover > 0) ? 'Regen nur in der Nähe' : `Kein Regen im Umkreis von ${fmtNum(NOWCAST.point.radiusKm)} km` };
}

/** Ohne Radar: was die Vorhersage der nächsten Stunden sagt */
function forecastSays(d) {
  const { time, code } = d.hourly, from = d.hourIndex, end = Math.min(time.length, from + HOUR_COUNT);
  if (isRainHour(d, from)) return `Laut Vorhersage jetzt: ${wxText(code[from])}`;
  for (let i = from + 1; i < end; i++) if (isRainHour(d, i)) {
    const next = dayKey(time[i], d.tz) === dayKey(time[from], d.tz) ? '' : 'morgen ';
    return `Laut Vorhersage bis ${next}${fmtHour(time[i], d.tz)} trocken`;
  }
  return `Laut Vorhersage ${end - from - 1} Stunden trocken`;
}

/**
 * @param d     Daten von „Heute“ (ctx.today.data)
 * @param p     Punkte der Hochrechnung (ctx.today.p) oder null
 * @param radar Stand des Radars am Ort (js/extras.js: rainState): 'ok', 'busy', 'none' oder 'error'
 * @returns { state, title, sub, code } – code null: kein Wettersymbol
 */
export function rainAnswer(d, p, radar) {
  if (p?.length) {
    const wet = rainText(p, d.tz, d.current.code);
    return wet ? { state: 'rain', ...wet } : { state: 'dry', ...dryText(p, d.tz, d.current.code) };
  }
  if (radar === 'busy') return { state: 'busy', title: 'Regen wird berechnet …', sub: 'Radar am Ort', code: null };
  return { state: 'none', title: radar === 'none' ? 'Hier misst kein Regenradar' : 'Radar gerade nicht erreichbar', sub: forecastSays(d), code: null };
}
