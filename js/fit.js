// Einheitliche, einzeilige Texte in Kacheln.
//
// Titel, große Werte und Fußtexte aller Kacheln eines Bereichs werden gemeinsam skaliert:
// so groß wie möglich (höchstens die normale Größe aus dem CSS), aber klein genug,
// dass auch der längste Text in eine Zeile passt. Würde die Schrift dafür zu klein (unter minPx,
// große Werte unter minBig · Normalgröße), bleibt sie dort stehen und die Texte dürfen umbrechen. Die Größe landet als
// CSS-Variable am Bereich und gilt auch für verwandte Texte (Wind-, Sonnenkarte), damit alles
// einheitlich aussieht.

import { frozen } from './config/freeze.js';

/** Kacheltexte verkleinern, bis sie in eine Zeile passen, mit etwas Luft (margin): Titel und Fußtext höchstens auf minPx,
 *  der große Wert auf minBig seiner Größe (dann ist der Zusatz daneben, .tile-sub, bei minPx) */
const FIT_TEXT = frozen({ minPx: 11, minBig: 0.65, margin: 0.97 });

const GROUPS = [
  { sel: '.tiles .tile .tile-title', v: '--title-fs', cls: 'fit-title' },
  { sel: '.tiles .tile .tile-big', v: '--big-fs', cls: 'fit-big', big: true },
  { sel: '.tiles .tile .tile-foot', v: '--foot-fs', cls: 'fit-foot' },
];

/**
 * Gemeinsamer Faktor für alle Textarten, damit die Abstufung (Titel < Fußtext < Wert) überall
 * gleich bleibt: der kleinste Faktor, mit dem jede Textart in eine Zeile passt.
 */
export function fitTiles(scope) {
  if (!scope) return;
  // erst alles schreiben, dann messen: im Wechsel berechnete der Browser die Seite je Textart neu
  for (const g of GROUPS) {
    scope.style.removeProperty(g.v);
    scope.classList.remove(`${g.cls}-wrap`);
    scope.classList.add(g.cls);
  }
  const groups = GROUPS.map((g) => ({ ...g, els: [...scope.querySelectorAll(g.sel)].filter((e) => e.textContent.trim() && e.clientWidth > 0) }));
  let s = 1;
  for (const g of groups) for (const e of g.els) if (e.scrollWidth > e.clientWidth) s = Math.min(s, e.clientWidth / e.scrollWidth);
  if (s >= 1) return;
  const f = s * FIT_TEXT.margin; // etwas Luft für Rundung/Kerning
  for (const g of groups) {
    if (!g.els.length) continue;
    const base = parseFloat(getComputedStyle(g.els[0]).fontSize), min = Math.min(1, g.big ? FIT_TEXT.minBig : FIT_TEXT.minPx / base);
    scope.style.setProperty(g.v, `${(base * Math.max(min, f)).toFixed(2)}px`);
    if (f < min) scope.classList.add(`${g.cls}-wrap`);
  }
}
