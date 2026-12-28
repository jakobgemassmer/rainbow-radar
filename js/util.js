import { COORD_DECIMALS, BRIGHTSKY_URL } from './config/sources.js';
import { BLOB_KEEP_MS } from './config/timing.js';
import { TOAST_MS } from './config/display.js';

/** Koordinate für Abfragen (COORD_DECIMALS Nachkommastellen) */
export const coord = (v) => (+v).toFixed(COORD_DECIMALS);
/** Stundenwerte von Bright Sky (Messung oder Stationsvorhersage) von from bis to (Unix-s), Station höchstens maxKm entfernt */
export function brightskyUrl(lat, lon, from, to, maxKm) {
  const iso = (t) => new Date(t * 1000).toISOString();
  return `${BRIGHTSKY_URL}?${new URLSearchParams({ lat: coord(lat), lon: coord(lon), date: iso(from), last_date: iso(to), max_dist: String(maxKm * 1000) })}`;
}
/** Schlüssel eines Ortes für Zwischenspeicher: „lat,lon“ mit decimals Nachkommastellen (KEY_DECIMALS) */
export const coordKey = (lat, lon, decimals) => `${(+lat).toFixed(decimals)},${(+lon).toFixed(decimals)}`;

/** Erster Buchstabe groß */
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Zahl aus fremden Daten: nur endliche Zahlen, sonst null */
export const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Text aus fremden Daten: nur Strings, höchstens max Zeichen, sonst '' */
export const clampText = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Gerät meldet „offline“ (ohne navigator, z. B. in Tests: online) */
export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
/** Schwächeres Gerät: höchstens limit GB Arbeitsspeicher oder Prozessorkerne (sofern der Browser es verrät) */
export function smallDevice(limit) {
  const n = globalThis.navigator;
  return !!((n?.deviceMemory && n.deviceMemory <= limit) || (n?.hardwareConcurrency && n.hardwareConcurrency <= limit));
}

/**
 * Zwischenspeicher im Arbeitsspeicher mit Obergrenze: behält die max zuletzt benutzten Einträge (get und set
 * frischen auf). Haltbarkeit prüft, wer die Werte kennt (meist ein Feld „at“ im Wert).
 */
export function lru(max) {
  const m = new Map();
  return {
    get(k) {
      if (!m.has(k)) return undefined;
      const v = m.get(k);
      m.delete(k);
      m.set(k, v);
      return v;
    },
    /** ohne die Reihenfolge zu ändern */
    peek: (k) => m.get(k),
    set(k, v) {
      m.delete(k);
      m.set(k, v);
      while (m.size > max) m.delete(m.keys().next().value);
      return v;
    },
    delete: (k) => m.delete(k),
    entries: () => m.entries(),
    get size() { return m.size; },
  };
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
/** Titel einer Kachel mit kleinem Zusatz, wofür sie gilt: „Wind aktuell“, „Sonne morgen“, „Klimatabelle 2025“ */
export const noted = (name, note) => `${esc(name)}${note ? ` <span class="tt-n">${note}</span>` : ''}`;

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

/** Fehler melden, ohne den laufenden Ablauf abzubrechen (Konsole/Fehlerereignis wie ein ungefangener Fehler) */
export const report = (e) => (typeof reportError === 'function' ? reportError(e) : console.error(e));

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
        let p;
        // ein Fehler beim Anstoßen gilt wie ein fehlgeschlagener Abruf (das Zeichnen läuft weiter)
        try { p = load(me, ...args); } catch (e) { p = Promise.reject(e); }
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
