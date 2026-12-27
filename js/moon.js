// Mond: Phase, nächster Neumond und Vollmond – selbst gerechnet (Meeus, Astronomical Algorithms, Kap. 49; auf wenige
// Minuten genau) – und sein Bild. Die Zahlen sind astronomische Konstanten und Zeichenmaße, keine Einstellungen.
import { dayKey } from './time.js';
import { starDelay } from './fx.js';
import { LOCALE } from './config/display.js';

const RAD = Math.PI / 180;
const NEW_MOON_JD = 2451550.09766; // erster Neumond 2000 (Julianisches Datum)
const SYNODIC = 29.530588861;      // Tage von Neumond zu Neumond
const UNIX_JD = 2440587.5, DAY_MS = 864e5, DELTA_T_MS = 69e3; // ΔT: Erdrotation gegen gleichmäßige Zeit
/** Tage eines ganzen Umlaufs, gerundet – so lange läuft der kleine Film */
export const MOON_DAYS = SYNODIC;

/** Zeitpunkt (ms) einer Hauptphase: k ganzzahlig = Neumond, k + 0,5 = Vollmond (gezählt ab 2000) */
export function moonPhaseAt(k) {
  const T = k / 1236.85, E = 1 - 0.002516 * T;
  const m = (2.5534 + 29.1053567 * k) * RAD, n = (201.5643 + 385.81693528 * k) * RAD;
  const f = (160.7108 + 390.67050284 * k) * RAD, O = (124.7746 - 1.56375588 * k) * RAD;
  const full = Math.abs(k % 1) > 0.25;
  const c = full ? [-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515, 0.00209] : [-0.4072, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514, 0.00208];
  const jd = NEW_MOON_JD + SYNODIC * k + 0.00015437 * T * T
    + c[0] * Math.sin(n) + c[1] * E * Math.sin(m) + c[2] * Math.sin(2 * n) + c[3] * Math.sin(2 * f) + c[4] * E * Math.sin(n - m)
    + c[5] * E * Math.sin(n + m) + c[6] * E * E * Math.sin(2 * m) - 0.00111 * Math.sin(n - 2 * f) - 0.00017 * Math.sin(O);
  return (jd - UNIX_JD) * DAY_MS - DELTA_T_MS;
}

/** Letzte Hauptphase (halbe Zählung) vor oder bei ms */
function lastPhase(ms) {
  let k = Math.round((ms / DAY_MS + UNIX_JD - NEW_MOON_JD) / SYNODIC * 2) / 2 + 1;
  while (moonPhaseAt(k) > ms) k -= 0.5;
  return k;
}

/**
 * Mond zur Zeit ms: phase 0…1 (0 Neumond, 0,5 Vollmond), pct beleuchtet, name, nächster Neumond und Vollmond (ms).
 * Am Tag einer Phase zählt schon die nächste (den heutigen Vollmond nennt der Name).
 */
export function moonAt(ms, tz) {
  const k = lastPhase(ms), a = moonPhaseAt(k), b = moonPhaseAt(k + 0.5);
  const phase = (((k % 1) + 1) % 1 + ((ms - a) / (b - a)) * 0.5) % 1;
  const pct = ((1 - Math.cos(2 * Math.PI * phase)) / 2) * 100;
  const today = dayKey(ms / 1000, tz);
  const next = (full) => {
    let q = (full ? Math.floor(k - 0.5) + 0.5 : Math.floor(k));
    while (moonPhaseAt(q) <= ms || dayKey(moonPhaseAt(q) / 1000, tz) === today) q++;
    return moonPhaseAt(q);
  };
  const name = pct >= 98.5 ? 'Vollmond' : pct <= 1.5 ? 'Neumond' : phase < 0.5 ? 'Zunehmend' : 'Abnehmend';
  return { phase, pct: Math.round(pct), name, newMoon: next(false), fullMoon: next(true) };
}

/** „7. Jan.“ */
export const moonDate = (ms, tz) => new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', timeZone: tz }).format(ms);

/** Bild des Mondes. south: auf der Südhalbkugel steht er auf dem Kopf */
export function moonSvg(id, phase, { south = false } = {}) {
  const k = Math.cos(phase * 2 * Math.PI), rx = (Math.abs(k) * 30).toFixed(2), wax = phase < 0.5;
  const d = wax ? `M32 2A30 30 0 0 1 32 62A${rx} 30 0 0 ${k > 0 ? 0 : 1} 32 2Z` : `M32 2A30 30 0 0 0 32 62A${rx} 30 0 0 ${k > 0 ? 1 : 0} 32 2Z`;
  return `<svg class="moon" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><defs><clipPath id="${id}"><path d="${d}"/></clipPath></defs>
    <g${south ? ' transform="rotate(180 32 32)"' : ''}><circle cx="32" cy="32" r="30" fill="#2b3a66"/><g clip-path="url(#${id})"><circle cx="32" cy="32" r="30" fill="#f1eedd"/>
    <g fill="#d9d4bd"><circle cx="23" cy="22" r="7"/><circle cx="38" cy="17" r="4"/><circle cx="41" cy="33" r="8"/><circle cx="24" cy="42" r="5"/><circle cx="36" cy="48" r="3"/></g></g></g></svg>`;
}

/** Sterne der Mondkachel [x, y, r]: feste Lage (kleiner Zufallsgenerator mit festem Start) */
const STARS = (() => {
  let s = 9;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 11 }, () => [66 + r() * 104, 3 + r() * 34, 0.5 + r() * 0.7]);
})();
/** Sie funkeln wie die in der Sonnenkachel, jeder für sich */
export const moonStars = () => `<svg class="moon-stars" viewBox="0 0 173 132" preserveAspectRatio="xMidYMid slice" fill="#fff" aria-hidden="true">${
  STARS.map(([x, y, r], i) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" style="--d:${starDelay((i * 7) % 11 / 11)}"/>`).join('')}</svg>`;
