// Wetter am gewählten Ort zu einem Zeitpunkt der Radar-Zeitleiste: Das Ortsschild auf der Karte geht mit dem Regler mit.
// Rein, ohne Browser; Grundlage sind dieselben abgeglichenen Daten wie in „Heute“ (js/view-data.js).
import { codeForRate, cloudCode, isPrecipCode, precipType, withRate } from './wx.js';
import { WET_CODES, MIXED_CODES, isThunder } from './weathercodes.js';
import { HOUR_S } from './time.js';
import { RADAR_TAP as TAP } from './config/display.js';

/** Wert aus pts ([{ t }]), der t am nächsten liegt, höchstens TAP.nearS entfernt; sonst null */
export function nearPoint(pts, t) {
  let best = null;
  for (const x of pts || []) if (Math.abs(x.t - t) <= TAP.nearS && (!best || Math.abs(x.t - t) < Math.abs(best.t - t))) best = x;
  return best;
}

/**
 * { temp, code, isDay } um t. Temperatur: Gerade zwischen den Stunden, über den Wert von jetzt. Symbol: das der Stunde;
 * kennt das Radar den Ort zu dieser Zeit (pts: [{ t, wet, rate, snow }]), entscheidet es über Regen oder trocken, wie auf der Karte.
 * @param d    today.data (js/view-data.js)
 * @param now  Zeitpunkt von d.current (s)
 * @returns null außerhalb der Vorhersage
 */
export function weatherAt(d, pts, t, now = Date.now() / 1000) {
  const h = d.hourly, i = h.time.findLastIndex((x) => x <= t);
  if (i < 0 || t >= h.time[i] + HOUR_S) return null;
  // Die laufende Stunde trägt in „Heute“ den Wert von jetzt: Er gilt um „jetzt“, nicht zur vollen Stunde
  const hour = (k) => [h.time[k], h.temp[k]], cur = [now, d.current.temp];
  let a = hour(i), b = hour(i + 1);
  if (i === d.hourIndex) [a, b] = t >= now ? [cur, b] : [hour(i - 1), cur];
  else if (i + 1 === d.hourIndex) b = cur;
  const temp = a[1] == null || b[1] == null || !(b[0] > a[0]) ? a[1] ?? b[1] : a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
  if (temp == null) return null;
  const x = nearPoint(pts, t);
  let code = h.code[i];
  if (x?.wet) {
    if (WET_CODES.has(code)) code = MIXED_CODES.has(code) ? code : withRate(precipType(code, x.snow), x.rate, x.snow);
    else if (!isThunder(code)) code = codeForRate(x.rate, x.snow);
  } else if (x && isPrecipCode(code)) code = cloudCode(h.cloud?.[i]);
  return { temp, code, isDay: h.isDay[i] === 1 };
}
