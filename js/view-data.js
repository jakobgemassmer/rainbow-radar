// Eine Datenbasis für alle Aussagen: einmal abgleichen, überall lesen. Heute, Vorschau, Klima, Favoriten und die
// berechneten Hinweise sehen so dieselben Stunden – mit Radar für die nächsten RADAR_SPAN_MIN Minuten und ab
// MEDIAN_FROM_DAY dem Median der Modelle – mit dem Ensemble auch Niederschlag, Symbol und Risiko aus dessen Läufen.
//
// Aufbau: Die ersten Schritte liefern nur Zutaten (Temperatur, Menge, Risiko, Gewitterstufe). Der Abschluss
// (js/settle.js) leitet daraus Symbol, Regen oder Schnee und Tageswerte ab. Zuletzt das Radar, denn es misst.
import { withRadar } from './rain-soon.js';
import { withStation } from './station.js';
import { withMosmix } from './mosmix.js';
import { withHires } from './hires.js';
import { blendForecast, blendRamp } from './spread.js';
import { ensemblePrecip } from './ensemble.js';
import { settle } from './settle.js';
import { computeWarnings } from './warnings.js';
import { fromToday } from './days.js';
import { MEDIAN_FROM_DAY } from './config/thresholds.js';
import { MIN_S } from './time.js';

// je Vorhersage das letzte Ergebnis: Neuzeichnen ohne neue Daten rechnet nicht neu
const memo = new WeakMap(); // data -> { rain, spread, obs, hires, mos, minute, out }

/**
 * Abgeglichene Daten zu einer Vorhersage.
 * @param data    normalisierte Vorhersage (fc.data, auf die Uhrzeit gebracht: atNow)
 * @param rain    Radar-Hochrechnung am Ort oder null
 * @param spread  Modellvergleich (computeSpread) oder null
 * @param extra   { obs, hires, mos } oder null: obs aktueller Messwert der nächsten Station (js/station.js),
 *                mos DWD-Stationsvorhersage (js/mosmix.js),
 *                hires Kennzahlen der Feinmodelle für heute und morgen (js/hires.js)
 * @returns { today, shown, calc }
 *   today: { data, p } – Heute (Hero, Stundenleiste, Kacheln) und Favoriten; heute und morgen abgeschlossen, danach
 *          noch das einzelne Modell (die Stundenleiste reicht nicht so weit; die Messung vergleicht damit)
 *   shown: today.data, dazu die Tage ab MEDIAN_FROM_DAY mit dem Median der Modelle (mit Ensemble auch dessen
 *          Niederschlag) – Vorschau, Klima-Abweichung
 *   calc:  berechnete Hinweise aus shown – passen zu dem, was die Ansichten zeigen
 */
export function viewData(data, rain, spread, extra = null, now = Date.now() / 1000) {
  const { obs = null, hires = null, mos = null } = extra || {};
  // Der Radarabgleich hängt von der Uhrzeit ab (Hochrechnung ab jetzt): je Minute neu
  const key = { rain, spread, obs, hires, mos, minute: Math.floor(now / MIN_S) }, last = memo.get(data);
  if (last && Object.keys(key).every((k) => last[k] === key[k])) return last.out;
  const ens = spread?.ens ?? null;
  // ab heute: nach Mitternacht steht „gestern“ nicht mehr in der Vorschau, auch wenn noch nicht neu geladen ist
  // Zutaten für heute und morgen: Temperatur (MOSMIX, Messwert, am Abend von morgen Übergang zum Median: BLEND),
  // Regenrisiko und Gewitterstufe
  const parts = withHires(blendRamp(withStation(withMosmix(fromToday(data, now), mos, now), obs, now), spread), hires, ens);
  const today = withRadar(settle(parts, data, { to: MEDIAN_FROM_DAY, ens }), rain, now);
  // ab MEDIAN_FROM_DAY: Median-Temperatur, Menge und Risiko aus dem Ensemble
  const shown = settle(ensemblePrecip(blendForecast(today.data, spread), spread), data, { from: MEDIAN_FROM_DAY, ens });
  const out = { today, shown, calc: computeWarnings(shown) };
  memo.set(data, { ...key, out });
  return out;
}
