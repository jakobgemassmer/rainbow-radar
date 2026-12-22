// Temperatur geändert: was sich mitändern muss. Alle Schritte, die an der Temperatur drehen (Messwert, MOSMIX,
// Übergang, Median der Modelle), gehen hier durch – sonst passten gefühlte Temperatur, Feuchte oder Tageswerte nur
// nach einem Teil von ihnen. Regen oder Schnee und das Symbol leitet am Ende js/settle.js ab.
import { relHumidity } from './math.js';

/**
 * Stunden mit neuer Temperatur temp[]: gefühlte Temperatur um dieselbe Differenz verschoben, relative Feuchte
 * passend zum gleichbleibenden Taupunkt (Wassergehalt der Luft). Gibt ein neues hourly zurück.
 */
export function withTemps(hourly, temp) {
  const { temp: old, dew } = hourly;
  const moved = (k) => temp[k] != null && old[k] != null && temp[k] !== old[k];
  return {
    ...hourly, temp,
    feels: hourly.feels?.map((v, k) => (v != null && moved(k) ? v + temp[k] - old[k] : v)),
    rh: hourly.rh && dew ? hourly.rh.map((v, k) => (moved(k) && dew[k] != null ? Math.round(relHumidity(temp[k], dew[k])) : v)) : hourly.rh,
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
