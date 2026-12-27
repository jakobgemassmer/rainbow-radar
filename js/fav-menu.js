// Favoritenmenü am Ortsnamen von „Heute“: alle Favoriten mit Himmel, Uhrzeit und Temperatur, darunter Standort und Suche.
// Es klappt Zeile für Zeile auf; Tippen daneben schließt.
import { uiIcon, wxIcon } from './icons.js';
import { heroFx } from './fx.js';
import { wxIconKey, wxText, skyClass } from './weathercodes.js';
import * as U from './units.js';
import { morph } from './morph.js';
import { esc, reducedMotion } from './util.js';
import { favRows, onFavValues, loadFavCurrent, favName } from './ui-favs.js';
import { openLayer, closeLayer, isLayerOpen } from './layer.js';
import { frozen } from './config/freeze.js';

const MENU = frozen({ ms: 850, closeMs: 240, stagger: 0.1, rowShare: 0.45, shiftPx: 34, gapPx: 6, edgePx: 16, bottomPx: 70, minH: 160, firstPx: 30, radius: 18 });

/** Zeile eines Favoriten: auch in der Seitenleiste (js/side.js) */
export const favRowHtml = ({ p, k, cur, active, time }, { role = '', check = true } = {}) => {
  const sky = cur?.code != null;
  return `<button type="button" class="fm-row${sky ? ` has-sky ${skyClass(cur.code, cur.isDay)}` : ''}"${role ? ` role="${role}"` : ''} data-fav="${esc(k)}"${active ? ' aria-current="true"' : ''}>
      ${sky ? `<span class="row-sky" data-own="sky-${cur.code}-${cur.isDay ? 'd' : 'n'}">${heroFx(cur.code, cur.isDay)}</span>` : ''}
      <span class="fm-text"><b>${favName(p)}</b><small>${time || '&nbsp;'}</small></span>
      ${sky ? wxIcon(wxIconKey(cur.code, cur.isDay), 'wx fm-wx', wxText(cur.code, cur.isDay)) : ''}<span class="fm-t">${cur ? U.temp(cur.temp) : ''}</span>
      ${check ? `<span class="fm-check" aria-hidden="true">${active ? uiIcon('check') : ''}</span>` : ''}
    </button>`;
};

/**
 * @param btn  Knopf mit dem Ortsnamen
 * @param o    { onPick (Ort), onGps, onSearch }
 */
export function openFavMenu(btn, { onPick, onGps, onSearch }) {
  if (isLayerOpen()) return;
  const at = btn.getBoundingClientRect(), still = reducedMotion();
  const root = document.createElement('div');
  root.innerHTML = `<div class="layer-back"></div><div class="fav-menu" role="menu" aria-label="Ort wechseln"></div>`;
  const back = root.firstElementChild, menu = root.lastElementChild;
  const top = Math.max(MENU.edgePx, at.bottom + MENU.gapPx);
  Object.assign(menu.style, { left: `${at.left}px`, top: `${top}px`, maxHeight: `${Math.max(MENU.minH, window.innerHeight - top - MENU.bottomPx)}px` });
  let rows = favRows();
  const fill = () => morph(menu, rows.map((r) => favRowHtml(r, { role: 'menuitem' })).join('')
      + `<button type="button" class="fm-more" role="menuitem" data-more="gps">${uiIcon('location')}Mein Standort</button>
         <button type="button" class="fm-more" role="menuitem" data-more="search">${uiIcon('search')}Anderen Ort suchen</button>`);
  fill();
  // neue Werte (Sammelabfrage) einsetzen, ohne das Aufklappen zu stören
  const off = onFavValues(() => { rows = favRows(); fill(); });
  menu.addEventListener('click', (e) => {
    const fav = e.target.closest('[data-fav]')?.dataset.fav, more = e.target.closest('[data-more]')?.dataset.more;
    if (!fav && !more) return;
    const row = rows.find((r) => r.k === fav);
    closeLayer(() => { if (row) { if (!row.active) onPick(row.p); } else if (more === 'gps') onGps(); else if (more) onSearch(); });
  });
  menu.addEventListener('keydown', (e) => {
    const dir = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!dir) return;
    e.preventDefault();
    const all = [...menu.querySelectorAll('button')], n = all.length;
    all[(all.indexOf(document.activeElement) + dir + n) % n].focus();
  });
  btn.setAttribute('aria-expanded', 'true');
  openLayer(root, { focusEl: menu.querySelector('[aria-current]') || menu.querySelector('button'), onClose: () => {
    off();
    btn.removeAttribute('aria-expanded');
    if (still) return null;
    return Promise.all([menu, back].map((el) => el.animate({ opacity: [1, 0] }, { duration: MENU.closeMs, fill: 'forwards' }).finished));
  } });
  loadFavCurrent();
  if (still) return;
  // Zeile für Zeile: die Fläche wächst mit, jede Zeile gleitet etwas später herein
  const h = menu.offsetHeight, ease = 'cubic-bezier(.2,.8,.3,1)';
  back.animate({ opacity: [0, 1] }, { duration: MENU.ms / 2 });
  menu.animate({ clipPath: [`inset(0 0 ${h - MENU.firstPx}px 0 round ${MENU.radius}px)`, `inset(0 0 0 0 round ${MENU.radius}px)`] }, { duration: MENU.ms, easing: 'cubic-bezier(.45,0,.25,1)' });
  menu.animate({ opacity: [0, 1] }, { duration: MENU.ms / 10 });
  const step = Math.min(MENU.stagger, (1 - MENU.rowShare) / Math.max(1, menu.children.length - 1));
  [...menu.children].forEach((row, i) => row.animate({ transform: [`translateY(${-MENU.shiftPx}px)`, 'none'], opacity: [0, 1] },
    { duration: MENU.ms * MENU.rowShare, delay: MENU.ms * step * i, easing: ease, fill: 'backwards' }));
}
