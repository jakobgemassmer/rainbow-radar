// Einstellungen: ein Blatt mit Anzeige, Einheiten, „Über die App“ und Kontakt, dahinter Unterseiten (js/sheet.js: pushSheet). Es öffnet sich
// über das Zahnrad oben rechts in Heute, Vorschau, Klima und Orte, im breiten Fenster über die Seitenleiste. Die Texte zu Methodik, Quellen und Datenschutz
// stehen in js/ui-info.js.
import { uiIcon } from './icons.js';
import * as S from './state.js';
import { UNIT_OPTIONS } from './units.js';
import { THEME_OPTIONS } from './theme.js';
import { POLLEN, pollenSelection } from './air.js';
import { POLLEN_MAX } from './config/display.js';
import { canInstall } from './install.js';
import { openSheet, pushSheet, redrawSheet } from './sheet.js';
import { methodTopics, dataSources, licenceNotes, privacy, aboutHtml, contactHtml, DISCLAIMER } from './ui-info.js';
import { esc, $, $$ } from './util.js';
import { tilesInfoHtml } from './tiles-info.js';
import { howtoHtml, wireHowto, startHowto } from './howto.js';

const chev = uiIcon('chevron', 'ui-ic pl-chev');
const group = (title, html) => `${title ? `<h3 class="group-title">${title}</h3>` : ''}<div class="group">${html}</div>`;
/** Zeile, die eine Unterseite öffnet */
const goRow = (id, title, value = '') => `<button type="button" class="row set-row" data-go="${id}">
    <span class="row-text"><span class="row-title">${title}</span></span>${value ? `<span class="set-val">${esc(value)}</span>` : ''}${chev}</button>`;
const choice = (name, title, options, current) => `<div class="row row-static seg-row" role="radiogroup" aria-labelledby="seg-${name}">
    <span class="row-title" id="seg-${name}">${title}</span>
    <div class="seg">${options.map(([v, l]) => `<label class="seg-opt"><input type="radio" name="${name}" value="${v}" ${current === v ? 'checked' : ''}><span data-label="${l}">${l}</span></label>`).join('')}</div>
  </div>`;
const text = (title, html) => `<div class="set-text">${title ? `<h4>${title}</h4>` : ''}<p>${html}</p></div>`;
/** Zeile zum Aufklappen */
const fold = (title, sub, html) => `<details class="set-fold"><summary class="row set-row"><span class="row-text"><span class="row-title">${title}</span>${sub ? `<span class="row-sub">${sub}</span>` : ''}</span>${chev}</summary>${text('', html)}</details>`;

const UNIT_LABELS = { temp: 'Temperatur', wind: 'Wind', pressure: 'Luftdruck', precip: 'Niederschlag' };

function mainHtml() {
  const s = S.getSettings(), pollen = pollenSelection(s.pollen);
  return `<div class="set">
    ${group('Anzeige', choice('theme', 'Modus', THEME_OPTIONS, s.theme || 'auto') + goRow('pollen', 'Pollen', pollen.map((p) => p.name).join(', ') || 'Keine'))}
    ${group('Einheiten', Object.entries(UNIT_OPTIONS).map(([k, opts]) => choice(`u-${k}`, UNIT_LABELS[k], opts, s[k])).join(''))}
    ${group('Über die App', goRow('howto', 'Gesten ausprobieren') + goRow('kacheln', 'Was die Kacheln zeigen') + goRow('methodik', 'Methodik') + goRow('quellen', 'Datenquellen') + goRow('daten', 'Datenschutz')
    + (canInstall() ? `<button type="button" class="row set-row" data-action="install"><span class="row-text"><span class="row-title">App installieren</span></span>${uiIcon('install', 'ui-ic set-ic')}</button>` : ''))}
    ${group('Kontakt', text('', contactHtml()))}
    <p class="set-foot">${aboutHtml()}</p></div>`;
}

function pollenHtml() {
  const sel = pollenSelection(S.getSettings().pollen), full = sel.length >= POLLEN_MAX;
  return `<div class="set"><p class="set-lead" aria-hidden="true">Bis zu ${POLLEN_MAX} Arten für die Pollen-Kachel</p>
    <fieldset class="group pl-list" id="pollen-list">
      <legend class="sr-only">Pollenarten für die Pollen-Kachel, höchstens ${POLLEN_MAX}</legend>
      ${POLLEN.map((p) => {
        const on = sel.includes(p);
        return `<label class="row pl-opt"><input type="checkbox" name="pollen" value="${p.id}" ${on ? 'checked' : ''} ${!on && full ? 'disabled' : ''}>
          <span class="row-title">${esc(p.name)}</span>${uiIcon('check', 'ui-ic pl-ck')}</label>`;
      }).join('')}
    </fieldset></div>`;
}

