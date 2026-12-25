// Zählwerk: Ändert sich ein Wert in „Heute“ (neue Daten, Aktualisieren), rollen seine Ziffern auf den neuen Stand. Im Text steht
// sofort der neue Wert (Bildschirmleser, Tests), gerollt wird nur das Bild davor: ein ::before mit den Ziffern untereinander.
import { reducedMotion } from './util.js';

const SEL = '.hero-temp, .tb:not([data-tile="sun"]) :is(.tile-big, .ws-n b)';
const ROLL_MS = 900; // etwas länger als die Bewegung in css/app.css (.roll)
const key = (el, k) => `${el.closest('.tb')?.dataset.tile || 'hero'}:${k}`;

/** Werte, die gerade zu sehen sind: Map(Stelle → Text) */
export function readValues(root) {
  const out = new Map(), n = {};
  for (const el of root.querySelectorAll(SEL)) { const t = el.closest('.tb')?.dataset.tile || 'hero'; n[t] = (n[t] || 0) + 1; out.set(key(el, n[t]), el.textContent); }
  return out;
}

/** Ziffern von a bis b, je Schritt eine (über 9 hinweg); a leer: neue Stelle */
function steps(a, b, up) {
  if (a === ' ') return [a, b];
  const out = [+a];
  while (out.at(-1) !== +b) out.push((out.at(-1) + (up ? 1 : -1) + 10) % 10);
  return out;
}
const value = (s) => parseFloat(s.replace('−', '-').replace(/\./g, '').replace(',', '.'));

/** Alle Werte, die sich seit before geändert haben, rollen lassen */
export function rollValues(root, before) {
  if (reducedMotion() || !root.offsetParent) return;
  const n = {};
  for (const el of root.querySelectorAll(SEL)) {
    const t = el.closest('.tb')?.dataset.tile || 'hero';
    n[t] = (n[t] || 0) + 1;
    const old = before.get(key(el, n[t])), now = el.textContent;
    if (old == null || old === now || el.childElementCount || Number.isNaN(value(old)) || Number.isNaN(value(now))) continue;
    const up = value(now) > value(old), a = old.padStart(now.length).slice(-now.length);
    el.innerHTML = [...now].map((c, i) => {
      if (!/\d/.test(c) || a[i] === c) return c;
      const list = steps(/\d/.test(a[i]) ? a[i] : ' ', c, up), stack = up ? list : [...list].reverse(), y = `${(-100 * (stack.length - 1)) / stack.length}%`;
      return `<span class="roll" data-r="${stack.join('\n')}" style="--a:${up ? '0%' : y};--b:${up ? y : '0%'}">${c}</span>`;
    }).join('');
    setTimeout(() => { if (el.querySelector('.roll')) el.replaceChildren(el.textContent); }, ROLL_MS);
  }
}
