// Zwischenspeicher für Zusatzdaten je Ort (Messwerte, Stationsvorhersage, amtliche Warnungen).
import { lru } from './util.js';
import { MIN_MS } from './time.js';
import { STORE } from './config/tuning.js';

/**
 * load(...args) holt den Wert (null: nichts Brauchbares), ttlMin: so lange (Minuten) gilt er ohne neuen Abruf.
 * Scheitert der Abruf, gilt der letzte Wert weiter; gibt es keinen, geht der Fehler an den Aufrufer.
 */
export function placeCache(load, ttlMin) {
  const cache = lru(STORE.memPlaces); // Schlüssel -> { at, value }
  return {
    async get(key, { force = false }, ...args) {
      const c = cache.get(key);
      if (c && !force && Date.now() - c.at < ttlMin * MIN_MS) return c.value;
      try {
        const value = await load(...args);
        cache.set(key, { at: Date.now(), value });
        return value;
      } catch (e) {
        if (c) return c.value;
        throw e;
      }
    },
    /** zuletzt geholter Wert ohne Abruf, sonst null */
    peek: (key) => cache.get(key)?.value ?? null,
  };
}
