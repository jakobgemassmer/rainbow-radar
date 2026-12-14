// RainViewer-Farbskala „Universal Blue“ (Regen und Schnee) → Reflektivität (dBZ). Feste Daten der Quelle,
// keine Stellschrauben: Die Tabellen geben wieder, was RainViewer liefert (Farbschema RV_TILE.scheme,
// js/config/sources.js), die Grenzen trennen dessen Farbfamilien. tests/config.test.mjs nimmt diese Datei
// von der Zahlenprüfung aus. Die eigenen Farben der App stehen in js/config/palette.js.
//
// Farbtabelle: https://www.rainviewer.com/api/color-schemes.html (Spalte Universal Blue, Regen und Schnee).
// Zusätzlich liefert RainViewer zwei dort nicht beschriebene Schnee-Paletten (rosa und flieder,
// ausgemessen an Kachelpaaren mit und ohne Schnee-Option); sie werden ebenfalls als Schnee gelesen.

/** Darunter (Deckkraft 0…255) gilt ein Pixel als durchsichtig: kein Niederschlag */
export const MIN_ALPHA = 8;
/** Schlüssel einer RGBA-Farbe (Pixel ab Index i) */
export const rgbaKey = (rgba, i) => ((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]) >>> 0;

// Regen, halbtransparent (Beige): Deckkraft je dBZ von −10 bis 14
const RAIN_ALPHA = [20,  25,  30,  36,  41,  46,  52,  57,  62,  68,  73,  78,  84,  89,  94,  100,  110,  120,  130,  140,  150,  160,  170,  180,  190];
// Regen, deckend: 15 … 65 dBZ (ab 65 Weiß)
const RAIN_RGB = [[136, 221, 238], [108, 209, 235], [81, 197, 232], [54, 186, 229], [27, 174, 226], [0, 163, 224], [0, 154, 213], [0, 145, 202], [0, 136, 191], [0, 127, 180], [0, 119, 170], [0, 112, 163], [0, 105, 156], [0, 98, 149], [0, 91, 142], [0, 85, 136], [0, 81, 128], [0, 78, 120], [0, 74, 112], [0, 71, 104], [255, 238, 0], [255, 224, 0], [255, 210, 0], [255, 197, 0], [255, 183, 0], [255, 170, 0], [255, 159, 0], [255, 149, 0], [255, 139, 0], [255, 129, 0], [255, 68, 0], [242, 54, 0], [230, 40, 0], [217, 27, 0], [205, 13, 0], [193, 0, 0], [168, 0, 0], [143, 0, 0], [118, 0, 0], [93, 0, 0], [255, 170, 255], [255, 159, 255], [255, 149, 255], [255, 139, 255], [255, 129, 255], [255, 119, 255], [255, 108, 255], [255, 98, 255], [255, 88, 255], [255, 78, 255], [255, 255, 255]];
// Schnee, deckend (cyan -> blau): Grünanteil je dBZ von 10 bis 75; halbtransparent: Deckkraft = (dBZ + 10)·12,75
const SNOW_G = [255,  248,  242,  235,  229,  223,  216,  210,  203,  197,  191,  184,  178,  171,  165,  159,  155,  152,  149,  146,  143,  139,  136,  133,  130,  127,  123,  120,  117,  114,  111,  107,  104,  101,  98,  95,  91,  88,  85,  82,  79,  75,  72,  69,  66,  63,  59,  56,  53,  50,  47,  43,  40,  37,  34,  31,  27,  24,  21,  18,  15,  12,  9,  6,  2,  0];
// Zwei weitere, nicht dokumentierte Schnee-Paletten (ausgemessen an Kachelpaaren mit/ohne Schnee):
// rosa (Grünanteil -> dBZ) und flieder (Rotanteil -> dBZ)
const SNOW_PINK = [[79, 38], [126, 25], [163, 15], [182, 10]];
const SNOW_LILAC = [[183, 25], [190, 20], [197, 15], [204, 10]];

const interp = (tab, x) => {
  if (x <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    if (x <= tab[i][0]) { const [x0, y0] = tab[i - 1], [x1, y1] = tab[i]; return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0); }
  }
  return tab[tab.length - 1][1];
};
const RAIN_ALPHA_TAB = RAIN_ALPHA.map((a, i) => [a, i - 10]);
const nearest = (list, f) => { let best = Infinity, k = 0; list.forEach((c, i) => { const e = f(c); if (e < best) { best = e; k = i; } }); return k; };

/** dBZ einer Regenfarbe (Universal Blue, r,g,b,a) */
export function ubToDbz(r, g, b, a) {
  if (a < MIN_ALPHA) return -Infinity;
  if (a < 255) return interp(RAIN_ALPHA_TAB, a);
  return 15 + nearest(RAIN_RGB, (c) => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2);
}

/** dBZ einer Schneefarbe oder null (keine Schneefarbe) */
export function snowToDbz(r, g, b, a) {
  if (a < MIN_ALPHA) return null;
  // halbtransparent: Schnee-Töne sind bläulich/rosa mit b ≥ 200, Regen-Beige hat b ≤ 151
  if (a < 255) return b >= 200 ? a / 12.75 - 10 : null;
  if (b >= 240 && r < 220 && g < r) return r >= 183 ? interp(SNOW_LILAC, r) : 25 + ((183 - r) * 5) / 7;
  if (b === 255 && r < 220) return 10 + nearest(SNOW_G, (x) => Math.abs(x - g));
  if (r === 255 && b > g && b > 0 && b < 255) return interp(SNOW_PINK, g);
  return null;
}

/**
 * Kennt decodeRGBA diese Farbe? Für den Wartungs-Check: Ändert RainViewer die Palette, sind
 * plötzlich viele Pixel unbekannt – die App würde Stärken dann falsch zuordnen.
 */
export function knownColor(r, g, b, a) {
  if (a < MIN_ALPHA || snowToDbz(r, g, b, a) !== null) return true;
  // halbtransparenter Regen: Beige-/Graustufen (r ≥ g ≥ b), Deckkraft im Bereich der Tabelle
  if (a < 255) return a >= RAIN_ALPHA[0] - 8 && a <= RAIN_ALPHA.at(-1) + 8 && r >= g && g >= b && r - b <= 80;
  const c = RAIN_RGB[nearest(RAIN_RGB, (c) => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2)];
  return (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2 <= 300;
}

/** Anteil unbekannter Farben unter den farbigen Pixeln eines RGBA-Bildes: { colored, unknown } */
export function paletteCheck(rgba) {
  const seen = new Map();
  let colored = 0, unknown = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < MIN_ALPHA) continue;
    colored++;
    const key = rgbaKey(rgba, i);
    let ok = seen.get(key);
    if (ok === undefined) seen.set(key, ok = knownColor(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]));
    if (!ok) unknown++;
  }
  return { colored, unknown };
}
