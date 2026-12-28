// Zeichnungen: Sonnenbogen und Kompass für „Heute“ (SVG), Schneeflocke für die Radarkarte (Canvas).
// Wie js/icons.js reine Geometrie im eigenen Koordinatensystem (viewBox) – keine Einstellwerte.
// Was angezeigt wird (Zeiten, Stufen, Windstärke), entscheidet js/ui-today.js.
import { fxPhase, starDelay, streakTime } from './fx.js';

// ---------------- Sonnenbogen (viewBox 0 0 200 68) ----------------

const ARC = { cx: 100, cy: 57, rx: 84, ry: 43 };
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
  return `<svg class="sun-arc" viewBox="0 0 200 68" aria-hidden="true">
      ${night ? `<g class="sa-stars">${STARS.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" style="--d:${starDelay((x * 7 + y) % 10 / 10)}"/>`).join('')}</g>
        <path class="sa-moon" d="M170 8a11 11 0 1 0 9 17a9 9 0 1 1-9-17z"/>` : ''}
      ${segs || `<path d="M${left}A${RX} ${RY} 0 0 1 ${right}" class="sa-path"/>
      ${up ? `<path d="M${left}A${RX} ${RY} 0 0 1 ${cx.toFixed(1)} ${cy.toFixed(1)}" class="sa-done"/>` : ''}`}
      <path d="M4 57H196" class="sa-horizon"/>
      ${text ? `<text x="100" y="51" class="sa-txt">${text}</text>` : ''}
      ${up ? sunGlyph(cx, cy) : ''}
    </svg>`;
}

/** Auf- bzw. Untergang als Zeichen: halbe Sonne am Horizont, Pfeil hinauf oder hinab */
export const sunMark = (up) => `<svg class="sun-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 20.5h20M6.5 20.5a5.5 5.5 0 0 1 11 0M3.5 13l1.6 1.6M20.5 13l-1.6 1.6M12 ${up ? '10V3M8.8 6 12 2.8 15.2 6' : '2.8v7M8.8 6.700 12 9.900l3.200-3.200'}"/></svg>`;

/** Kleine Sonne vor den Sonnenstunden der schmalen Kachel */
export const sunDot = '<svg class="sun-dot" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.6"/><path d="M12 2v2.4M12 19.6V22M2 12h2.4M19.6 12H22M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M19.1 4.9l-1.7 1.7M6.6 17.4l-1.7 1.7"/></svg>';

// ---------------- Tagesverlauf in den Kacheln: Kurve oder Balken mit Achsen (viewBox 0 0 100 40, in die Breite gezogen) ----------------

const CURVE = { w: 100, h: 40, gap: 0.3 };
const STEPS = [1, 2, 5]; // mal Zehnerpotenzen: Schritte der Werte-Achse
const MAX_PARTS = 3;     // höchstens so viele Schritte

/** Achse mit runden Werten um lo…hi: { lo, hi, step } */
function niceAxis(lo, hi) {
  for (let ten = 0.1; ; ten *= 10) {
    for (const m of STEPS) {
      const step = m * ten, a = Math.floor(lo / step + 1e-6), b = Math.max(a + 1, Math.ceil(hi / step - 1e-6));
      if (b - a <= MAX_PARTS) return { lo: a * step, hi: b * step, step };
    }
  }
}

/** Farbe eines Werts auf der Skala [[Wert, Farbe], …] */
function colorAt(scale, x) {
  const k = scale.findIndex(([v]) => v >= x);
  if (k <= 0) return scale.at(k)[1];
  const [a, from] = scale[k - 1], [b, to] = scale[k];
  return `color-mix(in srgb, ${to} ${(((x - a) / (b - a)) * 100).toFixed(0)}%, ${from})`;
}

