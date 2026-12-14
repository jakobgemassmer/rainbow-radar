// Zeichnungen: Sonnenbogen und Kompass für „Heute“ (SVG), Schneeflocke für die Radarkarte (Canvas).
// Wie js/icons.js reine Geometrie im eigenen Koordinatensystem (viewBox) – keine Einstellwerte.
// Was angezeigt wird (Zeiten, Stufen, Windstärke), entscheidet js/ui-today.js.
import { fxPhase, streakTime } from './fx.js';

/** s – Funkeln der Sterne im Sonnenbogen */
const STAR_TWINKLE_S = 3.6;

// ---------------- Sonnenbogen (viewBox 0 0 200 84) ----------------

const ARC = { cx: 100, cy: 70, rx: 80, ry: 56 };
/** Anteil der Taglänge, um den sich Bogenabschnitte überlappen (keine Haarlinien zwischen den Stücken) */
const ARC_OVERLAP = 0.002;
const STARS = [[18, 12, 1.1], [44, 26, 0.8], [70, 8, 1.2], [96, 20, 0.7], [128, 10, 0.9], [150, 30, 0.7], [186, 14, 1], [112, 36, 0.6], [30, 44, 0.6], [176, 46, 0.7]];

// Sonne mit Strahlen (SVG, um cx/cy)
function sunGlyph(cx, cy) {
  let rays = '';
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const x1 = cx + Math.cos(a) * 10.5, y1 = cy + Math.sin(a) * 10.5, x2 = cx + Math.cos(a) * 14, y2 = cy + Math.sin(a) * 14;
    rays += `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }
  return `<g class="sa-sun"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="12" class="sa-glow"/><path d="${rays}" class="sa-rays"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.5" class="sa-core"/></g>`;
}

/**
 * Sonnenbogen von Aufgang bis Untergang.
 * runs: Abschnitte { a, b, lv } (Unix-s, Stufe) – gelb = sonnig, hellgelb = teils sonnig, grau = bewölkt;
 * ohne Abschnitte ein durchgehender Bogen, der bis jetzt nachgezogen ist.
 */
