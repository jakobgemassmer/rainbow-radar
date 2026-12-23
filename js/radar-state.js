// Zustand der Radarkarte an einer Stelle und seine Übergänge (ohne DOM, testbar: tests/radar-state.test.mjs):
//   takeList    eine neue Bildliste übernehmen – was gilt noch, was nicht mehr?
//   nextFrames  Bilderfolge dazu und welches Bild gewählt ist
// Die Hochrechnung hat ihren eigenen Zustand (js/radar-nowcast.js).
import { radarListKey } from './radar-source.js';
import { radarFrames, tomorrowFrames, sameFrames, nearestFrame } from './radar-frames.js';

export const radarState = () => ({
  visible: false,     // Radar offen
  mode: 'radar',      // 'radar' | 'tomorrow'
  place: null, tz: 'UTC',
  centered: null,     // Ort, auf den die Karte zuletzt ausgerichtet wurde
  layers: { rain: true, cloud: false },
  rv: null,           // Bildliste { src, past: [{ time, path }], at, … } der Quelle des Ausschnitts (js/radar-source.js)
  listChanged: false, // Quelle oder DWD-Ausschnitt gewechselt: Bilder neu zeigen, auch wenn die Zeiten gleich sind
  ncFailed: false,    // Hochrechnung nicht möglich: Modell zeigen, bis es ein neues Radarbild gibt
  model: null,        // { at, zoom, bounds: { s, w, n, e }, nx, ny, minutely: { t[], v[][] }, hourly: { t[], v[][] } }
});

/** Wozu eine Hochrechnung gehört: Quelle und neuestes Bild (nicht der geladene DWD-Ausschnitt) */
export const ncListKey = (l) => (l ? `${l.src.id}|${l.past.at(-1)?.time}` : '');

/**
 * Neue Bildliste übernehmen.
 * @returns { other, stale } – other: andere Quelle oder anderer DWD-Ausschnitt, die Kachelebenen gehören zur alten Liste;
 *   stale: auch die Hochrechnung (sie gilt weiter, solange Quelle und neuestes Bild gleich sind)
 */
export function takeList(st, list) {
  const old = st.rv, other = radarListKey(list) !== radarListKey(old), stale = other && ncListKey(list) !== ncListKey(old);
  if (stale || old?.past.at(-1)?.time !== list.past.at(-1).time) st.ncFailed = false; // neues Radarbild: Hochrechnung erneut versuchen
  if (other) st.listChanged = true;
  st.rv = list;
  return { other, stale };
}

/**
 * Bilderfolge zum Zustand.
 * @param shown  bisherige Zeitleiste { frames, current, atNow } – atNow: das neueste Bild ist gewählt
 * @param keep   gewählte Zeit (bzw. „neuestes Bild“) behalten
 * @returns { frames, nowIdx, idx } oder null: unverändert, gewähltes Bild und Anzeige bleiben
 */
export function nextFrames(st, shown, now, keep = false) {
  const radar = st.mode === 'radar';
  const { frames, nowIdx } = radar ? radarFrames(st.rv?.past || [], { now, ncFailed: st.ncFailed, stepS: st.rv?.src.stepS })
    : { frames: tomorrowFrames(now, st.tz), nowIdx: -1 };
  let idx = radar ? Math.min(nowIdx, frames.length - 1) : 0;
  if (keep && shown.frames.length) {
    if (sameFrames(frames, shown.frames) && !st.listChanged) return null;
    if (shown.current && !(shown.atNow && nowIdx >= 0)) idx = nearestFrame(frames, shown.current.t);
  }
  st.listChanged = false;
  return { frames, nowIdx, idx };
}