/**
 * Verlauf eines Tages; '' ohne Werte. v: Werte in gleichen Schritten, in der Einheit der Anzeige.
 * marks: Zeitmarken { at (0…1), text }, now: Stelle von jetzt (0…1) oder null, label: Zahl der Werte-Achse als Text,
 * zero: Achse ab 0, minSpan: kleinste gezeigte Spanne, top: höchster möglicher Wert, bars: Klasse je Balken, second: zweite
 * Kurve, scale: feste Skala ab 0 { colors: [[Wert, Farbe], …] aufsteigend, ticks: beschriftete Werte }: Die Achse zeigt immer die
 * ganze Skala (nur Werte darüber verlängern sie), die Kurve trägt an jeder Stelle die Farbe ihres Werts; id: dafür eindeutig
 */
export function dayCurve(v, { marks, now = null, label, zero = false, minSpan = 0, top = Infinity, bars = null, second = null, scale = null, id = '', limit = null }) {
  const have = [...v, ...(second || []), ...(limit?.v || [])].filter((x) => x != null);
  if (v.filter((x) => x != null).length < 2) return '';
  const hi0 = Math.max(...have), lo0 = zero ? 0 : Math.min(...have), room = Math.max(0, minSpan - (hi0 - lo0));
  const colors = scale?.colors;
  const hiWant = Math.min(top, hi0 + (zero ? room : room / 2)), { lo, hi, step } = scale ? { lo: 0, hi: Math.max(hi0, colors.at(-1)[0]) } : niceAxis(zero ? 0 : Math.max(0, Math.min(lo0, hiWant - minSpan)), hiWant);
  const { w, h, gap } = CURVE, up = (x) => 1 - (x - lo) / (hi - lo), y = (x) => (up(x) * h).toFixed(1), px = (i, n) => (i / (n - 1)) * w;
  const ticks = scale ? scale.ticks : Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, k) => lo + k * step);
  const paint = scale ? `url(#${id})` : 'currentColor';
  const defs = scale ? `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y(0)}" y2="${y(colors.at(-1)[0])}">${colors.map(([x, c]) => `<stop offset="${(x / colors.at(-1)[0]).toFixed(3)}" style="stop-color:${c}"/>`).join('')}</linearGradient></defs>` : '';
  let body, dot = '';
  if (bars) {
    const wide = w / v.length;
    body = v.map((x, i) => (x > 0 ? `<path class="${bars[i]}" d="M${(wide * (i + gap / 2)).toFixed(1)} ${h}V${y(x)}h${(wide * (1 - gap)).toFixed(1)}V${h}z"/>` : '')).join('');
  } else {
    const line = (a) => a.map((x, i) => (x == null ? '' : `${i && a[i - 1] != null ? 'L' : 'M'}${px(i, a.length).toFixed(1)} ${y(x)}`)).join('');
    const first = v.findIndex((x) => x != null), last = v.findLastIndex((x) => x != null);
    body = `<path class="cv-area" fill="${paint}" d="${line(v)}L${px(last, v.length).toFixed(1)} ${h}L${px(first, v.length).toFixed(1)} ${h}Z"/><path class="cv-line" stroke="${paint}" d="${line(v)}"/>${second ? `<path class="cv-line cv-2" stroke="currentColor" d="${line(second)}"/>` : ''}${limit ? `<path class="cv-limit ${limit.cls}" d="${line(limit.v)}"/>` : ''}`;
    if (now != null) {
      const at = now * (v.length - 1), i = Math.min(v.length - 2, Math.floor(at)), p = v[i], q = v[i + 1];
      if (p != null && q != null) { const x = p + (q - p) * (at - i); dot = `<i class="cv-dot" style="left:${(now * 100).toFixed(1)}%;top:${(up(x) * 100).toFixed(1)}%${scale ? `;color:${colorAt(colors, x)}` : ''}"></i>`; }
    }
  }
  const texts = ticks.map(label);
  return `<div class="cv" style="--yw:${Math.max(...texts.map((t) => t.length))}ch" aria-hidden="true">
      <div class="cv-y">${ticks.map((t, k) => `<span style="top:${(up(t) * 100).toFixed(1)}%">${texts[k]}</span>`).join('')}</div>
      <div class="cv-in"><svg class="cv-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${defs}<path class="cv-grid" d="${ticks.slice(1).map((t) => `M0 ${y(t)}H${w}`).join('')}"/><path class="cv-base" d="M0 ${h}H${w}"/>${body}</svg>${dot}</div>
      <div class="cv-ax">${marks.map((m) => `<span style="left:${(m.at * 100).toFixed(1)}%">${m.text}</span>`).join('')}<span class="cv-uhr">Uhr</span></div></div>`;
}

