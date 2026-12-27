// Eine Datenbasis für alle Aussagen: einmal abgleichen, überall lesen. Heute, Vorschau, Klima, Favoriten und die
// berechneten Hinweise sehen so dieselben Stunden – mit Radar für die nächsten RADAR_SPAN_MIN Minuten und ab
// MEDIAN_FROM_DAY der Median-Temperatur der Modelle. Regen folgt an allen Tagen einer Regel (js/rain.js).
//
// Aufbau: Die ersten Schritte liefern nur Zutaten (Messwerte, Temperatur, Menge, Risiko, Gewitterstufe). Der Abschluss
// (js/settle.js) leitet daraus Symbol, Regen oder Schnee und Tageswerte ab. Dann das Radar, denn es misst; zuletzt
// richtet sich der Himmel (Wolken, Sonne) nach den fertigen Symbolen.
import { withRadar } from './rain-soon.js';
import { withStation, withSight } from './station.js';
import { withMosmix } from './mosmix.js';
import { withPast } from './sunobs.js';
import { blendForecast, blendRamp } from './spread.js';
import { withRain } from './rain.js';
import { settle, closeSky } from './settle.js';
import { computeWarnings } from './warnings.js';
import { fromToday } from './days.js';
import { MEDIAN_FROM_DAY } from './config/thresholds.js';
import { MIN_S } from './time.js';

// je Vorhersage das letzte Ergebnis: Neuzeichnen ohne neue Daten rechnet nicht neu
const memo = new WeakMap(); // data -> { rain, spread, obs, hires, mos, past, minute, out }

/**
 * Abgeglichene Daten zu einer Vorhersage.
 * @param data    normalisierte Vorhersage (fc.data, auf die Uhrzeit gebracht: atNow)
 * @param rain    Radar-Hochrechnung am Ort oder null
 * @param spread  Ensemble oder einzelne Modelle (js/ensemble.js: ensembleSpread, js/spread.js: computeSpread) oder null
 * @param extra   { obs, hires, mos, past } oder null: obs aktueller Messwert der nächsten Station (js/station.js),
 *                mos DWD-Stationsvorhersage (js/mosmix.js), hires Kennzahlen der Feinmodelle für heute und morgen
 *                (js/hires.js), past Messwerte der vergangenen Stunden von heute (js/sunobs.js)
 * @returns { today, shown, calc }
 *   today: { data, p, track } – Heute (Hero, Stundenleiste, Kacheln) und Favoriten; heute und morgen abgeschlossen, danach
 *          noch das einzelne Modell (die Stundenleiste reicht nicht so weit; die Messung vergleicht damit)
 *   shown: today.data, dazu die Tage ab MEDIAN_FROM_DAY abgeschlossen, mit dem Median der Modelle – Vorschau,
 *          Klima-Abweichung
 *   calc:  berechnete Hinweise aus shown – passen zu dem, was die Ansichten zeigen
 */
export function viewData(data, rain, spread, extra = null, now = Date.now() / 1000) {
  const { obs = null, hires = null, mos = null, past = null } = extra || {};
  // Der Radarabgleich hängt von der Uhrzeit ab (Hochrechnung ab jetzt): je Minute neu
  const key = { rain, spread, obs, hires, mos, past, minute: Math.floor(now / MIN_S) }, last = memo.get(data);
  if (last && Object.keys(key).every((k) => last[k] === key[k])) return last.out;
  const ens = spread?.ens ?? null, near = { to: MEDIAN_FROM_DAY }, far = { from: MEDIAN_FROM_DAY };
  // ab heute: nach Mitternacht steht „gestern“ nicht mehr in der Vorschau, auch wenn noch nicht neu geladen ist
  const seen = withPast(fromToday(data, now), past);
  // heute und morgen: Temperatur aus MOSMIX, Messwert und am Abend von morgen dem Übergang zum Median (BLEND)
  const parts = withRain(blendRamp(withSight(withStation(withMosmix(seen, mos, now), obs, now), obs, now), spread), ens, hires, near);
  const radar = withRadar(settle(parts, data, near), rain, now);
  const today = { data: closeSky(radar.data, near), p: radar.p, track: radar.track };
  // ab MEDIAN_FROM_DAY: Median-Temperatur
  const shown = closeSky(settle(withRain(blendForecast(today.data, spread), ens, null, far), data, far), far);
  const out = { today, shown, calc: computeWarnings(shown) };
  memo.set(data, { ...key, out });
  return out;
}
