// Einmalige Tipps über der Tableiste („Kachel gedrückt halten“, „auf die Karte tippen“). Jeder erscheint in seiner Ansicht einmal je
// Kanal: Wer die Testversion hat, sieht ihn in der fertigen Version noch einmal.
import { storage } from './state.js';
import { afterSplash } from './stage.js';
import { APP_VERSION } from './config/sources.js';
import { HINT_SEEN_MS } from './config/timing.js';

const CHANNEL = /-/.test(APP_VERSION) ? 'test' : 'release';
/** Fassung (rev): Eine höhere zeigt den Tipp allen noch einmal */
const HINTS = {
  tileHint: { view: 'heute', rev: 2, text: 'Tipp: Tippe eine kleine Kachel an, um den Verlauf zu sehen. Halte sie gedrückt, um sie zu verschieben.' },
  mapHint: { view: 'radar', rev: 1, text: 'Tipp: Tippe auf die Karte, um das Wetter an diesem Ort zu sehen.' },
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

/** Tipp schließen (OK oder selbst entdeckt) */
export function hideHint(id) {
  const el = open.get(id);
  if (!el) return;
  clearTimeout(timers.get(id));
  markSeen(id);
  el.remove();
  open.delete(id);
}

/** Tipp zeigen, wenn er noch nicht zu sehen war */
export function hintOnce(id) {
  const { text, view } = HINTS[id];
  if (open.has(id) || wasSeen(id)) return;
  const el = document.createElement('div');
  open.set(id, el);
  el.className = `tile-hint no-swipe hint-${view}`;
  el.setAttribute('role', 'status');
  el.classList.toggle('off', shown !== view);
  afterSplash(() => {
    if (open.get(id) !== el) return;
    el.innerHTML = `<p>${text}</p><button type="button">OK</button>`;
    el.querySelector('button').addEventListener('click', () => hideHint(id));
    document.body.append(el);
    watchSeen(id);
  });
}
/** Ansicht gewechselt: Tipps sind nur in ihrer zu sehen */
export function hintView(name) {
  shown = name;
  for (const [id, el] of open) { el.classList.toggle('off', HINTS[id].view !== name); watchSeen(id); }
}
