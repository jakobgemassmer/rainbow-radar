// Ziehen zum Aktualisieren: Der Inhalt folgt dem Finger, darüber wächst der Regenbogen (js/rainbow.js) mit dem Zug.
// Beim Loslassen lädt die Ansicht neu, solange fallen die Tropfen. Passive Listener, bewegt wird nur transform/opacity.
import { reducedMotion } from './util.js';
import { frozen } from './config/freeze.js';
import { cssPx, cssMs } from './css-vars.js';
import { rainbow, RAINBOW_THEME, RAINBOW_S } from './rainbow.js';
import { isDark } from './theme.js';

/** Ziehen zum Aktualisieren (Lage beim Laden und Zurückfedern: --ptr-rest, --ptr-settle-ms in css/tokens.css) */
const PTR = frozen({
  thresholdPx: 72,   // px – ab hier wird beim Loslassen aktualisiert
  resist: 0.5,       // gezählt wird dieser Anteil des Fingerwegs
  maxPx: 122,        // px – weiter gibt der Inhalt nicht nach …
  softPx: 60,        // … und wird auf dem Weg dorthin immer zäher
  drawnS: 1.05,      // s – so weit ist der Regenbogen (js/rainbow.js) an der Schwelle gezeichnet
  dropsS: 1.7,       // s – ab hier fallen die Tropfen weiter, bis alles geladen ist
  waitS: 8,          // s – dauert das Laden länger (schlechtes Netz), gleitet der Inhalt zurück; geladen wird weiter
  vibrateMs: 8,      // ms – kurzes Vibrieren, wenn das Aktualisieren ausgelöst wird
});

const ease = (x) => 1 - (1 - x) ** 3;

/**
 * @param {{ can: () => boolean, onRefresh: () => Promise }} o can: Lässt sich die sichtbare Ansicht aktualisieren?
 * @returns {() => void} abbrechen, z. B. beim Wechsel der Ansicht (geladen wird weiter)
 */
export function initPullToRefresh({ can, onRefresh }) {
  const ind = document.getElementById('ptr'), page = document.getElementById('main');
  if (!ind || !('ontouchstart' in window)) return () => {};
  let startY = 0, startX = 0, dist = 0, active = false, raf = 0;
  let draw = null, y = 0, t = 0;
  let turn = 0; // zählt Vorgänge: Ein abgebrochener bewegt nichts mehr

  /** Lage des Inhalts (y), Stand des Regenbogens (t), Deckkraft */
  const paint = (load = null, alpha = 1) => {
    draw ??= rainbow(ind, isDark() ? RAINBOW_THEME.dark : RAINBOW_THEME.light);
    page.style.transform = y > 0 ? `translate3d(0, ${y.toFixed(1)}px, 0)` : ''; // nie stehen lassen: Festes in der Seite (Radar) hinge sonst daran
    ind.style.opacity = String(y > 0 ? alpha : 0);
    const still = reducedMotion(); // „Bewegung reduzieren“: fertiges Logo, das nur ein- und ausblendet
    if (still) ind.style.opacity = String(Math.min(alpha, y / cssPx('--ptr-rest')));
    if (y > 0) draw(still ? RAINBOW_S : t, still ? null : load);
  };
  /** Bewegung über ms Millisekunden (Infinity: bis fn false liefert); fn(Anteil, s) → weiter? */
  const move = (ms, fn) => new Promise((done) => {
    const mine = turn, t0 = performance.now();
    const step = (now) => {
      if (mine !== turn) { done(); return; }
      const s = Math.max(0, now - t0);
      if (fn(Math.min(1, s / ms), s / 1000) !== false && s < ms) { raf = requestAnimationFrame(step); return; }
      raf = 0; // frei für das nächste Ziehen (touchmove zeichnet nur, wenn kein Bild aussteht)
      done();
    };
    raf = requestAnimationFrame(step);
  });
  const settleMs = () => (reducedMotion() ? 1 : cssMs('--ptr-settle-ms'));
  const reset = () => {
    const y0 = y, t0 = t, grown = t0 > PTR.drawnS; // nach dem Laden blendet er aus, vorher schrumpft er zurück
    return move(settleMs(), (p) => { y = y0 * (1 - ease(p)); if (!grown) t = t0 * (1 - p); paint(null, 1 - p); });
  };
  const cancel = () => {
    if (!y && !active) return;
    turn++;
    active = false;
    cancelAnimationFrame(raf);
    raf = 0;
    y = dist = 0;
    paint();
  };

  window.addEventListener('touchstart', (e) => {
    active = false;
    if (y || window.scrollY > 0 || e.touches.length !== 1 || /\b(sheet|layer)-open\b|tiles-editing/.test(document.documentElement.className) || !can()) return;
    if (e.target.closest('.hourly, input') || !e.target.closest('main')) return;
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    active = true;
    dist = 0;
    draw = null; // Größe und Bildschirm können sich geändert haben
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!active) return;
    const dy = e.touches[0].clientY - startY;
    const dx = Math.abs(e.touches[0].clientX - startX);
    const pull = dy > 0 && dx <= dy && window.scrollY <= 0 ? dy * PTR.resist : 0;
    if (!pull && !dist) return;
    dist = pull;
    raf ||= requestAnimationFrame(() => {
      raf = 0;
      y = PTR.maxPx * (1 - Math.exp(-dist / PTR.softPx));
      t = PTR.drawnS * Math.min(1, dist / PTR.thresholdPx);
      paint();
    });
  }, { passive: true });

  const end = async () => {
    if (!active) return;
    active = false;
    cancelAnimationFrame(raf);
    raf = 0;
    if (dist < PTR.thresholdPx) { if (y) await reset(); return; }
    const mine = ++turn, y0 = y, t0 = t, rest = cssPx('--ptr-rest'), settle = settleMs();
    if (navigator.vibrate && !reducedMotion()) navigator.vibrate(PTR.vibrateMs);
    let loaded = false;
    const load = Promise.resolve().then(onRefresh).finally(() => { loaded = true; });
    // mindestens, bis der Regenbogen fertig ist – sonst blitzt er bei schnellem Netz nur auf
    await move(Infinity, (_, s) => {
      y = y0 + (rest - y0) * ease(Math.min(1, (s * 1000) / settle));
      t = t0 + s;
      paint(t > PTR.dropsS ? t - PTR.dropsS : null);
      return s < PTR.waitS && (!loaded || t < RAINBOW_S);
    });
    if (mine === turn) await reset();
    await load;
  };
  window.addEventListener('touchend', end, { passive: true });
  window.addEventListener('touchcancel', end, { passive: true });
  return cancel;
}
