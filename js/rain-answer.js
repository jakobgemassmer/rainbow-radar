// Die Antwort auf „Regnet es gleich bei mir?“ oben auf „Heute“. Sie steht immer da, in einem von vier Zuständen:
//   rain  es fällt etwas oder kommt bald (Satz: js/rain-soon.js, rainText)
//   dry   das Radar sieht nichts, mit der Uhrzeit, bis zu der das gilt
//   none  kein Radarbild: hier misst keins, oder es ist nicht erreichbar – dann sagt die Vorhersage, wie lange es trocken bleibt
//   busy  wird gerade berechnet
// Reine Funktionen (ohne Browser testbar).
import { rainText } from './rain-soon.js';
import { isPrecipCode, precipKind } from './wx.js';
import { WMO, SNOW_CODES, isThunder, isCloudCode, wxText } from './weathercodes.js';
import { dayRain, isRainHour, todayIndex } from './days.js';
import { dryWord } from './day-story.js';
import { max } from './stats.js';
import { fmtTime, fmtHour, dayKey } from './time.js';
import { fmtNum } from './units.js';
import { HOUR_COUNT } from './config/display.js';
import { NOWCAST } from './config/tuning.js';
import { RAIN_RATE, DAY_TEXT } from './config/thresholds.js';

/** Trocken laut Radar; d: Daten von „Heute“, p: Punkte der Hochrechnung (timeline) */
function dryText(d, p) {
  const { tz } = d, end = p.at(-1).t, till = fmtTime(end, tz), now = d.current.code;
  // Der Kopf nennt gerade doch etwas: Das Radar sieht in der Nähe Echos, am Ort aber keinen richtigen Regen
  if (isThunder(now)) return { code: now, title: 'Gewitter in der Nähe möglich', sub: `Am Ort bis mind. ${till} kein Regen` };
  if (isPrecipCode(now)) {
    const snow = SNOW_CODES.has(now);
    return { code: now, title: `Nur vereinzelt ${snow ? 'Flocken' : 'Tropfen'}`, sub: `Bis mind. ${till} kein richtiger ${snow ? 'Schnee' : 'Regen'}` };
  }
  const code = isCloudCode(now) ? now : WMO.overcast, { time } = d.hourly;
  // Die Stundenleiste zeigt in dieser Zeit doch etwas: sagen, woher das eine und das andere kommt
  const wet = time.findIndex((t, i) => i > d.hourIndex && t < end && isRainHour(d, i));
  if (wet > 0) return { code, title: `Laut Radar trocken bis ${till}`, sub: `Vorhersage ab ${fmtHour(time[wet], tz)}: ${wxText(d.hourly.code[wet])}` };
  const echo = p.filter((x) => x.echo);
  return { code, title: `Trocken bis mindestens ${till}`,
    sub: echo.length ? (echo.some((x) => x.rate >= RAIN_RATE.moderate) ? 'Radar zeigt ein Echo, wohl kein Regen' : 'Radar zeigt nur schwaches Echo') : p.some((x) => x.cover > 0) ? 'Regen nur in der Nähe' : `Kein Regen im Umkreis von ${fmtNum(NOWCAST.point.radiusKm)} km` };
}

/** Ohne Radar: was die Vorhersage der nächsten Stunden sagt. Ohne Regensymbol entscheidet das Risiko, mit denselben Grenzen und Wörtern
 *  wie im Fazit (js/day-story.js: dryWord): Neben „Schauer möglich“ steht nicht „trocken“ */
function forecastSays(d) {
  const h = d.hourly, { time, code } = h, from = d.hourIndex, end = Math.min(time.length, from + HOUR_COUNT);
  const clock = (i) => `${dayKey(time[i], d.tz) === dayKey(time[from], d.tz) ? '' : 'morgen '}${fmtHour(time[i], d.tz)}`;
  if (isRainHour(d, from)) return `Laut Vorhersage jetzt: ${wxText(code[from])}`;
  for (let i = from + 1; i < end; i++) if (isRainHour(d, i)) return `Laut Vorhersage bis ${clock(i)} trocken`;
  const pop = (h.pop ?? []).slice(from, end), at = pop.findIndex((x) => x >= DAY_TEXT.showerPop), k = from + at;
  if (at >= 0) return `Laut Vorhersage ${at ? `ab ${clock(k)} ` : ''}${dryWord(pop[at], precipKind(h.precip[k], h.snow[k], code[k], h.temp?.[k]))}`;
  // Das Risiko des Tages liegt über dem jeder einzelnen Stunde: Dann ist offen, wann
  const ti = todayIndex(d, time[from]), risk = d.daily?.popMax?.[ti] ?? 0;
  if (risk >= DAY_TEXT.showerPop) return `Laut Vorhersage heute ${dryWord(risk, dayRain(d, ti).kind)}`;
  return `Laut Vorhersage ${end - from - 1} Stunden ${dryWord(Math.max(risk, max(pop.filter((x) => x != null)) ?? 0)) ?? 'trocken'}`;
}

/** Vorhersage fehlt noch oder ist nicht erreichbar: Das Radar allein kann trotzdem antworten */
const noForecast = (tz) => ({ tz, current: { code: null }, hourIndex: 0, hourly: { time: [] } });

/**
 * Dieselbe Antwort für „Heute“ und die Leiste der Radarkarte.
 * @param data  Daten des Orts wie in „Heute“ (today.data) oder null
 * @param p     Punkte der Hochrechnung (today.p) oder null
 * @param radar Stand des Radars am Ort (js/extras.js: rainState): 'ok', 'busy', 'none' oder 'error'
 * @param tz    Zeitzone, solange data fehlt
 * @returns { state, title, sub, code } – code null: kein Wettersymbol
 */
export function rainAnswer(data, p, radar, tz = 'UTC') {
  const d = data ?? noForecast(tz);
  if (p?.length) {
    const wet = rainText(p, d.tz, d.current.code);
    return wet ? { state: 'rain', ...wet } : { state: 'dry', ...dryText(d, p) };
  }
  if (radar === 'busy') return { state: 'busy', title: 'Regen wird berechnet …', sub: 'Radar am Ort', code: null };
  return { state: 'none', title: radar === 'none' ? 'Kein Regenradar verfügbar' : 'Radar gerade nicht erreichbar', sub: data ? forecastSays(d) : radar === 'none' ? '' : 'Bitte später noch einmal versuchen', code: null };
}
