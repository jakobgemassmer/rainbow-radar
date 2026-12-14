import { COORD_DECIMALS } from './config/sources.js';
import { BLOB_KEEP_MS } from './config/timing.js';
import { TOAST_MS } from './config/display.js';

/** Koordinate für Abfragen (COORD_DECIMALS Nachkommastellen) */
export const coord = (v) => (+v).toFixed(COORD_DECIMALS);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function debounce(fn, ms) {
  let t;
  const d = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  /** ausstehenden Aufruf verwerfen */
  d.cancel = () => clearTimeout(t);
  return d;
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let toastTimer;
export function toast(msg, { action, onAction, duration = TOAST_MS.normal } = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button" class="toast-btn">${esc(action)}</button>` : ''}`;
  el.classList.add('show');
  if (action) el.querySelector('button').onclick = () => { el.classList.remove('show'); onAction?.(); };
  clearTimeout(toastTimer);
  if (duration) toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

/** Name + Region eines Ortes, z. B. "Bayern, Deutschland" */
export function placeSubtitle(p) {
  if (!p) return '';
  return [p.admin && p.admin !== p.name ? p.admin : '', p.country].filter(Boolean).join(', ');
}

/**
 * RGBA-Pixel (W×H) als PNG-Blob-URL (für Bildebenen auf der Karte; null, wenn der Browser kein Bild liefert).
 * Blob-URLs liegen nicht als Base64-Text im Speicher; nicht mehr gebrauchte mit revokeLater freigeben.
 */
export function rgbaToBlobUrl(rgba, W, H) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  cv.getContext('2d').putImageData(new ImageData(rgba, W, H), 0, 0);
  return new Promise((res) => cv.toBlob((b) => res(b ? URL.createObjectURL(b) : null), 'image/png'));
}

/** Blob-URL verzögert freigeben: ein gerade angezeigtes Bild kann noch daran hängen */
export const revokeLater = (url, ms = BLOB_KEEP_MS) => { if (url) setTimeout(() => URL.revokeObjectURL(url), ms); };

/**
 * Ein asynchron nachgeladener Wert je Ort (Warnungen, Messwerte, Luft, Modellvergleich, Regen-Hochrechnung).
 * get(stamp, key, ...args) fragt neu an, sobald sich stamp (meist: neue Vorhersage) oder der Ort ändert oder renew()
 * aufgerufen wurde. Bis die Antwort da ist, gilt der bisherige Wert desselben Ortes, für einen anderen Ort initial(...args).
 * load(slot, ...args) liefert ein Promise auf den neuen Wert (undefined = bisherigen behalten) oder null (nichts
 * zu laden). Antworten einer überholten Anfrage werden verworfen; eine gültige ruft onUpdate auf, ein Fehler
 * onError(slot, error).
 */
export function asyncSlot({ load, initial = () => null, onUpdate, onError }) {
  let cur = null;
  return {
    get(stamp, key, ...args) {
      if (!cur || cur.stamp !== stamp || cur.key !== key || cur.renew) {
        const me = (cur = { stamp, key, value: cur?.key === key ? cur.value : initial(...args), at: Date.now(), busy: false });
        const p = load(me, ...args);
        if (p) {
          me.busy = true;
          p.then((v) => { if (cur === me && v !== undefined) { me.value = v; onUpdate(); } },
            (e) => { if (cur === me) onError?.(me, e); })
            .finally(() => { me.busy = false; });
        }
      }
      return cur.value;
    },
    /** Zustand der letzten Anfrage: { stamp, key, value, at, busy } oder null */
    get current() { return cur; },
    /** beim nächsten get neu anfragen (Wert bleibt bis zur Antwort) */
    renew() { if (cur) cur.renew = true; },
  };
}
