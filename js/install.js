// "Installieren"-Knopf im Browser.
// Android/Chrome/Edge: nativer Installationsdialog (beforeinstallprompt).
// iPhone/iPad (Safari, Chrome): keine Schnittstelle – Anleitung "Teilen → Zum Home-Bildschirm".
// Andere Browser übernehmen Name und App-Symbol nicht zuverlässig: Hinweis, in Safari bzw.
// Chrome zu öffnen (mit Knopf dafür und "Link kopieren"). Welcher Browser: js/platform.js.
// In der bereits installierten App (Standalone) erscheint nichts.
import { openSheet, closeSheet } from './sheet.js';
import { uiIcon } from './icons.js';
import { toast } from './util.js';
import { detectBrowser, installMode, openInUrl } from './platform.js';
import { appUrl } from './share.js';

let deferred = null;
let onChange = () => {};

export const standalone = () =>
  matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
const browser = () => detectBrowser(navigator.userAgent, { platform: navigator.platform, touchPoints: navigator.maxTouchPoints });
const mode = () => installMode(browser(), { prompt: !!deferred, standalone: standalone() });

/** Kann die App hier installiert werden (bzw. gibt es eine Anleitung)? */
export function canInstall() {
  return mode() !== 'none';
}

export function initInstall(changed) {
  onChange = changed || onChange;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // eigener Knopf statt Mini-Infoleiste
    deferred = e;
    onChange();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    onChange();
    toast('Rainbow Radar wurde installiert');
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="install"]')) install();
  });
}

const step = (n, html) => `<li><span class="is-num">${n}</span><span>${html}</span></li>`;
const STEPS = {
  ios: (chrome) => [
    chrome ? `Auf <b>Teilen</b> ${uiIcon('share', 'ui-ic ui-ic-inline')} tippen – rechts in der Adressleiste`
      : `In Safari auf <b>Teilen</b> ${uiIcon('share', 'ui-ic ui-ic-inline')} tippen – je nach Ansicht unten oder im Menü <b>•••</b>`,
    '<b>Zum Home-Bildschirm</b> wählen',
    'Oben rechts auf <b>Hinzufügen</b> tippen',
  ],
  android: [
    'Das Browser-Menü <b>⋮</b> öffnen',
    '<b>App installieren</b> oder <b>Zum Startbildschirm hinzufügen</b> wählen',
    'Mit <b>Installieren</b> bzw. <b>Hinzufügen</b> bestätigen',
  ],
};

function sheetHtml(m) {
  const ios = m.startsWith('ios');
  const target = ios ? 'Safari' : 'Chrome';
  const elsewhere = m.endsWith('-elsewhere');
  const hint = m === 'android'
    ? `<p class="install-hint">Stimmen danach Name oder App-Symbol nicht, Rainbow Radar in <b>Chrome</b> öffnen und dort installieren.</p>`
    : elsewhere
      ? `<p class="install-hint">${m === 'android-elsewhere' ? 'In diesem Fenster lässt sich die App nicht installieren.'
        : 'Dieser Browser übernimmt Name und App-Symbol nicht zuverlässig.'} Öffne Rainbow Radar zum Installieren in <b>${target}</b> und folge dort der Anleitung.</p>`
      : '';
  const steps = elsewhere ? '' : `<ol class="install-steps">${(m === 'ios' ? STEPS.ios(browser().browser === 'chrome') : STEPS.android).map((h, i) => step(i + 1, h)).join('')}</ol>`;
  const buttons = elsewhere || m === 'android'
    ? `<a class="btn ${elsewhere ? 'btn-primary' : 'btn-secondary'} install-open" href="${openInUrl(ios ? 'ios' : 'android', appUrl())}">In ${target} öffnen</a>
       <button type="button" class="btn btn-secondary install-copy">Link kopieren</button>`
    : '';
  return `${steps}${hint}${elsewhere ? buttons : `<button type="button" class="btn btn-primary install-ok">Verstanden</button>${buttons}`}`;
}

export async function install() {
  if (deferred) {
    const ev = deferred;
    deferred = null; // ein Prompt ist nur einmal verwendbar
    ev.prompt();
    try { await ev.userChoice; } catch { /* abgebrochen */ }
    onChange();
    return;
  }
  const m = mode();
  if (m === 'none' || m === 'native') return;
  openSheet({
    title: 'App installieren',
    render(body) {
      body.innerHTML = sheetHtml(m);
      // onclick statt addEventListener: das Sheet wird wiederverwendet
      body.onclick = async (e) => {
        if (e.target.closest('.install-ok')) closeSheet();
        else if (e.target.closest('.install-copy')) {
          try { await navigator.clipboard.writeText(appUrl()); toast('Link kopiert – im Browser einfügen'); } catch { toast('Kopieren nicht möglich'); }
        }
      };
    },
  });
}