// ---------------- Barometer (viewBox 0 0 100 52): Bogen von Tief nach Hoch, Zeiger, Strich bei normal ----------------

const BARO = { cx: 50, cy: 46, r: 40, hand: 31, tick: [28, 33], hub: 4 };
/** hpa: Luftdruck, level: { min, max, normal } (js/config/thresholds.js: PRESSURE_LEVEL), id: für den Farbverlauf, eindeutig auf der Seite */
export function barometer(hpa, { min, max, normal }, id) {
  const { cx, cy, r, hand, tick, hub } = BARO;
  const at = (v, len) => { const a = Math.PI * (1 - Math.max(0, Math.min(1, (v - min) / (max - min)))); return `${(cx + Math.cos(a) * len).toFixed(1)} ${(cy - Math.sin(a) * len).toFixed(1)}`; };
  return `<svg class="baro" viewBox="0 0 100 52" aria-hidden="true"><defs><linearGradient id="${id}"><stop offset="0" class="baro-lo"/><stop offset=".5" class="baro-mid"/><stop offset="1" class="baro-hi"/></linearGradient></defs>
      <path class="baro-arc" stroke="url(#${id})" d="M${cx - r} ${cy}A${r} ${r} 0 0 1 ${cx + r} ${cy}"/><path class="baro-tick" d="M${at(normal, tick[0])}L${at(normal, tick[1])}"/><path class="baro-hand" d="M${cx} ${cy}L${at(hpa, hand)}"/><circle class="baro-hub" cx="${cx}" cy="${cy}" r="${hub}"/></svg>`;
}

// ---------------- Kompass (viewBox 0 0 120 120) ----------------

/** Windlinien im Kompass (laufen in Windrichtung); Tempo hängt an der Windstärke */
function windStreaks(kmh, clip) {
  const t = streakTime(kmh);
  if (t == null) return '';
  const lines = [[-27, 0], [-21, 0.5], [21, 0.25], [27, 0.75]];
  return `<g class="c-streaks" clip-path="url(#${clip})" style="--t:${t.toFixed(2)}s">${lines.map(([dx, o]) =>
    `<path d="M${60 + dx} 66v-12" style="--d:${fxPhase(t, o)}"/>`).join('')}</g>`;
}

/** Kompass: Zifferblatt mit Teilstrichen und Himmelsrichtungen, Navigationspfeil in Windrichtung.
 *  sway: CSS-Variablen fürs Pendeln des Pfeils (js/fx.js swayStyle); small: ohne feine Striche, größere Buchstaben;
 *  clip: id des Ausschnitts, je Kompass auf der Seite eine eigene */
export function compassRose(dir, wind, sway, small = false, clip = 'c-clip') {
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
  return `<svg class="compass${small ? ' compass-s' : ''}" viewBox="0 0 120 120" aria-hidden="true">
    <circle cx="60" cy="60" r="58" class="c-face"/>
    ${small ? '' : `<path d="${minor}" class="c-minor"/>`}<path d="${major}" class="c-major"/>
    <text x="60" y="11" class="c-lbl c-n">N</text><text x="109" y="60" class="c-lbl">O</text>
    <text x="60" y="109" class="c-lbl">S</text><text x="11" y="60" class="c-lbl">W</text>
    <defs><clipPath id="${clip}"><circle cx="60" cy="60" r="33"/></clipPath></defs>
    <circle cx="60" cy="60" r="34" class="c-inner"/>
    ${dir == null ? '' : `
    <circle cx="${(60 + Math.sin(fromA) * 40).toFixed(1)}" cy="${(60 - Math.cos(fromA) * 40).toFixed(1)}" r="3.2" class="c-from"/>
    <g transform="rotate(${rot.toFixed(0)} 60 60)">
      ${windStreaks(wind, clip)}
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
