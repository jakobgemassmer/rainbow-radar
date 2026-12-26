// Kacheln von „Heute“: Reihenfolge und Auswahl (gespeichert), Anordnung im Raster. Nur Regeln, gezeichnet wird in
// js/ui-today.js, sortiert in js/tiles-edit.js.
import { storage } from './state.js';

/** So viele Kacheln oben sind breit, alle darunter schmal */
const BIG_FIRST = 4;
/** Alle Kacheln in der Grundordnung; always: überall breit (schmal wären sie nicht lesbar), side: Spalte im breiten Fenster (Tablet, Computer) bei Grundordnung */
export const TILES = [
  { id: 'hours', name: 'Nächste Stunden', icon: 'clock', always: true },
  { id: 'chart', name: 'Temperatur & Niederschlag', icon: 'chart', always: true },
  { id: 'sun', name: 'Sonne', icon: 'sun', side: true },
  { id: 'wind', name: 'Wind', icon: 'wind', side: true },
  { id: 'precip', name: 'Niederschlag' },
  { id: 'uv', name: 'UV', side: true },
  { id: 'aqi', name: 'Luftqualität', side: true },
  { id: 'vis', name: 'Sichtweite', side: true },
  { id: 'pollen', name: 'Pollen', side: true },
  { id: 'moon', name: 'Mond' },
  { id: 'humidity', name: 'Luftfeuchtigkeit', side: true },
  { id: 'pressure', name: 'Luftdruck' },
];
/** Anfangs keine Kachel, nur eine Zeile unter „Weitere Werte“ – wie alles, was jemand ausblendet */
const HIDDEN = ['humidity', 'pressure'];
const IDS = TILES.map((t) => t.id);
/** Frühere Grundordnungen: Wer nie sortiert, aber etwas ausgeblendet hat, hat eine davon gespeichert und bekommt die neue */
const OLD_ORDERS = ['hours,chart,sun,wind,humidity,uv,aqi,moon,precip,pressure,vis,pollen', 'hours,chart,sun,wind,moon,uv,aqi,vis,humidity,precip,pressure,pollen'];
export const tileOf = (id) => TILES.find((t) => t.id === id);

/** Gespeicherte Ordnung prüfen: nur bekannte Kacheln, jede einmal; neue (nach einem Update) kommen an ihren Platz der Grundordnung */
export function cleanTiles(saved) {
  const list = (v) => (Array.isArray(v) ? [...new Set(v)].filter((id) => IDS.includes(id)) : []);
  const known = list(saved?.order), order = OLD_ORDERS.includes(known.join()) ? [] : known;
  const hidden = [...new Set([...list(saved?.hidden), ...(order.length ? [] : HIDDEN)])]; // eigene Ordnung: eigene Auswahl
  for (const id of IDS) {
    if (order.includes(id)) continue;
    const before = IDS.slice(0, IDS.indexOf(id)).filter((x) => order.includes(x)).at(-1);
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id);
  }
  return { order, hidden: hidden.filter((id) => order.includes(id)) };
}
export const readTiles = () => cleanTiles(storage.read('tiles', null));
export const saveTiles = (t) => storage.write('tiles', cleanTiles(t));
export const isDefaultOrder = ({ order }) => order.join() === IDS.join();

/** Breite Kacheln der gezeigten Reihenfolge ids: Set der ids */
export const bigTiles = (ids) => new Set(ids.filter((id, i) => i < BIG_FIRST || tileOf(id).always));

/**
 * Breite jeder Kachel in einem Raster mit cols Spalten (big: bigTiles der ganzen Reihenfolge): schmale nebeneinander, die letzte vor einer breiten Kachel oder am
 * Ende füllt die Zeile. @returns [{ id, span }] (span = cols: ganze Zeile)
 */
export function tileSpans(ids, cols, big = bigTiles(ids)) {
  let col = 0;
  return ids.map((id, k) => {
    if (big.has(id)) { col = 0; return { id, span: cols }; }
    const next = ids[k + 1], last = !next || big.has(next), span = last ? cols - col : 1;
    col = (col + span) % cols;
    return { id, span };
  });
}

/**
 * Zwei Spalten im breiten Fenster. Grundordnung: wie in TILES festgelegt (side); selbst sortiert: der Reihe nach immer in die
 * kürzere Spalte, schmale paarweise. first: Höhe, die links schon steht (Wetterkopf); height(id): geschätzte Höhe
 */
export function tileColumns(ids, custom, { first, height, big = bigTiles(ids) }) {
  if (!custom) return [ids.filter((id) => !tileOf(id).side), rightOrder(ids.filter((id) => tileOf(id).side))];
  const cols = [[], []], at = [first, 0];
  for (let k = 0; k < ids.length; k++) {
    const pair = !big.has(ids[k]) && ids[k + 1] && !big.has(ids[k + 1]) ? [ids[k], ids[k + 1]] : [ids[k]];
    const c = at[1] < at[0] ? 1 : 0;
    cols[c].push(...pair);
    at[c] += height(ids[k]);
    k += pair.length - 1;
  }
  return cols;
}
/** Rechte Spalte der Grundordnung: Wind vor der Sonne (neben dem Wetterkopf) */
const rightOrder = (ids) => (ids.includes('wind') ? ['wind', ...ids.filter((id) => id !== 'wind')] : ids);
