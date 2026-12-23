// Einheiten und Einstellungen in der Ansicht Orte.
import { uiIcon } from './icons.js';
import { getSettings, setSetting } from './state.js';
import { UNIT_OPTIONS } from './units.js';
import { THEME_OPTIONS } from './theme.js';
import { POLLEN, pollenSelection } from './air.js';
import { POLLEN_MAX } from './config/display.js';
import { esc, $, $$ } from './util.js';

/** Einheiten */
export function unitsHtml() {
  const s = getSettings();
  const labels = { temp: 'Temperatur', wind: 'Wind', pressure: 'Luftdruck', precip: 'Niederschlag' };
  return Object.entries(UNIT_OPTIONS).map(([key, opts]) => `
    <fieldset class="row row-static seg-row">
      <legend class="row-title">${labels[key]}</legend>
      <div class="seg">
        ${opts.map(([v, l]) => `<label class="seg-opt"><input type="radio" name="u-${key}" value="${v}" ${s[key] === v ? 'checked' : ''}><span data-label="${l}">${l}</span></label>`).join('')}
      </div>
    </fieldset>`).join('');
}

let pollenOpen = false;
/** Hell/Dunkel und Pollenauswahl */
export function settingsHtml() {
  const s = getSettings(), cur = s.theme || 'auto';
  const sel = pollenSelection(s.pollen);
  const full = sel.length >= POLLEN_MAX;
  return `
    <fieldset class="row row-static seg-row">
      <legend class="row-title">Modus</legend>
      <div class="seg">
        ${THEME_OPTIONS.map(([v, l]) => `<label class="seg-opt"><input type="radio" name="theme" value="${v}" ${cur === v ? 'checked' : ''}><span data-label="${l}">${l}</span></label>`).join('')}
      </div>
    </fieldset>
    <div class="pl-set">
      <button type="button" class="row pl-toggle" data-action="pollen-toggle" aria-expanded="${pollenOpen}" aria-controls="pollen-list">
        <span class="row-title">Pollen</span>
        <span class="pl-sum">${sel.length ? esc(sel.map((p) => p.name).join(', ')) : 'Keine'}</span>
        ${uiIcon('chevron', 'ui-ic pl-chev')}
      </button>
      <fieldset class="pl-list" id="pollen-list" ${pollenOpen ? '' : 'hidden'}>
        <legend class="sr-only">Pollenarten für die Pollen-Kachel, höchstens ${POLLEN_MAX}</legend>
        ${POLLEN.map((p) => {
          const on = sel.includes(p);
          return `<label class="row pl-opt"><input type="checkbox" name="pollen" value="${p.id}" ${on ? 'checked' : ''} ${!on && full ? 'disabled' : ''}>
            <span class="row-title">${esc(p.name)}</span>${uiIcon('check', 'ui-ic pl-ck')}</label>`;
        }).join('')}
        <p class="pl-note">Bis zu ${POLLEN_MAX} Arten für die Pollen-Kachel</p>
      </fieldset>
    </div>`;
}

/** Liste der Pollenarten auf- oder zuklappen (btn: ihr Knopf) */
export function togglePollen(root, btn) {
  pollenOpen = !pollenOpen;
  btn.setAttribute('aria-expanded', String(pollenOpen));
  $('#pollen-list', root).hidden = !pollenOpen;
}

/** Geändertes Feld (Einheit, Modus, Pollenart) speichern */
export function saveSetting(field, root) {
  if (field.name?.startsWith('u-')) setSetting(field.name.slice(2), field.value);
  else if (field.name === 'theme') setSetting('theme', field.value);
  else if (field.name === 'pollen') setSetting('pollen', $$('input[name="pollen"]:checked', root).map((x) => x.value));
}
