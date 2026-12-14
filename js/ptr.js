// Leichtgewichtiges Pull-to-Refresh (nur transform/opacity, passive Listener).
import { reducedMotion } from './util.js';
import { frozen } from './config/freeze.js';
import { cssPx, cssMs } from './css-vars.js';

/** Ziehen zum Aktualisieren (Versatz und Zurückfedern: --ptr-offset, --ptr-settle-ms in css/tokens.css) */
const PTR = frozen({
  thresholdPx: 72, maxPx: 110, // px – ab thresholdPx wird beim Loslassen aktualisiert; weiter als maxPx geht es nicht
  resist: 0.5,       // Anzeige folgt dem Finger mit diesem Anteil
  turnDeg: 270,      // Drehung bis zur Auslöseschwelle
  vibrateMs: 8,       // ms – kurzes Vibrieren, wenn das Aktualisieren ausgelöst wird
});

const THRESHOLD = PTR.thresholdPx;
const MAX = PTR.maxPx;

export function initPullToRefresh(onRefresh) {
  const ind = document.getElementById('ptr');
  if (!ind || !('ontouchstart' in window)) return;
  let startY = 0, startX = 0, dist = 0, active = false, busy = false, raf = 0;

  const paint = () => {
    raf = 0;
    const p = Math.min(1, dist / THRESHOLD);
    ind.style.transform = `translate3d(-50%, ${Math.min(dist, MAX) - cssPx('--ptr-offset')}px, 0) rotate(${p * PTR.turnDeg}deg)`;
    ind.style.opacity = String(p);
    ind.classList.toggle('armed', dist >= THRESHOLD);
  };
  const reset = () => {
    ind.classList.add('settle');
    dist = 0;
    paint();
    setTimeout(() => ind.classList.remove('settle', 'loading'), cssMs('--ptr-settle-ms'));
  };

  window.addEventListener('touchstart', (e) => {
    if (busy || window.scrollY > 0 || e.touches.length !== 1 || document.body.classList.contains('sheet-open')) return;
    if (e.target.closest('.hourly, input, .no-ptr, .radar') || document.documentElement.classList.contains('map-mode')) return;
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    active = true;
    dist = 0;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!active) return;
    const dy = e.touches[0].clientY - startY;
    const dx = Math.abs(e.touches[0].clientX - startX);
    if (dy <= 0 || dx > dy || window.scrollY > 0) { if (dist) { dist = 0; paint(); } return; }
    dist = dy * PTR.resist;
    if (!raf) raf = requestAnimationFrame(paint);
  }, { passive: true });

  const end = async () => {
    if (!active) return;
    active = false;
    if (dist >= THRESHOLD && !busy) {
      busy = true;
      ind.classList.add('settle', 'loading');
      dist = THRESHOLD;
      paint();
      if (navigator.vibrate && !reducedMotion()) navigator.vibrate(PTR.vibrateMs);
      try { await onRefresh(); } finally { busy = false; reset(); }
    } else if (dist) {
      reset();
    }
  };
  window.addEventListener('touchend', end, { passive: true });
  window.addEventListener('touchcancel', end, { passive: true });
}
