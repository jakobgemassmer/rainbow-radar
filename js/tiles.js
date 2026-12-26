// Kacheln von „Heute“: Reihenfolge und Auswahl (gespeichert), Anordnung im Raster. Nur Regeln, gezeichnet wird in
// js/ui-today.js, sortiert in js/tiles-edit.js.
import { storage } from './state.js';

/** So viele Kacheln oben sind breit, alle darunter schmal; im breiten Fenster (Tablet, Computer) füllen drei mit dem Wetterkopf zwei Reihen */
const BIG_FIRST = 4, BIG_FIRST_WIDE = 3;
/** Alle Kacheln in der Grundordnung; always: überall breit (schmal wären sie nicht lesbar), narrow: hat nur eine schmale Form */
export const TILES = [
  { id: 'hours', name: 'Nächste Stunden', icon: 'clock', always: true },
  { id: 'chart', name: 'Temperatur & Niederschlag', icon: 'chart', always: true },
  { id: 'sun', name: 'Sonne', icon: 'sun' },
  { id: 'wind', name: 'Wind', icon: 'wind' },
  { id: 'precip', name: 'Niederschlag' },
  { id: 'uv', name: 'UV' },
  { id: 'aqi', name: 'Luftqualität' },
  { id: 'vis', name: 'Sichtweite' },
  { id: 'pollen', name: 'Pollen', narrow: true },
  { id: 'moon', name: 'Mond', narrow: true },
  { id: 'humidity', name: 'Luftfeuchtigkeit' },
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

/** Breite Kacheln der gezeigten Reihenfolge ids: Set der ids. wide: breites Fenster */
export const bigTiles = (ids, wide = false) => new Set(ids.filter((id, i) => i < (wide ? BIG_FIRST_WIDE : BIG_FIRST) || tileOf(id).always));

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

/** Spalten im breiten Fenster; der Wetterkopf und jede breite Kachel füllen zwei */
export const WIDE_COLS = 4;
const WIDE_SPAN = 2;

/**
 * Ordnung im breiten Fenster. Wer nichts umgestellt oder ausgeblendet hat: Bleiben in der letzten Reihe Plätze frei, kommen so viele
 * der anfangs ausgeblendeten Kacheln dazu. has(id): Für die Kachel gibt es hier Werte
 */
export function wideTiles(t, has = () => true) {
  if (!isDefaultOrder(t) || t.hidden.join() !== HIDDEN.join()) return t;
  const ids = t.order.filter((id) => !t.hidden.includes(id) && has(id)), used = WIDE_SPAN + ids.length + bigTiles(ids, true).size * (WIDE_SPAN - 1);
  const add = HIDDEN.filter(has).slice(0, (WIDE_COLS - (used % WIDE_COLS)) % WIDE_COLS);
  return { ...t, hidden: t.hidden.filter((id) => !add.includes(id)) };
}

/**
 * Reihen im breiten Fenster, jede genau WIDE_COLS Spalten voll. Vorn steht der Wetterkopf ('hero'). Passt eine breite Kachel nicht
 * mehr in die Reihe, rückt die nächste schmale vor; was am Ende frei bleibt, füllen die Kacheln der letzten Reihe.
 * @returns [[{ id, span }]] je Reihe
 */
export function tileRows(ids) {
  const big = bigTiles(ids, true), size = (id) => (big.has(id) ? WIDE_SPAN : 1), left = [...ids], rows = [[{ id: 'hero', span: WIDE_SPAN }]];
  const free = (row) => WIDE_COLS - row.reduce((a, x) => a + x.span, 0);
  while (left.length) {
    let row = rows.at(-1);
    const k = left.findIndex((id) => size(id) <= free(row));
    if (k >= 0) { const [id] = left.splice(k, 1); row.push({ id, span: size(id) }); } else { fillRow(row, free(row)); rows.push(row = []); }
  }
  // Eine schmale Kachel allein in der letzten Reihe: Die Reihe darüber gibt ihr eine schmale ab
  const [above, last] = rows.slice(-2);
  if (last?.length === 1 && last[0].span === 1 && above.at(-1).span === 1) last.unshift(above.pop());
  for (const row of rows) fillRow(row, free(row));
  return rows;
}
/** n freie Spalten auf die Kacheln der Reihe verteilen: erst die schmalen mit breiter Form, dann die übrigen */
function fillRow(row, n) {
  for (; n > 0; n--) {
    const min = Math.min(...row.map((x) => x.span)), list = row.filter((x) => x.span === min);
    (list.find((x) => !tileOf(x.id)?.narrow) || list[0]).span++;
  }
}
