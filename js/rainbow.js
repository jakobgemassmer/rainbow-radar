// Der Regenbogen des Logos als Bewegung („Farben im Wettlauf“): Sechs Farben laufen nacheinander los, dann springen
// Wolke, Sonne und Tropfen hervor. Startbild (js/splash.js) und Ziehen zum Aktualisieren (js/ptr.js) zeichnen damit.
// Geometrie wie in tools/logo-gen.cjs; das fertige Bild gleicht dem Logo (js/logo-mark.js).
import { LOGO_MARK } from './logo-mark.js';

/** s – so lange dauert der Aufbau, danach steht das Logo */
export const RAINBOW_S = 1.5;
/** Farben: Hintergrund, in den der Bogen rechts übergeht, und Verlauf der Wolke */
export const RAINBOW_THEME = Object.freeze({
  splash: { bg: [10, 20, 48], cloud: ['#ffffff', '#cfd8e8'] },
  dark: { bg: [0, 0, 0], cloud: ['#ffffff', '#cfd8e8'] },
  light: { bg: [242, 242, 247], cloud: ['#e6ebf3', '#b8c3d6'] },
});
/** Gezeichneter Ausschnitt in Einheiten des Logos (mit Platz für Funken) */
const AREA = { x: -70, y: -60, w: 652, h: 600 };

const RGB = [[255, 59, 48], [255, 149, 0], [255, 204, 0], [52, 199, 89], [10, 132, 255], [175, 82, 222]];
const COLORS = RGB.length, FINE = 11; // Streifen je Farbe (weiche Übergänge)
const RACE = { from: 0.08, gap: 0.085, run: 0.64, ease: 2.6 }; // Start der ersten Farbe, Abstand, Laufzeit (s)
/** s – hier läuft die erste Farbe los, davor ist nichts zu sehen */
export const RAINBOW_FROM_S = RACE.from;
const SPARKS = 9, SPARK_S = 0.75;
/** Lage des Symbols (Sonne, Wolke, Tropfen) im Logo: [x, y, Größe] */
const SYMBOL = /<g transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)">/.exec(LOGO_MARK).slice(1).map(Number);

const clamp = (x) => Math.max(0, Math.min(1, x));
const part = (t, a, b) => clamp((t - a) / (b - a));
const smooth = (x) => x * x * (3 - 2 * x);
const mix = (a, b, x) => a + (b - a) * x;
const spring = (x, f = 11, d = 5.5) => (x <= 0 ? 0 : 1 - Math.exp(-d * x) * Math.cos(f * x));
const noise = (i) => { const v = Math.sin(i * 127.1 + 3.7) * 43758.5453; return v - Math.floor(v); };
const rgba = (c, a = 1) => `rgba(${c.join(',')},${a})`;

// Bogen in der Schrägsicht des Logos: r = Radius (1 außen), a = 0 links … 1 rechts
const project = (r, th) => {
  const c = r * Math.cos(th), s = 330 / (2.4 + c * Math.sin(0.6));
  return [c * Math.cos(0.6) * s, -(r * Math.sin(th) * 0.85 - 0.32) * s];
};
const FIT = (() => {
  const xs = [], ys = [];
  for (let q = 0; q <= COLORS; q++) for (let i = 0; i <= 16; i++) { const p = project(1 - q * 0.09, Math.PI * (1 - i / 16)); xs.push(p[0]); ys.push(p[1]); }
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y1 = Math.max(...ys);
  const s = Math.min(440 / (x1 - x0), 340 / (y1 - Math.min(...ys)));
  return { s, dx: 256 - ((x0 + x1) / 2) * s, dy: 388 - y1 * s };
})();
const point = (r, a) => { const p = project(r, Math.PI * (1 - a)); return [p[0] * FIT.s + FIT.dx, p[1] * FIT.s + FIT.dy]; };
const radius = (u) => 1 - u * 0.09;
const color = (u) => {
  const c = Math.max(0, Math.min(COLORS - 1, u - 0.5)), q = Math.min(COLORS - 2, Math.floor(c)), t = smooth(clamp((c - q - 0.5) / 0.55 + 0.5));
  return RGB[q].map((v, j) => Math.round(mix(v, RGB[q + 1][j], t)));
};