export function sunArc({ rise, set, now, runs, night, text }) {
  const { cx: X, cy: Y, rx: RX, ry: RY } = ARC;
  const frac = (t) => Math.max(0, Math.min(1, (t - rise) / (set - rise)));
  const at = (t) => { const a = Math.PI * (1 - frac(t)); return [X + Math.cos(a) * RX, Y - Math.sin(a) * RY]; };
  const pt = (t) => at(t).map((v) => v.toFixed(1)).join(' ');
  const up = now >= rise && now <= set;
  const [cx, cy] = at(now);
  // durchgehender Bogen: Abschnitte stoßen aneinander (minimal überlappend, keine Haarlinien);
  // nur die Enden am Horizont sind rund – deshalb diese zuerst, die übrigen darüber
  const ov = ARC_OVERLAP * (set - rise);
  const seg = (r, cls) => `<path d="M${pt(r.a > rise ? r.a - ov : r.a)}A${RX} ${RY} 0 0 1 ${pt(r.b)}" class="sa-seg ${cls} lv-${r.lv}"/>`;
  const segs = runs.length ? seg(runs[0], 'sa-end') + (runs.length > 1 ? seg(runs.at(-1), 'sa-end') : '')
    + runs.slice(1, -1).map((r) => seg(r, '')).join('') : '';
  const left = `${X - RX} ${Y}`, right = `${X + RX} ${Y}`;
  return `<svg class="sun-arc" viewBox="0 0 200 84" aria-hidden="true">
      ${night ? `<g class="sa-stars">${STARS.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" style="--d:${fxPhase(STAR_TWINKLE_S, (x * 7 + y) % 10 / 10)}"/>`).join('')}</g>
        <path class="sa-moon" d="M170 8a11 11 0 1 0 9 17a9 9 0 1 1-9-17z"/>` : ''}
      ${segs || `<path d="M${left}A${RX} ${RY} 0 0 1 ${right}" class="sa-path"/>
      ${up ? `<path d="M${left}A${RX} ${RY} 0 0 1 ${cx.toFixed(1)} ${cy.toFixed(1)}" class="sa-done"/>` : ''}`}
      <path d="M6 70H194" class="sa-horizon"/>
      ${text ? `<text x="100" y="62" class="sa-txt">${text}</text>` : ''}
      ${up ? sunGlyph(cx, cy) : ''}
    </svg>`;
}

// ---------------- Kompass (viewBox 0 0 120 120) ----------------

/** Windlinien im Kompass (laufen in Windrichtung); Tempo hängt an der Windstärke */
function windStreaks(kmh) {
  const t = streakTime(kmh);
  if (t == null) return '';
  const lines = [[-27, 0], [-21, 0.5], [21, 0.25], [27, 0.75]];
  return `<g class="c-streaks" clip-path="url(#c-clip)" style="--t:${t.toFixed(2)}s">${lines.map(([dx, o]) =>
    `<path d="M${60 + dx} 66v-12" style="--d:${fxPhase(t, o)}"/>`).join('')}</g>`;
}

/** Kompass: Zifferblatt mit Teilstrichen und Himmelsrichtungen, Navigationspfeil in Windrichtung.
 *  sway: CSS-Variablen fürs Pendeln des Pfeils (js/fx.js swayStyle) */
export function compassRose(dir, wind, sway) {
  let minor = '', major = '';
  for (let i = 0; i < 72; i++) {
    if (i % 18 === 0) continue; // Platz für N/O/S/W
    const a = (i * 5 * Math.PI) / 180;
    const mid = i % 6 === 0;
    const r1 = mid ? 46 : 49;
    const seg = `M${(60 + Math.sin(a) * r1).toFixed(1)} ${(60 - Math.cos(a) * r1).toFixed(1)}L${(60 + Math.sin(a) * 54).toFixed(1)} ${(60 - Math.cos(a) * 54).toFixed(1)}`;
    if (mid) major += seg; else minor += seg;
  }
  // Pfeil zeigt, wohin der Wind weht; Punkt am Rand markiert, woher er kommt
  const rot = dir == null ? 0 : (dir + 180) % 360;
  const fromA = dir == null ? 0 : (dir * Math.PI) / 180;
  return `<svg class="compass" viewBox="0 0 120 120" aria-hidden="true">
    <circle cx="60" cy="60" r="58" class="c-face"/>
    <path d="${minor}" class="c-minor"/><path d="${major}" class="c-major"/>
    <text x="60" y="11" class="c-lbl c-n">N</text><text x="109" y="60" class="c-lbl">O</text>
    <text x="60" y="109" class="c-lbl">S</text><text x="11" y="60" class="c-lbl">W</text>
    <defs><clipPath id="c-clip"><circle cx="60" cy="60" r="33"/></clipPath></defs>
    <circle cx="60" cy="60" r="34" class="c-inner"/>
    ${dir == null ? '' : `
    <circle cx="${(60 + Math.sin(fromA) * 40).toFixed(1)}" cy="${(60 - Math.cos(fromA) * 40).toFixed(1)}" r="3.2" class="c-from"/>
    <g transform="rotate(${rot.toFixed(0)} 60 60)">
      ${windStreaks(wind)}
      <g class="c-sway" style="${sway}">
        <path d="M60 33 78 84 60 74 42 84Z" class="c-arrow"/>
        <path d="M60 33 60 74 42 84Z" class="c-arrow-shade"/>
      </g>
    </g>`}
  </svg>`;
}

// ---------------- Schneeflocke (Canvas, js/snowfall.js) ----------------

/** Vorgezeichnete Flocke: klein als Punkt, größer als sechsarmiger Stern (doppelte Auflösung) */
export function flakeSprite(r) {
  const css = Math.ceil(r * 2 + 6), c = document.createElement('canvas');
  c.width = c.height = css * 2;
  const x = c.getContext('2d'), m = css / 2;
  x.scale(2, 2);
  // dunkler Schatten: auch auf hellem Grund und hellem Violett sichtbar
  x.shadowColor = 'rgba(60,30,120,0.55)';
  x.shadowBlur = 1.5;
  x.fillStyle = x.strokeStyle = '#fff';
  if (r < 2) {
    x.beginPath(); x.arc(m, m, r, 0, Math.PI * 2); x.fill();
  } else {
    x.lineWidth = r > 3 ? 1.3 : 1.1;
    x.lineCap = 'round';
    x.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3, cx = Math.cos(a), sy = Math.sin(a);
      x.moveTo(m, m); x.lineTo(m + cx * r, m + sy * r);
      if (r > 3) { // kleine Seitenäste
        const bx = m + cx * r * 0.55, by = m + sy * r * 0.55, b = r * 0.35;
        x.moveTo(bx, by); x.lineTo(bx + Math.cos(a + 0.8) * b, by + Math.sin(a + 0.8) * b);
        x.moveTo(bx, by); x.lineTo(bx + Math.cos(a - 0.8) * b, by + Math.sin(a - 0.8) * b);
      }
    }
    x.stroke();
  }
  return { c, size: css };
}
