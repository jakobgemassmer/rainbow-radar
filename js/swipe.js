// Wischen zwischen den Hauptansichten (Heute ⇄ Vorschau ⇄ Radar ⇄ Klima ⇄ Orte).
// Nur transform/opacity, passive Listener. Bereiche, die selbst waagerecht reagieren
// (Stundenleiste, Tagesdiagramm, Karte, Schieberegler, Diagramme), sind ausgenommen.
import { reducedMotion } from './util.js';

const IGNORE = '.hourly, .leaflet-container, input, textarea, .chart-svg, #chart24, .sheet, .no-swipe';
const LOCK = 12;          // px bis zur Richtungsentscheidung
const DIST = 0.26;        // Anteil der Breite, ab dem gewechselt wird
const FLICK = 0.45;       // px/ms – schnelles Wischen genügt auch bei kurzer Strecke
const DUR = 220;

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
    const off = neighbor(dir) ? dx : dx * 0.2;
    el.style.transform = `translate3d(${off}px,0,0)`;
    el.style.opacity = String(1 - Math.min(0.35, (Math.abs(off) / w) * 0.5));
  };
  const clear = (node) => {
    if (!node) return;
    node.style.transition = '';
    node.style.transform = '';
    node.style.opacity = '';
    node.style.willChange = '';
  };

  window.addEventListener('touchstart', (e) => {
    if (busy || e.touches.length !== 1) { state = 'idle'; return; }
    if (document.documentElement.classList.contains('sheet-open')) return;
    if (e.target.closest(IGNORE)) return;
    if (!e.target.closest('main')) return; // Tableiste usw. nicht
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = performance.now(); dx = 0;
    state = 'pending';
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (state === 'idle' || state === 'cancel') return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (state === 'pending') {
      if (Math.abs(mx) < LOCK && Math.abs(my) < LOCK) return;
      if (Math.abs(mx) > Math.abs(my) * 1.3) {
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
    const commit = next && (Math.abs(dx) > window.innerWidth * DIST || (v > FLICK && Math.abs(dx) > 40));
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
      setTimeout(() => clear(from), DUR + 20);
      return;
    }
    busy = true;
    const w = window.innerWidth;
    from.style.transition = `transform ${DUR * 0.7}ms ease-in, opacity ${DUR * 0.7}ms ease-in`;
    from.style.transform = `translate3d(${-dir * w * 0.45}px,0,0)`;
    from.style.opacity = '0';
    setTimeout(() => {
      clear(from);
      go(next);
      const to = target(next);
      if (to) {
        to.style.transition = 'none';
        to.style.transform = `translate3d(${dir * w * 0.3}px,0,0)`;
        to.style.opacity = '0';
        to.getBoundingClientRect(); // Startzustand übernehmen
        to.style.transition = `transform ${DUR}ms cubic-bezier(.2,.8,.2,1), opacity ${DUR}ms ease-out`;
        to.style.transform = '';
        to.style.opacity = '';
        setTimeout(() => { clear(to); busy = false; }, DUR + 30);
      } else busy = false;
    }, DUR * 0.7);
  };
  window.addEventListener('touchend', end, { passive: true });
  window.addEventListener('touchcancel', () => {
    if (state === 'drag' && el) { clear(el); el = null; }
    state = 'idle';
  }, { passive: true });
}
