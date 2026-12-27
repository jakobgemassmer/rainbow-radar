// Maße und Laufzeiten, die CSS und JavaScript beide brauchen (Diagrammhöhen, Blatt-Animation,
// Ziehen-zum-Aktualisieren, Griff der Zeitleiste), stehen nur in css/tokens.css. JavaScript liest sie hier
// zur Laufzeit – eine Änderung in tokens.css wirkt so an beiden Stellen. tests/config.test.mjs prüft, dass
// jede hier gelesene Variable in tokens.css steht.

const MS_PER_S = 1000;
const cache = new Map();

function read(name) {
  let v = cache.get(name);
  if (v === undefined) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const m = /^(-?[\d.]+)(px|ms|s)$/.exec(raw);
    if (!m) throw new Error(`CSS-Variable ${name} fehlt oder hat keine Einheit px/ms/s: "${raw}"`);
    v = { n: +m[1], unit: m[2] };
    cache.set(name, v);
  }
  return v;
}

/** Wert einer CSS-Variable in px, z. B. cssPx('--hour-chart-h') */
export function cssPx(name) {
  const { n, unit } = read(name);
  if (unit !== 'px') throw new Error(`CSS-Variable ${name} ist nicht in px`);
  return n;
}

/** px, um die ein Diagramm in el höher ist als seine Grundhöhe (js/wide.js: fillView) */
export const growOf = (el) => parseFloat(getComputedStyle(el).getPropertyValue('--grow')) || 0;

/** Wert einer CSS-Variable in ms (aus „…ms“ oder „…s“), z. B. cssMs('--sheet-ms') */
export function cssMs(name) {
  const { n, unit } = read(name);
  if (unit === 'px') throw new Error(`CSS-Variable ${name} ist keine Laufzeit`);
  return unit === 's' ? n * MS_PER_S : n;
}
