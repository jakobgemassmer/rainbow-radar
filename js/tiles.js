// Kacheln von „Heute“: Reihenfolge und Auswahl (gespeichert), Anordnung im Raster. Nur Regeln, gezeichnet wird in
// js/ui-today.js, sortiert in js/tiles-edit.js.
import { storage } from './state.js';

/** Alle Kacheln in der Grundordnung; wide: volle Breite, side: Spalte im breiten Fenster (Tablet, Computer) bei Grundordnung */
export const TILES = [
  { id: 'hours', name: 'Nächste Stunden', icon: 'clock', wide: true },
  { id: 'chart', name: 'Temperatur & Niederschlag', icon: 'chart', wide: true },
  { id: 'sun', name: 'Sonne', icon: 'sun', wide: true, side: true },
  { id: 'wind', name: 'Wind', icon: 'wind', wide: true, side: true },
  { id: 'humidity', name: 'Luftfeuchtigkeit', side: true },
  { id: 'uv', name: 'UV', side: true },
  { id: 'aqi', name: 'Luftqualität', side: true },
  { id: 'moon', name: 'Mond', side: true },
  { id: 'precip', name: 'Niederschlag' },
  { id: 'pressure', name: 'Luftdruck' },
  { id: 'vis', name: 'Sichtweite', side: true },
  { id: 'pollen', name: 'Pollen', side: true },
];
const IDS = TILES.map((t) => t.id);
export const tileOf = (id) => TILES.find((t) => t.id === id);

/** Gespeicherte Ordnung prüfen: nur bekannte Kacheln, jede einmal; neue (nach einem Update) kommen an ihren Platz der Grundordnung */
export function cleanTiles(saved) {
  const list = (v) => (Array.isArray(v) ? [...new Set(v)].filter((id) => IDS.includes(id)) : []);
  const hidden = list(saved?.hidden), order = list(saved?.order);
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

/**
 * Breite jeder Kachel in einem Raster mit cols Spalten: schmale nebeneinander, die letzte vor einer breiten Kachel oder am
 * Ende füllt die Zeile. @returns [{ id, span }] (span = cols: ganze Zeile)
 */
export function tileSpans(ids, cols) {
  let col = 0;
  return ids.map((id, k) => {
    if (tileOf(id).wide) { col = 0; return { id, span: cols }; }
    const next = ids[k + 1], last = !next || tileOf(next).wide, span = last ? cols - col : 1;
    col = (col + span) % cols;
    return { id, span };
  });
}

/**
 * Zwei Spalten im breiten Fenster. Grundordnung: wie in TILES festgelegt (side); selbst sortiert: der Reihe nach immer in die
 * kürzere Spalte, schmale paarweise. first: Höhe, die links schon steht (Wetterkopf); height(id): geschätzte Höhe
 */
export function tileColumns(ids, custom, { first, height }) {
  if (!custom) return [ids.filter((id) => !tileOf(id).side), rightOrder(ids.filter((id) => tileOf(id).side))];
  const cols = [[], []], at = [first, 0];
  for (let k = 0; k < ids.length; k++) {
    const pair = !tileOf(ids[k]).wide && ids[k + 1] && !tileOf(ids[k + 1]).wide ? [ids[k], ids[k + 1]] : [ids[k]];
    const c = at[1] < at[0] ? 1 : 0;
    cols[c].push(...pair);
    at[c] += height(ids[k]);
    k += pair.length - 1;
  }
  return cols;
}
/** Rechte Spalte der Grundordnung: Wind vor der Sonne (neben dem Wetterkopf) */
const rightOrder = (ids) => (ids.includes('wind') ? ['wind', ...ids.filter((id) => id !== 'wind')] : ids);
