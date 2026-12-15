// Kleine Statistik-Helfer für Wertelisten: eine leere Liste ergibt null (nicht -Infinity oder NaN)
export const sum = (a) => a.reduce((s, v) => s + v, 0);
export const max = (a) => (a.length ? Math.max(...a) : null);
export const min = (a) => (a.length ? Math.min(...a) : null);
export const mean = (a) => (a.length ? sum(a) / a.length : null);
/** Werte von arr an den Indizes idx, ohne Lücken (null/undefined) */
export const pick = (arr, idx) => idx.map((i) => arr[i]).filter((v) => v != null);
