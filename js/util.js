const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let toastTimer;
export function toast(msg, { action, onAction, duration = 3500 } = {}) {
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

/** RGBA-Pixel (W×H) als PNG-Data-URL (für Bildebenen auf der Karte) */
export function rgbaToUrl(rgba, W, H) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  cv.getContext('2d').putImageData(new ImageData(rgba, W, H), 0, 0);
  return cv.toDataURL('image/png');
}