const methodHtml = () => `<div class="set"><p class="set-lead">Wie die App zu ihren Angaben kommt</p>
  ${group('', methodTopics().map((t) => goRow(t.id, t.title)).join(''))}<p class="set-foot">${DISCLAIMER}</p></div>`;
const topicHtml = (t) => `<div class="set">${t.text ? group('', text('', t.text)) : ''}${t.items ? group('', t.items.map(([a, b]) => text(a, b)).join('')) : ''}</div>`;
const sourcesHtml = () => `<div class="set">${group('', dataSources().map(([a, b]) => text(a, b)).join(''))}${group('Lizenzhinweise', licenceNotes().map((x) => text('', x)).join(''))}</div>`;

function privacySheet() {
  const p = privacy();
  return `<div class="set">${group('', text('', p.short))}
    ${group(p.device[0], `${text('', p.device[1])}<div class="wipe">
      <button type="button" class="row set-row wipe-ask" data-action="wipe-ask">Daten auf diesem Gerät löschen</button>
      <div class="wipe-confirm" hidden>
        <p>Favoriten, Einstellungen und gespeicherte Wetterdaten werden gelöscht und das Gerät wird abgemeldet. Danach brauchst du deine Einladung erneut.</p>
        <div class="wipe-btns">
          <button type="button" class="btn wipe-cancel" data-action="wipe-cancel">Abbrechen</button>
          <button type="button" class="btn btn-danger" data-action="wipe">Löschen</button>
        </div>
      </div>
    </div>`)}
    ${group('Dienste, die dein Gerät abruft', p.services.map(([n, who, what]) => fold(n, who, what)).join(''))}<p class="set-note">${p.sends}</p>
    ${group('Im Einzelnen', p.details.map(([t, x]) => fold(t, '', x)).join(''))}</div>`;
}

/** Unterseite zu einer Zeile (data-go): { title, html, wire(bodyEl) } */
function pageOf(id) {
  const t = methodTopics().find((x) => x.id === id);
  if (t) return { title: t.title, html: () => topicHtml(methodTopics().find((x) => x.id === id)) };
  return { howto: { title: 'Gesten ausprobieren', html: howtoHtml, wire: wireHowto }, kacheln: { title: 'Kacheln', html: () => tilesInfoHtml() }, pollen: { title: 'Pollen', html: pollenHtml }, methodik: { title: 'Methodik', html: methodHtml }, quellen: { title: 'Datenquellen', html: sourcesHtml }, daten: { title: 'Datenschutz', html: privacySheet } }[id];
}

const page = ({ title, html, wire = () => {} }) => ({ title, render: (body) => { body.innerHTML = html(); wire(body); body.onclick = onClick; body.onchange = onChange; } });

let shown = false;
export function openSettings() {
  shown = true;
  openSheet({ ...page({ title: 'Einstellungen', html: mainHtml }), tall: true, onClose: () => { shown = false; } });
}
/** Offene Einstellungen neu zeichnen: Einstellung geändert, App installierbar geworden */
export function refreshSettings() { if (shown) redrawSheet(); }

function onClick(e) {
  const go = e.target.closest('[data-go]');
  if (go?.dataset.go === 'howto') startHowto();
  if (go) { pushSheet(page(pageOf(go.dataset.go))); return; }
  const btn = e.target.closest('[data-action]'), box = btn?.closest('.wipe');
  if (!box) return;
  if (btn.dataset.action === 'wipe') { btn.disabled = true; S.wipeDevice().finally(() => location.reload()); return; }
  // „Daten löschen“: Rückfrage zeigen oder schließen
  const ask = btn.dataset.action === 'wipe-ask';
  $('.wipe-ask', box).hidden = ask;
  $('.wipe-confirm', box).hidden = !ask;
  $(ask ? '.wipe-cancel' : '.wipe-ask', box).focus();
}

/** Geändertes Feld (Einheit, Modus, Pollenart) speichern; neu gezeichnet wird über S.on('settings') */
function onChange({ target: f, currentTarget: body }) {
  if (f.name?.startsWith('u-')) S.setSetting(f.name.slice(2), f.value);
  else if (f.name === 'theme') S.setSetting('theme', f.value);
  else if (f.name === 'pollen') S.setSetting('pollen', $$('input[name="pollen"]:checked', body).map((x) => x.value));
}
