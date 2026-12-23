// Der gewählte Ort und wie lange er schon gewählt ist: Teure Abrufe (Klima, Ensemble) warten, bis jemand bei einem Ort
// bleibt. Durchklicken kostet so nichts extra.
import * as S from './state.js';

let since = Date.now(); // seit wann der Ort gewählt ist (beim Start: seit dem Laden)
const waiting = new Map(); // Name -> { key, timer }

const same = (a, b) => !!a && !!b && S.placeKey(a) === S.placeKey(b);
export const isSelected = (place) => same(S.currentPlace(), place);
/** Einer der obersten n Favoriten? */
export const isTop = (place, n) => S.getFavorites().slice(0, n).some((f) => same(f, place));
/** ms, die bis zu einer Verweildauer von ms fehlen (≤ 0: erreicht) */
export const dwellLeft = (ms) => since + ms - Date.now();

/** Ist der Ort noch gewählt, sobald er es ms lang war: fn aufrufen (je name höchstens einer, der neueste gilt) */
export function afterDwell(name, place, ms, fn) {
  clearTimeout(waiting.get(name)?.timer);
  waiting.set(name, { key: S.placeKey(place), timer: setTimeout(() => { waiting.delete(name); if (isSelected(place)) fn(); }, dwellLeft(ms)) });
}
/** Wartet name noch auf die Verweildauer an diesem Ort? */
export const dwelling = (name, place) => waiting.get(name)?.key === S.placeKey(place);

/** Anderer Ort gewählt: Uhr neu, Wartendes verfällt */
export function selectionChanged() {
  since = Date.now();
  for (const { timer } of waiting.values()) clearTimeout(timer);
  waiting.clear();
}