/** Fortschritt der Farbe n (0 … 1) */
const race = (t, n) => { const x = part(t, RACE.from + n * RACE.gap, RACE.from + n * RACE.gap + RACE.run); return x < 1 ? 1 - (1 - x) ** RACE.ease : 1; };

/** Stück des Bogens zwischen den Radien r0 und r1 vom linken Ende bis to (0 … 1) an den Pfad anhängen */
function strip(path, r0, r1, to) {
  const n = Math.max(4, Math.ceil(to * 32));
  path.moveTo(...point(r0, 0));
  for (let i = 1; i <= n; i++) path.lineTo(...point(r0, (to * i) / n));
  for (let i = n; i >= 0; i--) path.lineTo(...point(r1, (to * i) / n));
  path.closePath();
}

/** Der ganze Bogen, einmal gezeichnet (läuft unten aus, rechts in den Hintergrund) */
function drawArc(o, bg) {
  for (let i = 0; i < COLORS * FINE; i++) {
    const a = i / FINE, b = (i + 1) / FINE, path = new Path2D(); // ein Hauch Überlappung, sonst blitzen Nähte durch
    strip(path, radius(a), radius(b) - (i + 1 < COLORS * FINE ? 0.004 : 0), 1);
    o.fillStyle = rgba(color((a + b) / 2));
    o.fill(path);
  }
  const depth = o.createLinearGradient(36, 0, 476, 0), fade = o.createLinearGradient(249.6, 298.2, 256, 367.9);
  depth.addColorStop(0.35, rgba(bg, 0)); depth.addColorStop(1, rgba(bg, 0.45));
  fade.addColorStop(0, '#fff'); fade.addColorStop(1, 'rgba(255,255,255,0)');
  for (const [how, style] of [['source-atop', depth], ['destination-in', fade]]) {
    o.globalCompositeOperation = how;
    o.fillStyle = style;
    o.fillRect(AREA.x, AREA.y, AREA.w, AREA.h);
  }
}

function glow(c, x, y, r, rgb, a) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(rgb, a)); g.addColorStop(0.35, rgba(rgb, a * 0.45)); g.addColorStop(1, rgba(rgb, 0));
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}

/** Funken, die jede Farbe unterwegs verliert, und das Leuchten an ihrer Spitze */
function sparks(c, t) {
  for (let n = 0; n < COLORS; n++) {
    const r = radius(n + 0.5), t0 = RACE.from + n * RACE.gap, run = part(t, t0, t0 + RACE.run);
    if (run > 0 && run < 1) {
      const [x, y] = point(r, race(t, n));
      glow(c, x, y, 40, RGB[n], 0.75);
      glow(c, x, y, 15, [255, 255, 255], 1);
    }
    for (let i = 0; i < SPARKS; i++) {
      const at = 0.12 + (0.88 * i) / (SPARKS - 1), g = t - (t0 + RACE.run * (1 - (1 - at) ** (1 / RACE.ease)));
      if (g < 0 || g > SPARK_S) continue;
      const id = n * 20 + i, [x, y] = point(r, at), vx = (noise(id) - 0.35) * 130, vy = -60 - noise(id + 7) * 110;
      c.globalAlpha = 1 - g / SPARK_S;
      c.fillStyle = rgba(RGB[n]);
      c.beginPath();
      c.arc(x + vx * g, y + vy * g + 260 * g * g, (2 + noise(id + 3) * 3.6) * (1 - g * 0.7), 0, 7);
      c.fill();
      c.globalAlpha = 1;
    }
  }
}

/** Tropfen unter der Wolke: fallen einmal an ihren Platz, beim Laden (load = s) immer weiter */
const dropsAt = (t, load) => [0, 1, 2].map((i) => {
  if (load != null && load > i * 0.14) { const f = ((load - i * 0.14) % 0.72) / 0.72; return { y: -16 + f * 44, a: Math.min(1, f * 6, (1 - f) * 3.2) }; }
  const x = t - 1.1 - i * 0.08;
  return { y: x <= 0 ? 0 : -34 * (1 - Math.min(1, spring(x * 1.5, 9, 5))), a: clamp(x * 9) };
});

