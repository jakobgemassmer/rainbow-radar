// Ortssuche mit Tippfehlern. Die Ortssuche von Open-Meteo findet Wortanfänge („Berl“ → Berlin), verzeiht aber keine
// vertauschten, fehlenden oder falschen Buchstaben („Berlni“ findet nichts). Dann fragt die App einige Varianten der
// Eingabe nach (kürzere Wortanfänge, vertauschte Nachbarbuchstaben) und ordnet alle Treffer nach Ähnlichkeit und
// Größe des Ortes: Die naheliegendsten stehen oben, ohne Hinweis „Meintest du …“. Reine Funktionen (ohne Netz).
import { SEARCH_TYPO as T, SEARCH_RANK as R } from './config/display.js';

const chars = (s) => [...String(s).trim().toLowerCase()];
const base = (c) => c.normalize('NFD').replace(/\p{M}/gu, '');

/**
 * Abstand zweier Zeichenfolgen (Arrays): Einfügen, Löschen, Ersetzen und Vertauschen benachbarter Zeichen kosten 1,
 * ein Zeichen, das sich nur im Akzent unterscheidet (o/ö), kostet T.accent.
 */
function distance(a, b) {
  const sub = (x, y) => (x === y ? 0 : base(x) === base(y) ? T.accent : 1);
  let before = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + sub(a[i - 1], b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1);
      cur.push(v);
    }
    before = prev;
    prev = cur;
  }
  return prev[b.length];
}

/** Abstand der Eingabe zu einem Ortsnamen: zum ganzen Namen oder (mit Aufschlag) zu seinem Anfang */
function typoScore(q, name) {
  const x = chars(q), n = chars(name);
  return Math.min(distance(x, n), distance(x, n.slice(0, x.length)) + T.prefixCost);
}

/** Heißt ein Ort genau so (Groß-/Kleinschreibung egal)? */
const sameName = (q, name) => chars(q).join('') === chars(name).join('');
/** Beginnt der Name mit der Eingabe? */
const startsWithQuery = (q, name) => chars(name).join('').startsWith(chars(q).join(''));

/**
 * Treffer der Eingabe selbst ordnen: Orte im eigenen Land zuerst, dann nach Größe; Weltstädte bleiben oben (SEARCH_RANK).
 * found: Treffer in der Reihenfolge der Ortssuche ({ name, population?, country_code, feature_code }), own: Land („DE“)
 */
export function rankPlaces(q, found, own) {
  const fold = (s) => chars(s).map(base).join(''), x = fold(q);
  const weight = (p, k) => {
    const n = fold(p.name), word = n.startsWith(x) && !/^\p{L}/u.test(n.slice(x.length));
    return Math.max(R.unknown, p.population || 0) * (p.country_code === own ? R.own : 1) * (word ? R.word : 1) * (word && k === 0 ? R.first : 1)
      * (/^(PPLX|ADM)/.test(p.feature_code || '') ? R.part : 1);
  };
  return found.map((p, k) => ({ p, k, w: weight(p, k) })).sort((a, b) => b.w - a.w || a.k - b.k).map((o) => o.p);
}

/**
 * Varianten nachfragen? Nur ab T.minLength Zeichen, wenn kein Ort genau so heißt und keiner mit mindestens
 * T.bigTown Einwohnern mit der Eingabe beginnt (beim Tippen von „Hambu“ ist Hamburg schon da).
 * results: Treffer der Ortssuche ({ name, population }).
 */
export function needsVariants(q, results) {
  if (chars(q).length < T.minLength) return false;
  return !results.some((r) => sameName(q, r.name) || (startsWithQuery(q, r.name) && r.population >= T.bigTown));
}

/** Varianten der Eingabe: kürzere Wortanfänge, ohne doppelten Buchstaben, vertauschte Nachbarbuchstaben (höchstens T.maxVariants) */
export function typoVariants(q) {
  const s = chars(q), out = new Set();
  const cut = (k) => { if (k >= T.minPrefix && k < s.length) out.add(s.slice(0, k).join('')); };
  for (let c = 1; c <= T.cuts; c++) cut(s.length - c);
  cut(T.shortPrefix);
  // doppelt getippter Buchstabe („Bberlin“)
  for (let i = 0; i < s.length - 1; i++) if (s[i] === s[i + 1]) out.add([...s.slice(0, i), ...s.slice(i + 1)].join(''));
  for (let i = 0; i < Math.min(s.length - 1, T.swaps); i++) {
    if (s[i] === s[i + 1]) continue;
    const t = [...s];
    [t[i], t[i + 1]] = [t[i + 1], t[i]];
    out.add(t.join(''));
  }
  return [...out].slice(0, T.maxVariants);
}

/**
 * Treffer nach Ähnlichkeit zur Eingabe und Größe ordnen ([{ name, population? }]). found: Treffer für die Eingabe
 * selbst, extra: Treffer der Varianten. Ähnliche kommen nach vorn; unähnliche Treffer der Varianten fallen weg, die
 * der Eingabe selbst bleiben dahinter (die Ortssuche kennt auch andere Namen: „Munich“ → München).
 */
export function rankTypos(q, found, extra) {
  const all = [...found.map((p) => ({ p, own: true })), ...extra.map((p) => ({ p, own: false }))]
    .map((x, k) => ({ ...x, k, s: typoScore(q, x.p.name) }));
  const best = Math.min(...all.map((x) => x.s));
  const limit = Math.min(Math.max(1, chars(q).length * T.maxShare), best + T.slack);
  const pop = (p) => (Number.isFinite(p.population) && p.population > 0 ? p.population : 0);
  const rank = (x) => x.s - T.popWeight * Math.log10(1 + pop(x.p));
  const close = all.filter((x) => x.s <= limit).sort((a, b) => rank(a) - rank(b) || a.k - b.k);
  return [...close, ...all.filter((x) => x.own && x.s > limit)].map((x) => x.p);
}
