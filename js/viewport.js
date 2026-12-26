// iPad und iPhone als App vom Home-Bildschirm: Nach Start oder Drehen behält das System manchmal die Seitenbreite der alten Lage. Dann
// steht die App in Hochformatbreite auf dem Querformat (rechts bleibt es schwarz) und Tippen trifft daneben. Hier fällt das auf, und
// die Seite bekommt ihre Breite ausdrücklich gesagt, bis das Gerät wieder gedreht oder das Fenster verändert wird.
import { VIEWPORT } from './config/display.js';

/**
 * Breite (px), die die Seite haben müsste, oder 0, wenn alles stimmt.
 * layout: { w, h } wie gezeichnet, view: Breite des sichtbaren Fensters, screen: { width, height } des Geräts, angle: Drehung (Grad)
 */
export function widthFix({ layout, view, screen, angle }) {
  const short = Math.min(screen.width, screen.height), long = Math.max(screen.width, screen.height), over = (a, b) => a > b + VIEWPORT.tolerance;
  const across = Math.abs(angle) === VIEWPORT.quarter;
  // Kein Fenster ist höher oder breiter als der Bildschirm in seiner jetzigen Lage
  if (across && over(layout.h, short) && !over(layout.w, short)) return long;
  if (!across && over(layout.w, short)) return short;
  return over(view, layout.w) ? Math.round(view) : 0;
}

export function initViewport() {
  const meta = document.querySelector('meta[name="viewport"]'), root = document.documentElement;
  if (!meta || !('standalone' in navigator) || typeof window.orientation !== 'number') return; // nur iOS und iPadOS
  const plain = meta.content;
  let forced = null, tries = 0; // forced: { w, angle }
  const read = () => ({ layout: { w: root.clientWidth, h: root.clientHeight }, view: window.visualViewport?.width ?? window.innerWidth, screen: window.screen, angle: window.orientation });
  const check = () => {
    if (document.hidden || Math.abs((window.visualViewport?.scale ?? 1) - 1) > VIEWPORT.zoomed) return; // vergrößert: nicht vergleichbar
    const now = read();
    if (forced) {
      // bleibt, bis gedreht wird oder das Fenster wirklich kleiner ist (geteilter Bildschirm): Dann ist es auch nicht mehr zu hoch
      const high = now.layout.h > Math.min(now.screen.width, now.screen.height) + VIEWPORT.tolerance;
      if (now.angle === forced.angle && (high || now.view > forced.w - VIEWPORT.tolerance)) return;
      forced = null;
      meta.content = plain;
      later();
      return;
    }
    const w = widthFix(now);
    if (!w || tries >= VIEWPORT.tries) return;
    tries++;
    forced = { w, angle: now.angle };
    meta.content = plain.replace('width=device-width', `width=${w}`);
  };
  let timers = [];
  const later = () => { timers.forEach(clearTimeout); timers = VIEWPORT.checkMs.map((ms) => setTimeout(check, ms)); };
  window.addEventListener('orientationchange', () => { tries = 0; later(); });
  for (const t of ['resize', 'pageshow']) window.addEventListener(t, later);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tries = 0; later(); } });
  later();
}
