// Temperatur geändert: was sich mitändern muss. Alle Schritte, die an der Temperatur drehen (Messwert, MOSMIX,
// Übergang, Median der Modelle), gehen hier durch – sonst passten gefühlte Temperatur, Feuchte oder Tageswerte nur
// nach einem Teil von ihnen. Regen oder Schnee und das Symbol leitet am Ende js/settle.js ab.
import { relHumidity, dewPoint } from './math.js';
import { SNOW_TEMP, RAIN_TEMP } from './config/thresholds.js';

/** Schneeanteil nach der Temperatur: 1 bis SNOW_TEMP, 0 ab RAIN_TEMP, dazwischen linear */
export const tempSnow = (t) => Math.min(1, Math.max(0, (RAIN_TEMP - t) / (RAIN_TEMP - SNOW_TEMP)));

/**
 * Feuchte zur neuen Temperatur t: { rh, dew }. Messwert und Stationsvorhersage verschieben nur die Temperatur derselben
 * Luft, der Taupunkt bleibt (keep 'dew', höchstens bis zur Temperatur: dann 100 %). Der Median vieler Modelle steht für
 * andere Luft als das einzelne Modell: Dort bleibt die relative Feuchte, der Taupunkt folgt (keep 'rh').
 */
export function moistureAt(t, rh, dew, keep = 'dew') {
  if (t == null) return { rh, dew };
  if (keep === 'rh' && rh != null) return { rh, dew: dewPoint(t, rh) };
  if (dew == null) return { rh, dew };
  const td = Math.min(dew, t);
  return { rh: rh == null ? rh : Math.round(relHumidity(t, td)), dew: td };
}

/** Stunden mit neuer Temperatur temp[]: gefühlte Temperatur um dieselbe Differenz verschoben, Feuchte und Taupunkt
 *  passend (moistureAt). Gibt ein neues hourly zurück. */
export function withTemps(hourly, temp, keep = 'dew') {
  const { temp: old, dew, rh } = hourly;
  const moved = (k) => temp[k] != null && old[k] != null && temp[k] !== old[k];
  const wet = rh && dew ? temp.map((t, k) => (moved(k) ? moistureAt(t, rh[k], dew[k], keep) : { rh: rh[k], dew: dew[k] })) : null;
  return {
    ...hourly, temp,
    feels: hourly.feels?.map((v, k) => (v != null && moved(k) ? v + temp[k] - old[k] : v)),
    ...(wet ? { rh: wet.map((x) => x.rh), dew: wet.map((x) => x.dew) } : {}),
  };
}

const FEELS = { tmax: 'feelsMax', tmin: 'feelsMin' };
/** Kopie von daily, deren Höchst- und Tiefstwerte setDayTemp ändern darf */
export const copyDayTemps = (daily) => ({ ...daily, ...Object.fromEntries(Object.entries(FEELS).flat()
  .filter((k) => daily[k]).map((k) => [k, [...daily[k]]])) });
/** Höchst- oder Tiefstwert (key: 'tmax' | 'tmin') des Tages i auf v setzen; der gefühlte folgt um dieselbe Differenz */
export function setDayTemp(daily, i, key, v) {
  const f = daily[FEELS[key]];
  if (daily[key][i] == null || v == null) return;
  if (f?.[i] != null) f[i] += v - daily[key][i];
  daily[key][i] = v;
}
/** Höchst- und Tiefstwert des Tages i so weit fassen, dass die Temperaturen seiner Stunden (temps) hineinpassen */
export function widenDay(daily, i, temps) {
  for (const [key, pick] of [['tmax', Math.max], ['tmin', Math.min]]) if (temps.length && daily[key][i] != null) setDayTemp(daily, i, key, pick(daily[key][i], ...temps));
}
