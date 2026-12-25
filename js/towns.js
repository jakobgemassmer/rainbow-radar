// Lage der Städte aus js/cities.js, erst bei Bedarf geladen: Tippen auf der Radarkarte (js/radar-place.js), Landschaft in der
// Sichtweite-Kachel (js/scene.js).
import { distKm } from './math.js';

const SOUTH = 90, WEST = 180; // so weit sind Breite und Länge in js/cities.js verschoben, damit sie positiv sind
let cities = null;
/** Städte zum Einrasten: [[lat, lon, …] je Größenklasse], beim ersten Mal geladen */
export const loadCities = () => (cities ||= import('./cities.js').then(({ CITY_DATA, CITY_COUNT, CITY_SCALE }) => {
  const b = Uint8Array.from(atob(CITY_DATA), (c) => c.charCodeAt(0)), v = new DataView(b.buffer);
  let at = 0;
  return CITY_COUNT.map((n) => {
    const out = new Float32Array(n * 2);
    for (let i = 0; i < n * 2; i += 2, at += 4) { out[i] = v.getUint16(at, true) / CITY_SCALE.lat - SOUTH; out[i + 1] = v.getUint16(at + 2, true) / CITY_SCALE.lon - WEST; }
    return out;
  });
}).catch((e) => { cities = null; throw e; }));

/** Nächster Punkt aus list ([lat, lon] je Eintrag) im Umkreis km um at, sonst null */
export function nearest(list, at, km) {
  let best = null, d0 = km;
  for (const p of list) {
    const d = distKm(p, at);
    if (d <= d0) { d0 = d; best = p; }
  }
  return best;
}
