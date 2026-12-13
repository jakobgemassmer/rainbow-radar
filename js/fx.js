// Dezente Wetter-Animationen (reines CSS, keine Schleife in JS).
// Positionen sind fest (Pseudo-Zufall mit Startwert), die Animationsphase hängt an der Uhrzeit:
// Wird die Ansicht neu gezeichnet (z. B. jede Minute), läuft die Bewegung nahtlos weiter.
// Bei "Bewegung reduzieren" blendet das CSS alle Effekte aus.
import { WIND_FX_KMH } from './config/thresholds.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
/** Negative Verzögerung passend zur Uhrzeit, damit ein Neuzeichnen die Phase nicht zurücksetzt */
const phase = (dur, off = 0) => `-${(((Date.now() / 1000) + off * dur) % dur).toFixed(2)}s`;
const f1 = (x) => x.toFixed(1);

/** n fallende Teilchen (Tropfen oder Flocken) in einer Ebene */
function particles(kind, n, { seed = 1, dur = [0.7, 1.1], size = [0.8, 1.2] } = {}) {
  const r = rng(seed);
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = dur[0] + r() * (dur[1] - dur[0]);
    const s = size[0] + r() * (size[1] - size[0]);
    out += `<i class="fx-${kind}" style="--x:${f1((i + r() * 0.9) * (100 / n))}%;--t:${t.toFixed(2)}s;--d:${phase(t, r())};--s:${s.toFixed(2)};--o:${(0.45 + r() * 0.5).toFixed(2)}"></i>`;
  }
  return out;
}

function clouds(n, seed) {
  const r = rng(seed);
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = 70 + r() * 50;
    out += `<i class="fx-cloud" style="--y:${f1(4 + r() * 40)}%;--w:${Math.round(110 + r() * 90)}px;--t:${t.toFixed(0)}s;--d:${phase(t, i / n + r() * 0.2)}"></i>`;
  }
  return out;
}

function stars(n, seed) {
  const r = rng(seed);
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = 2.5 + r() * 3;
    out += `<i class="fx-star" style="--x:${f1(r() * 100)}%;--y:${f1(r() * 55)}%;--s:${(0.6 + r() * 0.9).toFixed(2)};--t:${t.toFixed(2)}s;--d:${phase(t, r())}"></i>`;
  }
  return out;
}

/** Hintergrund-Ebene für den Wetterkopf nach WMO-Code */
export function heroFx(code, isDay) {
  if (code == null) return '';
  let inner = '', cls = '';
  const rain = (n, dur) => particles('drop', n, { seed: 7, dur });
  if (code === 151 || code === 161) {
    inner = clouds(3, 5) + particles('drop', 5, { seed: 7, dur: [0.8, 1.2] }); // vereinzelt: wenige Tropfen
    cls = code === 151 ? 'fx-drizzle' : '';
  } else if (code === 171) {
    inner = particles('flake', 6, { seed: 11, dur: [5, 8], size: [0.6, 1] });
  } else if (code <= 1) {
    inner = isDay ? '<i class="fx-glow"></i>' : stars(16, 3);
    cls = isDay ? 'fx-sun' : 'fx-night';
  } else if (code <= 3) {
    inner = clouds(code === 3 ? 4 : 3, 5);
  } else if (code === 45 || code === 48) {
    inner = '<i class="fx-fog"></i><i class="fx-fog fx-fog2"></i>';
  } else if (code >= 95) {
    inner = clouds(3, 5) + rain(34, [0.5, 0.75]) + '<i class="fx-flash"></i>';
    cls = 'fx-storm';
  } else if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    const n = code === 75 || code === 86 ? 34 : code === 71 || code === 77 ? 14 : 22;
    inner = particles('flake', n, { seed: 11, dur: [4.5, 7.5], size: [0.6, 1.3] });
  } else {
    // Niesel, Regen, Schauer (inkl. gefrierend)
    const n = { 51: 10, 53: 14, 55: 18, 56: 12, 57: 18, 61: 16, 63: 24, 65: 36, 66: 18, 67: 30, 80: 18, 81: 26, 82: 38 }[code] ?? 20;
    const drizzle = code >= 51 && code <= 57;
    inner = rain(n, drizzle ? [0.9, 1.3] : [0.55, 0.85]);
    cls = drizzle ? 'fx-drizzle' : '';
  }
  return `<div class="fx ${cls}" aria-hidden="true">${inner}</div>`;
}

/** Tropfen/Flocken für die Niederschlagskachel – nur wenn aktuell Niederschlag fällt (> 0) */
export function precipFx(now, snow) {
  if (!(now > 0)) return '';
  const n = Math.round(Math.max(5, Math.min(14, 4 + Math.sqrt(now) * 5)));
  return `<div class="fx fx-tile" aria-hidden="true">${snow
    ? particles('flake', n, { seed: 21, dur: [4, 6.5], size: [0.5, 1] })
    : particles('drop', n, { seed: 21, dur: [0.7, 1.05], size: [0.7, 1] })}</div>`;
}

/** Windlinien im Kompass (laufen in Windrichtung); Tempo hängt an der Windstärke */
export function windStreaks(kmh) {
  if (!(kmh >= WIND_FX_KMH.streaks)) return '';
  const t = Math.max(0.7, Math.min(3, 9 / Math.sqrt(kmh)));
  const lines = [[-27, 0], [-21, 0.5], [21, 0.25], [27, 0.75]];
  return `<g class="c-streaks" clip-path="url(#c-clip)" style="--t:${t.toFixed(2)}s">${lines.map(([dx, o]) =>
    `<path d="M${60 + dx} 66v-12" style="--d:${phase(t, o)}"/>`).join('')}</g>`;
}

/** Pendeln des Windpfeils: Ausschlag nach Böigkeit, Tempo nach Windstärke */
export function swayStyle(wind, gust) {
  if (!(wind >= WIND_FX_KMH.sway)) return '';
  const gusty = Math.max(0, (gust ?? wind) - wind);
  const amp = Math.min(9, 1.5 + gusty / 6);
  const t = Math.max(1.6, Math.min(6, 30 / Math.sqrt(wind + 4)));
  return `--amp:${amp.toFixed(1)}deg;--t:${t.toFixed(2)}s;--d:${phase(t)}`;
}

export { phase as fxPhase };
