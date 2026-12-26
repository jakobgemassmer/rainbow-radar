// Seitenleiste im breiten Fenster (js/wide.js): Ansichten, Favoriten mit Himmel, Standort, Suche und Einstellungen.
import { uiIcon } from './icons.js';
import { APP_ICON } from './config/sources.js';
import { favRows, onFavValues } from './ui-favs.js';
import { favRowHtml } from './fav-menu.js';
import { morph } from './morph.js';
import { getSelection } from './state.js';
import { gpsBusy } from './geo.js';

const NAV = [['uebersicht', 'overview', 'Übersicht'], ['heute', 'today', 'Heute'], ['vorschau', 'forecast', 'Vorschau'], ['radar', 'radar', 'Radar'], ['klima', 'climate', 'Klima']];
const navLink = ([view, icon, name]) => `<a href="#${view}" data-view="${view}">${uiIcon(icon)}<span>${name}</span></a>`;

/** o: { onPick (Ort), onGps, onSearch, onEdit, onSettings } */
export function initSide({ onPick, onGps, onSearch, onEdit, onSettings }) {
  const side = document.createElement('nav');
  side.className = 'side';
  side.setAttribute('aria-label', 'Hauptnavigation');
  side.innerHTML = `<p class="side-brand"><img src="${APP_ICON}" alt="" width="34" height="34">Rainbow Radar</p>
    ${NAV.map(navLink).join('')}
    <div class="side-head"><h2>Favoriten</h2><button type="button" class="text-btn" data-side="edit">Bearbeiten</button></div>
    <div class="side-favs"></div>
    <button type="button" class="side-btn" data-side="gps">${uiIcon('location')}<span>Mein Standort</span></button>
    <button type="button" class="side-btn" data-side="search">${uiIcon('search')}<span>Ort suchen</span></button>
    <span class="side-gap"></span>
    <button type="button" class="side-btn" data-side="settings" aria-haspopup="dialog">${uiIcon('sliders')}<span>Einstellungen</span></button>`;
  document.querySelector('main').before(side);
  const box = side.querySelector('.side-favs'), gps = side.querySelector('[data-side="gps"]');
  let rows = [];
  const draw = () => {
    rows = favRows();
    morph(box, rows.map((r) => favRowHtml(r, { check: false })).join('') || '<p class="side-none">Noch keine</p>');
    if (getSelection()?.type === 'gps') gps.setAttribute('aria-current', 'true'); else gps.removeAttribute('aria-current');
    gps.toggleAttribute('aria-busy', gpsBusy());
  };
  onFavValues(draw);
  draw();
  side.addEventListener('click', (e) => {
    const row = rows.find((r) => r.k === e.target.closest('[data-fav]')?.dataset.fav);
    if (row) onPick(row.p);
    ({ gps: onGps, search: onSearch, edit: onEdit, settings: onSettings })[e.target.closest('[data-side]')?.dataset.side]?.();
  });
}
