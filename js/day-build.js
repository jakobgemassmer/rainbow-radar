// Das Tagesdiagramm der Vorschau baut sich von links nach rechts auf: Kurven, dahinter öffnet sich die Spannbreite, dazu
// Tage, Werte, Symbole und Tropfen. Nur beim ersten Mal je Ort und Sitzung (js/stage.js). Kommen währenddessen neue Daten
// oder ändert sich die Breite, zeichnet js/charts.js neu – der Aufbau läuft dann an derselben Stelle weiter.
import { bandPath } from './math.js';
import { reducedMotion } from './util.js';
import { frozen } from './config/freeze.js';
import { splashOn, wasShown, markShown } from './stage.js';

const BUILD = frozen({
  lineS: 1.4,      // s – so lange laufen die Kurven über alle Tage
  bandS: 0.5,      // s – danach öffnet sich die Spannbreite hinter der Kurve
  overPx: 3,       // Rand der sichtbaren Fläche (halbe Strichbreite und runde Enden)
  // je Teil: Abstand zur Kurve und Dauer (s), Weg (px)
  parts: {
    label: { after: -0.12, s: 0.24, y: -5 },
    max: { after: 0, s: 0.28, y: 7 },
    min: { after: 0, s: 0.28, y: -7 },
    icon: { after: 0.04, s: 0.36, y: 0 },
    drop: { after: 0.18, s: 0.28, y: -7 },
  },
  iconPop: 'cubic-bezier(.3, 1.6, .5, 1)',
});
const END_S = BUILD.lineS + Math.max(BUILD.bandS, ...Object.values(BUILD.parts).map((p) => p.after + p.s));

const clamp = (x) => Math.max(0, Math.min(1, x));
const smooth = (x) => x * x * (3 - 2 * x);
const out = (x) => 1 - (1 - x) ** 3;
/** Zeitpunkt (s), zu dem die Kurven den Anteil f der Breite erreichen (Umkehrung von smooth) */
const when = (f) => BUILD.lineS * (0.5 - Math.sin(Math.asin(1 - 2 * clamp(f)) / 3));

let run = null; // { key, t0 (null: wartet, bis das Diagramm zu sehen ist), el, g, anims, raf }

/** Teile eines Tages (Texte, Symbole, Tropfen) über die Web-Animationen des Browsers */
function animateParts(g) {
  const kind = (e) => (e.matches('.dc-day, .dc-date') ? 'label' : e.matches('.dc-min') ? 'min' : e.matches('.dc-val') ? 'max' : e.localName === 'use' ? 'icon' : 'drop');
  return [...g.svg.querySelectorAll('[data-col]')].map((e) => {
    const k = kind(e), p = BUILD.parts[k], at = when((g.cx(+e.dataset.col) - g.x0) / (g.x1 - g.x0)) + p.after;
    if (k === 'icon') { // um die eigene Mitte (Koordinaten der Zeichnung)
      const mid = (a, size) => +e.getAttribute(a) + e.getAttribute(size) / 2;
      e.style.transformOrigin = `${mid('x', 'width')}px ${mid('y', 'height')}px`;
    }
    // „translate“ und „scale“ statt „transform“: Tropfen haben schon ein transform
    const from = k === 'icon' ? { opacity: 0, scale: '0' } : { opacity: 0, translate: `0 ${p.y}px` };
    const to = k === 'icon' ? { opacity: 1, scale: '1' } : { opacity: 1, translate: '0 0' };
    const a = e.animate([from, to], { duration: p.s * 1000, delay: Math.max(0, at) * 1000, fill: 'backwards', easing: k === 'icon' ? BUILD.iconPop : 'ease-out' });
    a.pause();
    return a;
  });
}

/** Kurven und Spannbreite nach t Sekunden */
function frame({ g }, t) {
  const tip = g.x0 + smooth(clamp(t / BUILD.lineS)) * (g.x1 - g.x0);
  g.clip.setAttribute('width', t <= 0 ? 0 : (tip + (t >= BUILD.lineS ? BUILD.overPx : 0)).toFixed(1));
  for (const b of g.bands) {
    const open = (p) => out(clamp((t - when((p[0] - g.x0) / (g.x1 - g.x0))) / BUILD.bandS));
    const edge = (side) => b.points.map((p) => [p[0], p[1] + (p[side] - p[1]) * open(p)]);
    b.el.setAttribute('d', bandPath(edge(2), edge(3)));
  }
}

/** Aufbau beenden: Es bleibt das fertige Diagramm */
function finish() {
  if (!run) return;
  cancelAnimationFrame(run.raf);
  run.anims.forEach((a) => a.cancel());
  frame(run, END_S);
  run.g.group.removeAttribute('clip-path');
  run = null;
}

function tick(now) {
  if (!run) return;
  const visible = run.el.clientWidth > 0;
  if (run.t0 == null) {
    if (visible && !splashOn()) {
      run.t0 = now;
      markShown('chart', run.key);
      run.anims.forEach((a) => a.play());
    }
  } else if (!visible || now - run.t0 > END_S * 1000) { finish(); return; }
  else frame(run, (now - run.t0) / 1000);
  run.raf = requestAnimationFrame(tick);
}

/**
 * Frisch gezeichnetes Diagramm aufbauen lassen, wenn dieser Ort es noch nicht gezeigt hat (sonst bleibt es, wie es ist).
 * @param {HTMLElement} el Behälter des Diagramms
 * @param {string} key Ort
 * @param g Rückgabe von dayChart (js/charts.js)
 */
export function buildDayChart(el, key, g) {
  if (run && run.key !== key) { cancelAnimationFrame(run.raf); run = null; }
  if (!g || !(g.x1 > g.x0) || (!run && wasShown('chart', key))) return;
  if (reducedMotion()) { markShown('chart', key); return; }
  if (run) cancelAnimationFrame(run.raf);
  run = { key, t0: run?.t0 ?? null, el, g, anims: animateParts(g), raf: 0 };
  g.group.setAttribute('clip-path', `url(#${g.clip.parentNode.id})`);
  const now = performance.now(), t = run.t0 == null ? 0 : now - run.t0;
  frame(run, t / 1000);
  if (run.t0 != null) run.anims.forEach((a) => { a.currentTime = t; a.play(); });
  run.raf = requestAnimationFrame(tick);
}