function symbol(c, t, load, [c1, c2], paths) {
  const sun = spring((t - 0.95) * 1.5), cloud = spring((t - 0.78) * 1.6), turn = (-150 * (1 - part(t, 0.95, 1.6)) ** 3 * Math.PI) / 180;
  c.save();
  c.translate(SYMBOL[0], SYMBOL[1]); c.scale(SYMBOL[2], SYMBOL[2]);
  if (sun > 0.01) {
    c.save();
    c.translate(-48, -48); c.scale(1.22 * sun, 1.22 * sun);
    c.save();
    c.rotate(turn); c.translate(38, 40);
    Object.assign(c, { strokeStyle: '#ffcc00', lineWidth: 11, lineCap: 'round' });
    c.stroke(paths.rays);
    c.restore();
    const g = c.createRadialGradient(-8, -9.6, 0, -8, -9.6, 56);
    g.addColorStop(0, '#ffe066'); g.addColorStop(1, '#ffb800');
    c.fillStyle = g;
    c.beginPath(); c.arc(0, 0, 40, 0, 7); c.fill();
    c.restore();
  }
  dropsAt(t, load).forEach((d, i) => {
    if (d.a <= 0) return;
    c.save();
    c.globalAlpha = d.a; c.translate(-36 + i * 38, d.y);
    const g = c.createLinearGradient(0, 52, 0, 87);
    g.addColorStop(0, '#5eb2ff'); g.addColorStop(1, '#0a84ff');
    c.fillStyle = g;
    c.fill(paths.drop);
    c.restore();
  });
  if (cloud > 0.01) {
    c.save();
    c.translate(0, 34); c.scale(cloud, cloud); c.translate(0, -34);
    const g = c.createLinearGradient(-106, -90, 98, 34);
    g.addColorStop(0, c1); g.addColorStop(1, c2);
    c.fillStyle = g;
    c.fill(paths.cloud);
    c.restore();
  }
  c.restore();
}

/**
 * Zeichenfläche einrichten (Größe aus ihrer Breite im Layout). Der fertige Bogen entsteht hier einmal; je Bild wird er
 * nur so weit aufgedeckt, wie die Farben sind – beim Start der App zählt jede Millisekunde Rechenzeit.
 * @returns {(t: number, load?: number|null) => void} zeichnet das Bild t Sekunden nach dem Beginn;
 *          load: Sekunden im Ladezustand (Tropfen fallen weiter), sonst null
 */
export function rainbow(canvas, theme) {
  canvas.width = Math.round((canvas.clientWidth || 200) * Math.min(2, window.devicePixelRatio || 1));
  canvas.height = Math.round((canvas.width * AREA.h) / AREA.w);
  const arc = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height });
  const c = canvas.getContext('2d'), o = arc.getContext('2d'), k = canvas.width / AREA.w;
  for (const x of [c, o]) x.setTransform(k, 0, 0, k, -AREA.x * k, -AREA.y * k);
  drawArc(o, theme.bg);
  const paths = {
    cloud: new Path2D('M-62 34h120a40 40 0 0 0 2-80a54 54 0 0 0-102-8a44 44 0 0 0-20 88z'),
    drop: new Path2D('M0 52c0 0-12 15-12 23a12 12 0 0 0 24 0c0-8-12-23-12-23z'),
    rays: new Path2D('M-38 -102v-14M-82 -84l-10 -10M-100 -40h-14M6 -84l10 -10'),
  };
  return (t, load = null) => {
    c.clearRect(AREA.x, AREA.y, AREA.w, AREA.h);
    c.save();
    if (race(t, COLORS - 1) < 1) {
      const open = new Path2D();
      for (let n = 0; n < COLORS; n++) { const to = race(t, n); if (to > 0.002) strip(open, radius(n), radius(n + 1) - 0.004, to); }
      c.clip(open);
    }
    c.drawImage(arc, AREA.x, AREA.y, AREA.w, AREA.h);
    c.restore();
    sparks(c, t);
    symbol(c, t, load, theme.cloud, paths);
  };
}
