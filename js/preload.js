// Vorladen im Hintergrund: alle Reiter (Heute, Vorschau, Klima) für die Favoriten und den gewählten Ort.
// Ein Ort nach dem anderen, ein Abruf nach dem anderen, nur in Leerlaufzeiten: die sichtbare Ansicht
// bleibt flüssig und die freien Kontingente der Wetterdienste werden geschont. Was im Zwischenspeicher
// noch frisch ist, lädt jeder Schritt selbst nicht neu.

import { limitedUntil } from './api.js';
import { PRELOAD_MS } from './config/timing.js';

const GAP = PRELOAD_MS.gap; // ms Pause zwischen zwei Abrufen

let steps = [];
let ready = () => true;
const queue = [];
let running = false;

/**
 * steps: [async (place) => void] – je ein Reiter/Datensatz; Fehler werden ignoriert (alles optional). Nach einem
 * Ratenlimit (js/api.js: limitedUntil) ruht das Vorladen bis zum geschätzten Ende – was du selbst öffnest, fragt
 * weiter direkt an.
 * isReady: () => boolean – erst loslegen, wenn die sichtbare Ansicht fertig geladen ist.
 */
export function initPreload({ steps: s, isReady }) {
  steps = s;
  if (isReady) ready = isReady;
}

const offline = () => navigator.onLine === false;
const saveData = () => navigator.connection?.saveData === true;

const idle = () => new Promise((res) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => res(), { timeout: PRELOAD_MS.idle });
  else setTimeout(res, PRELOAD_MS.idleFallback);
});
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

/**
 * Orte zum Vorladen anmelden. first: vor alle wartenden (z. B. gerade gesuchter Ort).
 * Ein Ort, der schon wartet, wird nicht doppelt angemeldet.
 */
export function preload(places, { first = false, key = (p) => `${p.lat},${p.lon}` } = {}) {
  if (saveData() || Date.now() < limitedUntil()) return;
  const list = places.filter(Boolean);
  for (const p of first ? [...list].reverse() : list) {
    const k = key(p);
    const at = queue.findIndex((q) => q.k === k);
    if (at >= 0) { if (!first) continue; queue.splice(at, 1); }
    first ? queue.unshift({ k, p }) : queue.push({ k, p });
  }
  if (!running) run();
}

async function run() {
  running = true;
  try {
    while (queue.length) {
      // warten, bis die sichtbare Ansicht ihre Daten hat und der Browser Luft hat
      while (!ready()) await wait(PRELOAD_MS.readyPoll);
      if (offline()) { queue.length = 0; break; }
      const { p } = queue.shift();
      for (const step of steps) {
        await idle();
        if (offline()) break;
        if (Date.now() < limitedUntil()) { queue.length = 0; break; }
        try { await step(p); } catch { /* optional */ }
        await wait(GAP);
      }
    }
  } finally {
    running = false;
  }
}
