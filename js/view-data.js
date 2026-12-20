// Eine Datenbasis für alle Aussagen: einmal abgleichen, überall lesen. Heute, Vorschau, Klima und die
// berechneten Hinweise sehen so dieselben Stunden – mit Radar für die nächsten RADAR_SPAN_MIN Minuten und ab
// MEDIAN_FROM_DAY dem Median der Modelle – mit dem Ensemble auch Niederschlag, Symbol und Risiko aus dessen Läufen.
import { withRadar } from './rain-soon.js';
import { withStation } from './station.js';
import { withMosmix } from './mosmix.js';
import { withHires } from './hires.js';
import { blendForecast, blendRamp } from './spread.js';
import { ensemblePrecip } from './ensemble.js';
import { computeWarnings } from './warnings.js';
import { fromToday } from './days.js';
import { MIN_S } from './time.js';

let last = null; // { data, rain, spread, obs, hires, mos, minute, out } – Neuzeichnen ohne neue Daten rechnet nicht neu

/**
 * Abgeglichene Daten zu einer Vorhersage.
 * @param data    normalisierte Vorhersage (fc.data, auf die Uhrzeit gebracht: atNow)
 * @param rain    Radar-Hochrechnung am Ort oder null
 * @param spread  Modellvergleich (computeSpread) oder null
 * @param extra   { obs, hires, mos } oder null: obs aktueller Messwert der nächsten Station (js/station.js),
 *                mos DWD-Stationsvorhersage (js/mosmix.js),
 *                hires Kennzahlen der Feinmodelle für heute und morgen (js/hires.js)
 * @returns { today, shown, calc }
 *   today: withRadar(withHires(blendRamp(withStation(withMosmix(data, mos), obs), spread), hires, Ensemble), rain) – { data, p }: Heute (Hero, Stundenleiste, Kacheln), Favorit
 *   shown: today.data mit dem Median der Modelle ab MEDIAN_FROM_DAY (mit Ensemble auch dessen Niederschlag) – Vorschau, Klima-Abweichung
 *   calc:  berechnete Hinweise aus shown – passen zu dem, was die Ansichten zeigen
 */
export function viewData(data, rain, spread, extra = null, now = Date.now() / 1000) {
  const { obs = null, hires = null, mos = null } = extra || {};
  // Der Radarabgleich hängt von der Uhrzeit ab (Hochrechnung ab jetzt): je Minute neu
  const minute = Math.floor(now / MIN_S);
  if (last && last.data === data && last.rain === rain && last.spread === spread && last.obs === obs && last.hires === hires && last.mos === mos && last.minute === minute) return last.out;
  // ab heute: nach Mitternacht steht „gestern“ nicht mehr in der Vorschau, auch wenn noch nicht neu geladen ist
  // heute und morgen: Regenrisiko und Gewitter aus Ensemble und Feinmodellen; das Radar gilt für die nächsten Minuten zuletzt
  // morgen Abend: Übergang zum Median ab übermorgen (BLEND) – in „Heute“ und Vorschau gleich
  const today = withRadar(withHires(blendRamp(withStation(withMosmix(fromToday(data, now), mos, now), obs, now), spread), hires, spread?.ens), rain, now);
  const shown = ensemblePrecip(blendForecast(today.data, spread), spread, today.data);
  const out = { today, shown, calc: computeWarnings(shown) };
  last = { data, rain, spread, obs, hires, mos, minute, out };
  return out;
}
