// Wischen zwischen den Hauptansichten (Heute ⇄ Vorschau ⇄ Radar ⇄ Klima ⇄ Orte).
// Nur transform/opacity, passive Listener. Bereiche, die selbst waagerecht reagieren
// (Stundenleiste, Wetterkopf, Tagesdiagramm, Karte, Schieberegler, Diagramme) und die Knöpfe der Karte sind ausgenommen.
import { reducedMotion } from './util.js';
import { frozen } from './config/freeze.js';

/** Wischen zwischen den Ansichten: Strecken in px, sonst Anteile der Breite */
const SWIPE = frozen({
  lockPx: 12,        // bis zur Richtungsentscheidung
  dirRatio: 1.3,     // waagerecht, wenn so viel mehr als senkrecht
  dist: 0.26,        // Anteil der Breite, ab dem gewechselt wird
  flick: 0.45,       // px/ms – schnelles Wischen genügt auch bei kurzer Strecke (ab flickMinPx)
  flickMinPx: 40,
  ms: 220,           // Dauer des Übergangs
  edgeGive: 0.2,     // am Rand (kein Nachbar) gibt die Ansicht nur so weit nach
  fade: { max: 0.35, rate: 0.5 }, // beim Ziehen ausblenden: höchstens max, je Breite rate
  out: { share: 0.7, shift: 0.45 }, // alte Ansicht: Anteil der Dauer, Weg (Anteil der Breite)
  inShift: 0.3,      // neue Ansicht kommt von so weit her
  cleanupMs: { back: 20, in: 30 }, // nach dem Übergang aufräumen (zusätzlich zur Dauer)
});
const S = SWIPE;

const IGNORE = '.hourly, .leaflet-container, .map-side, input, textarea, .chart-svg, #chart24, .hero-now, .sheet, .no-swipe';
const LOCK = S.lockPx, DIST = S.dist, FLICK = S.flick, DUR = S.ms;

/**
 * @param {{ views: string[], current: () => string, go: (name: string) => void }} o
 */
export function initSwipeNav({ views, current, go }) {
  if (!('ontouchstart' in window)) return;
  let x0 = 0, y0 = 0, t0 = 0, dx = 0, state = 'idle', el = null, raf = 0, busy = false;

  const target = (name) => {
    const v = document.getElementById('view-' + name);
    return v?.querySelector(':scope > .radar') || v; // Radar ist fixiert – dort das innere Element bewegen
  };
  const neighbor = (dir) => views[views.indexOf(current()) + dir] || null;

  const paint = () => {
    raf = 0;
    if (!el) return;
    const dir = dx < 0 ? 1 : -1;
    const w = window.innerWidth;
    // Am Rand (kein Nachbar) nur gummiartig nachgeben
    const off = neighbor(dir) ? dx : dx * S.edgeGive;
    el.style.transform = `translate3d(${off}px,0,0)`;
    el.style.opacity = String(1 - Math.min(S.fade.max, (Math.abs(off) / w) * S.fade.rate));
  };
  const clear = (node) => {
    if (!node) return;
    node.style.transition = '';
    node.style.transform = '';
    node.style.opacity = '';
    node.style.willChange = '';
  };

  window.addEventListener('touchstart', (e) => {
    state = 'idle'; // auch wenn das letzte Loslassen nicht ankam (berührtes Element inzwischen ersetzt)
    if (busy || e.touches.length !== 1) return;
    if (/\b(sheet|layer)-open\b/.test(document.documentElement.className)) return;
    if (e.target.closest(IGNORE)) return;
    if (!e.target.closest('main') || !views.includes(current())) return; // Tableiste usw. nicht
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = performance.now(); dx = 0;
    state = 'pending';
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (state === 'idle' || state === 'cancel') return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (state === 'pending') {
      if (Math.abs(mx) < LOCK && Math.abs(my) < LOCK) return;
      if (Math.abs(mx) > Math.abs(my) * S.dirRatio) {
        state = 'drag';
        el = target(current());
        if (el && !reducedMotion()) { el.style.transition = 'none'; el.style.willChange = 'transform, opacity'; }
      } else { state = 'cancel'; return; }
    }
    dx = mx;
    if (!reducedMotion() && !raf) raf = requestAnimationFrame(paint);
  }, { passive: true });

  const end = () => {
    if (state !== 'drag') { state = 'idle'; return; }
    state = 'idle';
    const dir = dx < 0 ? 1 : -1;
    const next = neighbor(dir);
    const v = Math.abs(dx) / Math.max(1, performance.now() - t0);
    const commit = next && (Math.abs(dx) > window.innerWidth * DIST || (v > FLICK && Math.abs(dx) > S.flickMinPx));
    const from = el;
    el = null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (reducedMotion() || !from) {
      clear(from);
      if (commit) go(next);
      return;
    }
    if (!commit) {
      from.style.transition = `transform ${DUR}ms ease-out, opacity ${DUR}ms ease-out`;
      from.style.transform = '';
      from.style.opacity = '';
      setTimeout(() => clear(from), DUR + S.cleanupMs.back);
      return;
    }
    busy = true;
    const w = window.innerWidth;
    const outMs = DUR * S.out.share;
    from.style.transition = `transform ${outMs}ms ease-in, opacity ${outMs}ms ease-in`;
    from.style.transform = `translate3d(${-dir * w * S.out.shift}px,0,0)`;
    from.style.opacity = '0';
    setTimeout(() => {
      clear(from);
      try { go(next); } catch (e) { busy = false; throw e; } // sonst bliebe das Wischen gesperrt
      const to = target(next);
      if (to) {
        to.style.transition = 'none';
        to.style.transform = `translate3d(${dir * w * S.inShift}px,0,0)`;
        to.style.opacity = '0';
        to.getBoundingClientRect(); // Startzustand übernehmen
        to.style.transition = `transform ${DUR}ms cubic-bezier(.2,.8,.2,1), opacity ${DUR}ms ease-out`;
        to.style.transform = '';
        to.style.opacity = '';
        setTimeout(() => { clear(to); busy = false; }, DUR + S.cleanupMs.in);
      } else busy = false;
    }, outMs);
  };
  window.addEventListener('touchend', end, { passive: true });
  window.addEventListener('touchcancel', () => {
    if (state === 'drag' && el) { clear(el); el = null; }
    state = 'idle';
  }, { passive: true });
}
