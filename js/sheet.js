// Bottom-Sheet (HIG "Sheet"): gleitet von unten herein, schließt per Schließen-Knopf,
// Escape, Zurück-Geste/-Taste, Tippen auf den Hintergrund oder Ziehen nach unten.
import { uiIcon } from './icons.js';
import { reducedMotion } from './util.js';
import { frozen } from './config/freeze.js';
import { cssMs } from './css-vars.js';
import { isLayerOpen } from './layer.js';

/** Gesten im Blatt (px); Laufzeiten: --sheet-ms, --sheet-fade-ms in css/tokens.css */
const SHEET = frozen({
  lockPx: 10, dirRatio: 1.3, // px bis zur Richtungsentscheidung; seitlich, wenn so viel mehr waagerecht als senkrecht
  // seitlich zum nächsten Tag wischen
  side: { follow: 0.35, fadeMax: 0.4, fadePx: 600, switchPx: 60, inShiftPx: 60, inOpacity: 0.4 },
  closePx: 110,      // nach unten ziehen schließt ab dieser Strecke
});

let el = null, backdrop = null, body = null, titleEl = null, extraEl = null;
let lastFocus = null;
let openState = false;
let onCloseCb = null;
let onSwipeCb = null;
let ownBacks = 0; // eigene history.back(), deren popstate noch aussteht
const pushEntry = () => history.pushState({ sheet: true }, '', location.hash || '#');

function build() {
  backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  el = document.createElement('div');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'sheet-title');
  el.innerHTML = `
    <div class="sheet-grab" aria-hidden="true"><span></span></div>
    <div class="sheet-head">
      <h2 id="sheet-title" class="sheet-title"></h2>
      <div class="sheet-extra"></div>
      <button type="button" class="icon-btn sheet-close" aria-label="Schließen">${uiIcon('close')}</button>
    </div>
    <div class="sheet-body" tabindex="0"></div>`;
  document.body.append(backdrop, el);
  body = el.querySelector('.sheet-body');
  titleEl = el.querySelector('.sheet-title');
  extraEl = el.querySelector('.sheet-extra');
  el.querySelector('.sheet-close').addEventListener('click', () => closeSheet());
  backdrop.addEventListener('click', () => closeSheet());
  el.addEventListener('keydown', onKey);
  // Escape auch dann, wenn der Fokus (z. B. nach Neu-Rendern) außerhalb liegt
  document.addEventListener('keydown', (e) => { if (openState && e.key === 'Escape' && !el.contains(e.target) && !isLayerOpen()) { e.preventDefault(); closeSheet(); } });
  initDrag();
  window.addEventListener('popstate', () => {
    // eigenes Zurück beim Schließen: nichts tun (sonst schlösse es ein gleich wieder geöffnetes Blatt)
    if (ownBacks) {
      // gleich wieder geöffnet: Verlaufseintrag erst jetzt anlegen (vorher hätte das Zurück ihn genommen)
      if (!--ownBacks && openState && !history.state?.sheet) pushEntry();
      return;
    }
    if (openState && !history.state?.sheet) close(true); // sonst schloss nur eine Ebene über dem Blatt (js/layer.js)
  });
}

function onKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); closeSheet(); return; }
  if (e.key !== 'Tab') return;
  const f = [...el.querySelectorAll('button, [href], input, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/**
 * Öffnet bzw. ersetzt den Inhalt. render(bodyEl) füllt den Inhalt. Der Inhaltsbereich wird für alle Sheets
 * wiederverwendet: Klicks darin per body.onclick behandeln (wird hier zurückgesetzt), nicht per addEventListener.
 * opts: { title, extra (HTML für Kopfzeile), onClose, onSwipe(dir) – seitliches Wischen: +1 = weiter, −1 = zurück; liefert false, wenn es nicht weitergeht }
 */
export function openSheet({ title, extra = '', render, onClose, onSwipe }) {
  if (!el) build();
  titleEl.textContent = title;
  extraEl.innerHTML = extra;
  body.innerHTML = '';
  body.onclick = null;
  render(body);
  body.scrollTop = 0;
  onCloseCb = onClose || null;
  onSwipeCb = onSwipe || null;
  if (openState) return el;
  openState = true;
  lastFocus = document.activeElement;
  document.documentElement.classList.add('sheet-open');
  document.body.classList.add('sheet-open');
  if (!ownBacks) pushEntry();
  el.style.transform = '';
  requestAnimationFrame(() => {
    backdrop.classList.add('show');
    el.classList.add('show');
    setTimeout(() => el.querySelector('.sheet-close').focus({ preventScroll: true }), reducedMotion() ? 0 : cssMs('--sheet-fade-ms'));
  });
  return el;
}

export function updateSheetTitle(title, extra) {
  if (!el) return;
  titleEl.textContent = title;
  if (extra != null) extraEl.innerHTML = extra;
}

export function sheetBody() { return body; }
export const isSheetOpen = () => openState;

export const closeSheet = () => close(false);

/** viaHistory: per Zurück-Geste/-Taste geschlossen, der Verlaufseintrag ist schon weg */
function close(viaHistory) {
  if (!openState) return;
  openState = false;
  el.classList.remove('show');
  backdrop.classList.remove('show');
  el.style.transform = '';
  document.documentElement.classList.remove('sheet-open');
  document.body.classList.remove('sheet-open');
  if (!viaHistory && history.state?.sheet) { ownBacks++; history.back(); }
  const cb = onCloseCb;
  onCloseCb = null;
  onSwipeCb = null;
  cb?.();
  setTimeout(() => { if (!openState) body.innerHTML = ''; }, cssMs('--sheet-ms'));
  lastFocus?.focus?.({ preventScroll: true });
}

// Nach unten ziehen zum Schließen (nur am Griff/Kopf oder wenn der Inhalt oben ist);
// seitlich wischen blättert (falls onSwipe gesetzt), z. B. zwischen den Tagen.
function initDrag() {
  let x0 = 0, y0 = 0, dx = 0, dy = 0, dragging = false, mode = null; // mode: 'down' | 'side' | 'none'
  el.addEventListener('touchstart', (e) => {
    if (e.target.closest('.no-drag, input, .hourly, .chart')) return;
    const onHead = e.target.closest('.sheet-grab, .sheet-head');
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; dy = 0; dragging = true;
    mode = !onHead && body.scrollTop > 0 ? 'side-only' : null;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!dragging) return;
    dx = e.touches[0].clientX - x0; dy = e.touches[0].clientY - y0;
    if (mode == null || mode === 'side-only') {
      if (Math.abs(dx) < SHEET.lockPx && Math.abs(dy) < SHEET.lockPx) return;
      if (onSwipeCb && Math.abs(dx) > Math.abs(dy) * SHEET.dirRatio) mode = 'side';
      else mode = mode === 'side-only' ? 'none' : 'down';
    }
    if (mode === 'side') {
      body.classList.add('swiping');
      body.style.transform = `translate3d(${dx * SHEET.side.follow}px, 0, 0)`;
      body.style.opacity = String(1 - Math.min(SHEET.side.fadeMax, Math.abs(dx) / SHEET.side.fadePx));
      return;
    }
    if (mode !== 'down') return;
    if (dy <= 0) { el.style.transform = ''; return; }
    el.classList.add('dragging');
    el.style.transform = `translate3d(0, ${dy}px, 0)`;
  }, { passive: true });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    if (mode === 'side') {
      body.classList.remove('swiping');
      const dir = dx < 0 ? 1 : -1;
      const go = Math.abs(dx) > SHEET.side.switchPx && onSwipeCb && onSwipeCb(dir) !== false;
      if (go && !reducedMotion()) {
        // neuer Inhalt gleitet von der Seite herein
        body.style.transition = 'none';
        body.style.transform = `translate3d(${dir * SHEET.side.inShiftPx}px, 0, 0)`;
        body.style.opacity = String(SHEET.side.inOpacity);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          body.style.transition = '';
          body.style.transform = '';
          body.style.opacity = '';
        }));
      } else {
        body.style.transform = '';
        body.style.opacity = '';
      }
      return;
    }
    el.classList.remove('dragging');
    if (mode === 'down' && dy > SHEET.closePx) closeSheet();
    else el.style.transform = '';
  };
  el.addEventListener('touchend', end, { passive: true });
  el.addEventListener('touchcancel', end, { passive: true });
}

