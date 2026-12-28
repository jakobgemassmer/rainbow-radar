// Wetter an einem Ort zu einem Zeitpunkt – die eine Stelle, aus der Ortsschild, Blase und Favoriten ihre Temperatur, ihr Symbol
// und ihr Wort nehmen. Grundlage sind überall dieselben abgeglichenen Daten wie in „Heute“ (js/view-data.js), für jeden Ort:
//   gewählter Ort      die Daten, die „Heute“ gerade zeigt (js/app.js)
//   Favorit            dieselbe Rechnung mit dem, was auf dem Gerät liegt (placeToday)
//   angetippter Punkt  dieselbe Rechnung mit einer kurzen Vorhersage (js/api.js: getShortForecast)
// Den Satz zum Regen liefert für alle js/rain-answer.js. Neue Ansichten rechnen nichts selbst, sondern fragen hier
// (tests/config.test.mjs prüft das für die Radarkarte, tests/einig.test.mjs vergleicht die Ansichten).
import { viewData } from './view-data.js';
import { ensembleSpread } from './ensemble.js';
import { peekForecast, peekRuns } from './api.js';
import { peekStation } from './station.js';
import { peekMosmix } from './mosmix.js';
import { peekHires } from './hires.js';
import { peekSunObs } from './sunobs.js';
import { timeline, judgePast } from './rain-soon.js';
import { todayIndex } from './days.js';
import { codeForRate, cloudCode, isPrecipCode, precipType, withRate } from './wx.js';
import { WET_CODES, MIXED_CODES, isThunder, wxText } from './weathercodes.js';
import { HOUR_S, MIN_MS } from './time.js';
import { TTL_MIN } from './config/timing.js';
import { RADAR_TAP as TAP } from './config/display.js';

/** So alt (ms) darf eine gespeicherte Vorhersage für „jetzt“ höchstens sein, außer am gewählten Ort */
export const SAVED_MAX_AGE = TTL_MIN.favForecast * MIN_MS;
/** Gespeicherte Vorhersage des Orts, jung genug für „jetzt“, oder null */
export const savedForecast = (p) => peekForecast(p, { maxAgeMs: SAVED_MAX_AGE })?.data ?? null;

/**
 * Daten eines Orts wie in „Heute“ (viewData: today), aus seiner Vorhersage, der Hochrechnung und allem, was dafür schon auf
 * dem Gerät liegt. Ohne Vorhersage (data null) nur das Radar.
 */
export function placeToday(place, data, rain) {
  if (!data) return { data: null, p: rain && timeline(rain), track: null };
  const { lat, lon } = place, runs = peekRuns(place);
  return viewData(data, rain, runs && ensembleSpread(runs),
    { obs: peekStation(lat, lon), mos: peekMosmix(lat, lon), hires: peekHires(place), past: peekSunObs(lat, lon, data.daily.time[todayIndex(data)]) }).today;
}

/** Radar am Ort über die ganze Zeitleiste der Karte: gemessen (past: [{ t, cover, rate, snow, sure }]), dann hochgerechnet */
export function placeRadar(today, past = []) {
  const ahead = today.track ?? today.p ?? [], from = ahead[0]?.t ?? Infinity;
  return [...judgePast(past.filter((x) => x.t < from), today.data?.hourly), ...ahead];
}

/** Wert aus pts ([{ t }]), der t am nächsten liegt, höchstens TAP.nearS entfernt; sonst null */
export function nearPoint(pts, t) {
  let best = null;
  for (const x of pts) if (Math.abs(x.t - t) <= TAP.nearS && (!best || Math.abs(x.t - t) < Math.abs(best.t - t))) best = x;
  return best;
}

/**
 * Wetter am Ort: { temp, code, isDay, word, tz } oder null.
 * @param today  Daten des Orts (viewData: today, placeToday) oder null
 * @param t      Zeitpunkt (s); null: jetzt, genau wie im Kopf von „Heute“
 * @param pts    Radar am Ort (placeRadar). Leer, wo das Modell zu sehen ist (Radarkarte, Modus „Bis morgen“): Dann gilt die Stunde
 *               wie in der Stundenleiste
 */
export function placeWeather(today, t = null, pts = []) {
  const d = today?.data, w = d && (t == null ? d.current : weatherAt(d, pts, t));
  if (w) return { temp: w.temp, code: w.code, isDay: w.isDay, word: wxText(w.code, w.isDay), tz: d.tz };
  // keine Vorhersage oder nicht für diese Uhrzeit (kurz nach Mitternacht zurück bis gestern): nur, was das Radar sieht
  const x = t == null ? today?.p?.[0] : nearPoint(pts, t);
  if (!x) return null;
  const code = x.wet ? codeForRate(x.rate, x.snow) : null;
  return { temp: null, code, isDay: true, word: x.wet ? wxText(code) : 'Trocken', tz: d?.tz ?? '' };
}

/**
 * { temp, code, isDay } um t. Temperatur: Gerade zwischen den Stunden, über den Wert von jetzt. Symbol: das der Stunde;
 * kennt das Radar den Ort zu dieser Zeit, entscheidet es über Regen oder trocken.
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
