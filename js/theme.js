// Erscheinungsbild: System (folgt dem Gerät), Hell oder Dunkel.
// js/theme-boot.js setzt data-theme am <html> schon vor dem ersten Zeichnen;
// hier wird es nachgeführt, wenn sich die Einstellung oder das System ändert.
// Das Stylesheet richtet sich nur nach [data-theme="dark"].
import { getSettings, on } from './state.js';
import { report } from './util.js';

export const THEME_OPTIONS = [['auto', 'System'], ['light', 'Hell'], ['dark', 'Dunkel']];

/** 'light' | 'dark' aus Einstellung und Systemeinstellung */
function resolveTheme(pref, systemDark) {
  return pref === 'dark' || (pref !== 'light' && systemDark) ? 'dark' : 'light';
}

export const isDark = () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';

const subs = new Set();
/** Rückruf bei Wechsel hell ↔ dunkel (für Bilder, die nicht per CSS gefärbt werden) */
export function onThemeChange(fn) { subs.add(fn); return () => subs.delete(fn); }

let mq = null;
function apply() {
  const t = resolveTheme(getSettings().theme, !!mq?.matches);
  const el = document.documentElement;
  const changed = el.dataset.theme !== t;
  el.dataset.theme = t;
  // Browser-/Statusleiste in der Farbe des Hintergrunds (--bg in css/tokens.css, je Erscheinungsbild)
  const bar = getComputedStyle(el).getPropertyValue('--bg').trim();
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = bar; });
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
  if (changed) subs.forEach((fn) => { try { fn(t); } catch (e) { report(e); } });
}

export function initTheme() {
  mq = matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener?.('change', apply);
  on('settings', apply);
  apply();
}
