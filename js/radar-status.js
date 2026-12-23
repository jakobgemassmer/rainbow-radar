// Hinweis über der Radarkarte: Fehler und Auskünfte (status) und „Lädt …“ (busy).
import { esc } from './util.js';
import { RADAR_MAP as RM } from './config/display.js';

export const TILE_ERROR = 'Radarbilder konnten nicht geladen werden.';

export function createStatus(el) {
  let kind = '', msg = '', timer = 0, loading = 0;
  const layers = new Set(); // Radarebenen, die gerade Kacheln laden

  function status(text, k = 'info') {
    kind = text ? k : '';
    msg = text;
    el.innerHTML = text ? esc(text) : '';
    el.className = `map-status ${k}`;
    el.hidden = !text;
    if (!text) busy(0);
  }
  /** Diesen Hinweis (Text oder Muster) entfernen; andere bleiben */
  const clear = (what) => { if (msg && (what.test?.(msg) ?? msg === what)) status(''); };

  function showLoading() {
    if (kind === 'error') return;
    el.className = 'map-status loading';
    el.innerHTML = '<span class="dot-spin" aria-hidden="true"></span>Lädt …';
    el.hidden = false;
  }
  // lädt etwas Sichtbares? (das nächste Bild lädt beim Abspielen unsichtbar vor: zählt nicht)
  const isBusy = () => loading > 0 || [...layers].some((l) => l.options.opacity > 0);
  /** „Lädt …“ erst nach RADAR_MAP.loadingDelayMs zeigen (Bilder aus dem Speicher sind schneller gemalt: kein Aufblitzen) */
  function busy(delta) {
    loading = Math.max(0, loading + delta);
    if (isBusy()) {
      if (!timer && !el.classList.contains('loading')) timer = setTimeout(() => { timer = 0; if (isBusy()) showLoading(); }, RM.loadingDelayMs);
      return;
    }
    clearTimeout(timer); timer = 0;
    if (kind !== 'error' && el.classList.contains('loading')) { el.hidden = true; el.innerHTML = ''; el.className = 'map-status'; }
  }
  /** Ebene lädt Kacheln (on) bzw. ist fertig */
  function layerBusy(layer, on) { if (on) layers.add(layer); else layers.delete(layer); busy(0); }

  return { status, clear, busy, layerBusy };
}
