// Einmalige Tipps über der Tableiste („Kachel gedrückt halten“, „auf die Karte tippen“). Jeder erscheint in seiner Ansicht einmal je
// Kanal: Wer die Testversion hat, sieht ihn in der fertigen Version noch einmal.
import { storage } from './state.js';
import { afterSplash } from './stage.js';
import { APP_VERSION } from './config/sources.js';

const CHANNEL = /-/.test(APP_VERSION) ? 'test' : 'release';
/** Fassung (rev): Eine höhere zeigt den Tipp allen noch einmal */
const HINTS = {
  tileHint: { view: 'heute', rev: 2, text: 'Tipp: Tippe eine kleine Kachel an, um den Verlauf zu sehen. Halte sie gedrückt, um sie zu verschieben.' },
  mapHint: { view: 'radar', rev: 1, text: 'Tipp: Tippe auf die Karte, um das Wetter an diesem Ort zu sehen.' },
};
const open = new Map(); // id → Element
let shown = '';

export function hideHint(id) { open.get(id)?.remove(); open.delete(id); }

/** Tipp zeigen, wenn er noch nicht zu sehen war */
export function hintOnce(id) {
  const { rev, text, view } = HINTS[id], seen = storage.read(id, {});
  if (open.has(id) || seen?.[CHANNEL] === rev) return;
  storage.write(id, { ...seen, [CHANNEL]: rev });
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
  });
}
/** Ansicht gewechselt: Tipps sind nur in ihrer zu sehen */
export function hintView(name) {
  shown = name;
  for (const [id, el] of open) el.classList.toggle('off', HINTS[id].view !== name);
}
