// Wann der Tipp zu den kleinen Kacheln erscheint (js/hint.js: tileHint): erst, wenn man bis zu ihnen gescrollt hat und mindestens
// MIN_TILES von denen zu sehen sind, die man umdrehen kann. Gibt es weniger oder passen so viele nicht auf den Bildschirm (große
// Schrift), genügt die letzte.
import { hintOnce } from './hint.js';
import { $$ } from './util.js';

const MIN_TILES = 4;
/** So viel einer Kachel muss zu sehen sein */
const SEEN = 0.9;
let watching = null;

/** root: Ansicht „Heute“; ids: ihre kleinen Kacheln. Nach jedem Zeichnen aufrufen, solange der Tipp aussteht */
export function watchTileHint(root, ids) {
  watching?.disconnect();
  const tiles = $$('.tb', root).filter((el) => ids.includes(el.dataset.tile) && el.querySelector('.flip-btn')), seen = new Set();
  if (!tiles.length) return;
  // Was hinter der Tableiste liegt, ist nicht zu sehen
  const bar = document.querySelector('.tabbar')?.offsetHeight ?? 0;
  watching = new IntersectionObserver((list) => {
    for (const x of list) seen[x.intersectionRatio >= SEEN ? 'add' : 'delete'](x.target);
    if (seen.size < MIN_TILES && !seen.has(tiles.at(-1))) return;
    watching.disconnect();
    hintOnce('tileHint');
  }, { rootMargin: `0px 0px -${bar}px 0px`, threshold: SEEN });
  for (const el of tiles) watching.observe(el);
}
