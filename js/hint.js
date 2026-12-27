// Einmalige Tipps: „Kachel gedrückt halten“ über der Tableiste, „Karte antippen“ als Blase auf der Karte, die auf eine freie Stelle
// zeigt und beim ersten Tippen verschwindet (sie fängt selbst nichts ab). Jeder erscheint in seiner Ansicht einmal je
// Kanal: Wer die Testversion hat, sieht ihn in der fertigen Version noch einmal.
import { storage } from './state.js';
import { afterSplash } from './stage.js';
import { APP_VERSION } from './config/sources.js';
import { HINT_SEEN_MS } from './config/timing.js';

const CHANNEL = /-/.test(APP_VERSION) ? 'test' : 'release';
/** Fassung (rev): Eine höhere zeigt den Tipp allen noch einmal. on: liegt in diesem Element, ohne Knopf, mit Kreis zum Antippen */
const HINTS = {
  tileHint: { view: 'heute', rev: 2, text: 'Tipp: Tippe eine kleine Kachel an, um den Verlauf zu sehen. Halte sie gedrückt, um sie zu verschieben.' },
  mapHint: { view: 'radar', rev: 1, text: 'Karte antippen: Wetter an diesem Ort', on: '.map-wrap' },
};
const open = new Map(); // id → Element
const timers = new Map(); // id → läuft, solange der Tipp zu sehen ist
let shown = '';

const wasSeen = (id) => storage.read(id, {})?.[CHANNEL] === HINTS[id].rev;
const markSeen = (id) => storage.write(id, { ...storage.read(id, {}), [CHANNEL]: HINTS[id].rev });
/** Als gesehen gilt er erst nach kurzer Zeit auf dem Bildschirm: nicht hinter dem Startbild, nicht in einer anderen Ansicht */
function watchSeen(id) {
  clearTimeout(timers.get(id));
  if (open.get(id)?.isConnected && HINTS[id].view === shown) timers.set(id, setTimeout(() => { if (document.visibilityState === 'visible') markSeen(id); }, HINT_SEEN_MS));
}

/** Steht der Tipp noch aus? */
export const hintDue = (id) => !open.has(id) && !wasSeen(id);

/** Tipp schließen (OK oder selbst entdeckt); stand er noch aus, kommt er nicht mehr */
export function hideHint(id) {
  const el = open.get(id);
  if (!el && wasSeen(id)) return;
  clearTimeout(timers.get(id));
  markSeen(id);
  el?.remove();
  open.delete(id);
}

/** Tipp zeigen, wenn er noch nicht zu sehen war */
export function hintOnce(id) {
  const { text, view, on } = HINTS[id];
  if (!hintDue(id)) return;
  const el = document.createElement('div');
  open.set(id, el);
  el.className = on ? `spot-hint hint-${view}` : 'tile-hint no-swipe';
  el.setAttribute('role', 'status');
  el.classList.toggle('off', shown !== view);
  afterSplash(() => {
    if (open.get(id) !== el) return;
    el.innerHTML = `<p>${text}</p>${on ? '<i aria-hidden="true"></i>' : '<button type="button">OK</button>'}`;
    el.querySelector('button')?.addEventListener('click', () => hideHint(id));
    (on ? document.querySelector(on) : document.body).append(el);
    watchSeen(id);
  });
}
/** Ansicht gewechselt: Tipps sind nur in ihrer zu sehen */
export function hintView(name) {
  shown = name;
  for (const [id, el] of open) { el.classList.toggle('off', HINTS[id].view !== name); watchSeen(id); }
}
