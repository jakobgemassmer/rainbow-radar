// Zwischenspeicher für Zusatzdaten je Ort (Messwerte, Stationsvorhersage, amtliche Warnungen): im Arbeitsspeicher und im
// Datenspeicher des Geräts (js/state.js) – nach einem Neustart, auch ohne Netz, sind sie sofort da.
import { lru } from './util.js';
import { storage } from './state.js';
import { MIN_MS } from './time.js';
import { STORE } from './config/tuning.js';
import { KEEP_H } from './config/timing.js';
import { APP_VERSION } from './config/sources.js';

const MIN_PER_H = 60;
const same = (v) => v;

/**
 * load(...args) holt den Wert (null: nichts Brauchbares), ttlMin: so lange (Minuten) gilt er ohne neuen Abruf.
 * Scheitert der Abruf, gilt der letzte Wert weiter, höchstens KEEP_H[name] Stunden; gibt es keinen, geht der Fehler an den Aufrufer.
 * @param name  Schlüssel in KEEP_H und im Datenspeicher
 * @param pack, unpack  Wert <-> JSON-taugliche Form
 */
export function placeCache(name, load, ttlMin, { pack = same, unpack = same } = {}) {
  const cache = lru(STORE.memPlaces); // Schlüssel -> { at, value }
  const younger = (c, min) => !!c && Math.abs(Date.now() - c.at) < min * MIN_MS;
  let filled = false;
  /** beim ersten Zugriff aus dem Datenspeicher füllen (vorher ist er nicht bereit); andere App-Version: verwerfen */
  function fill() {
    if (filled) return;
    filled = true;
    const s = storage.read('x:' + name, {});
    if (s.v !== APP_VERSION || !Array.isArray(s.list)) return;
    for (const [key, at, value] of s.list) cache.set(key, { at, value: value && unpack(value) });
  }
  const kept = (key) => { fill(); const c = cache.peek(key); return younger(c, KEEP_H[name] * MIN_PER_H) ? c : null; };
  function put(key, value) {
    cache.set(key, { at: Date.now(), value });
    const list = [...cache.entries()].filter(([, c]) => younger(c, KEEP_H[name] * MIN_PER_H)).map(([k, c]) => [k, c.at, c.value && pack(c.value)]);
    storage.write('x:' + name, { v: APP_VERSION, list });
    return value;
  }
  return {
    async get(key, { force = false }, ...args) {
      const c = kept(key);
      if (!force && younger(c, ttlMin)) return c.value;
      try {
        return put(key, await load(...args));
      } catch (e) {
        if (c) return c.value;
        throw e;
      }
    },
    /** zuletzt geholter Wert ohne Abruf, sonst null */
    peek: (key) => kept(key)?.value ?? null,
  };
}
