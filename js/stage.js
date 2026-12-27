// Wann Bewegungen laufen dürfen: Startbild (Klasse „splash-on“ am <html>, gesetzt von js/theme-boot.js, beendet von
// js/splash.js) und „nur beim ersten Mal je Ort“ (Diagramm der Vorschau, Himmel in der Favoritenliste).
// Das Startbild gibt es nur beim allerersten Öffnen; die Bewegungen je Ort sind im Arbeitsspeicher gemerkt: Wer die App
// schließt und neu öffnet, sieht sie wieder einmal.

const root = () => document.documentElement;
export const splashOn = () => root().classList.contains('splash-on');

/** fn aufrufen, sobald das Startbild weg ist (ist es schon weg: sofort) */
export function afterSplash(fn) {
  if (!splashOn()) { fn(); return; }
  new MutationObserver((_, o) => { if (!splashOn()) { o.disconnect(); fn(); } }).observe(root(), { attributeFilter: ['class'] });
}

/** Browser-/Statusleiste in der Farbe des Hintergrunds (css/tokens.css), solange das Startbild steht in dessen Farbe */
export function paintStatusBar() {
  const bar = getComputedStyle(root()).getPropertyValue(splashOn() ? '--splash-bg' : '--bg').trim();
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = bar; });
}

const shown = new Set();
/** Hat dieser Ort diese Bewegung (what) in dieser Sitzung schon gezeigt? */
export const wasShown = (what, key) => shown.has(`${what}:${key}`);
export const markShown = (what, key) => { shown.add(`${what}:${key}`); };
